/* dev/smoke.mjs — dev-only smoke test. NOT part of the shipped page:
   the dashboard stays three files with no dependencies; this lives in
   dev/ and needs Playwright installed locally.

   cd dev && npm install && npx playwright install chromium && npm run smoke
   (no bundled browser? it falls back to a system Chrome — set SMOKE_CHROME
   to point at one explicitly)

   Serves the repo root itself, boots the page in headless Chromium and
   asserts the things that break silently: routing, the keyboard guards,
   the rotation Off round-trip, and — when the network allows — the
   weather chips and the radar scrubber. Uncaught page errors fail the
   run; blocked third-party domains in a sandbox do not. */
import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".png": "image/png", ".json": "application/json", ".svg": "image/svg+xml"
};

/* static server for the repo root: the smoke test needs no external
   server and no ports beyond an ephemeral one */
const server = http.createServer(async (req, res) => {
  try {
    const rel = decodeURIComponent((req.url || "/").split("?")[0]);
    const body = await readFile(path.join(ROOT, rel === "/" ? "index.html" : rel));
    res.writeHead(200, { "content-type": MIME[path.extname(rel)] || "application/octet-stream" });
    res.end(body);
  } catch (e) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const PORT = server.address().port;

/* bundled browser first, then anything Chrome-shaped on the box */
async function launch() {
  const candidates = [process.env.SMOKE_CHROME, "/opt/google/chrome/chrome",
                      "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"];
  let bundled;
  try { bundled = await chromium.launch(); } catch (e) { bundled = null; }
  if (bundled) return bundled;
  for (const p of candidates) {
    if (!p) continue;
    try { return await chromium.launch({ executablePath: p }); } catch (e) {}
  }
  throw new Error("no usable Chromium: run `npx playwright install chromium` or set SMOKE_CHROME");
}

let failures = 0;
function ok(name, cond, extra) {
  if (cond) console.log("  ok   " + name);
  else { failures++; console.log("  FAIL " + name + (extra ? " — " + extra : "")); }
}

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));

await page.goto(`http://127.0.0.1:${PORT}/index.html?view=clock&lat=52.52&lon=13.405&label=Berlin`);
await page.waitForFunction(() => !!window.Dash, null, { timeout: 10000 });
ok("boot: Dash handle present", true);

/* 1. routing */
await page.evaluate(() => Dash.App.show("news"));
ok("routing: App.show switches view + tab", await page.evaluate(
  () => Dash.App.current === "news" && document.getElementById("view-news").classList.contains("active")
    && document.getElementById("tab-news").classList.contains("active")));

/* 2. keyboard guards: arrows inert behind the modal, Escape closes,
      free arrows still navigate (the v30 fix) */
await page.evaluate(() => { Dash.App.show("weather"); Dash.App.openSettings(); });
await page.keyboard.press("ArrowRight");
ok("keyboard: arrow inert behind modal", await page.evaluate(() => Dash.App.current === "weather"));
await page.keyboard.press("Escape");
ok("keyboard: Escape closes settings", await page.evaluate(
  () => !document.getElementById("modal-backdrop").classList.contains("show")));
await page.keyboard.press("ArrowRight");
ok("keyboard: free arrow navigates", await page.evaluate(() => Dash.App.current === "news"));

/* 3. rotation Off round-trip (the v29 bug: 0 || 20 re-armed 20s) */
const rot = await page.evaluate(() => {
  Dash.Store.settings.splitInterval = 0;
  Dash.App.openSettings();
  const on = document.querySelector("#set-rot button.on");
  const v = on ? on.getAttribute("data-v") : null;
  document.getElementById("set-cancel").click();
  return v;
});
ok("settings: rotation Off stays Off in the dialog", rot === "0", "marked " + rot);

/* 4. network-gated: weather chips, then the radar scrubber */
let weatherLoaded = false;
try {
  await page.waitForFunction(() => !!(window.Dash.Weather.data && Dash.Weather.data.current), null, { timeout: 8000 });
  weatherLoaded = true;
} catch (e) { /* offline or egress-blocked: the checks below skip */ }

if (weatherLoaded) {
  const chips = await page.evaluate(() => { Dash.Weather.render(); return document.querySelectorAll("#wx-now .wx-stat").length; });
  ok("weather: stat chips render", chips >= 8, chips + " chips");

  await page.evaluate(() => { Dash.App.show("weather"); document.getElementById("wx-radar-btn").click(); });
  let frames = false;
  try {
    await page.waitForFunction(() => document.querySelectorAll("#rd-scrub .rs-seg").length >= 2, null, { timeout: 8000 });
    frames = true;
  } catch (e) { /* no radar frames from the network */ }
  if (frames) {
    await page.evaluate(() => {
      const scrub = document.getElementById("rd-scrub");
      const seg = scrub.children[0];
      const r = seg.getBoundingClientRect();
      const opts = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerId: 1, pointerType: "touch" };
      scrub.dispatchEvent(new PointerEvent("pointerdown", opts));
      scrub.dispatchEvent(new PointerEvent("pointerup", opts));
    });
    await page.waitForTimeout(300);
    ok("radar: scrubber jumps to first frame", await page.evaluate(() => {
      const segs = document.querySelectorAll("#rd-scrub .rs-seg");
      for (let i = 0; i < segs.length; i++) if (segs[i].classList.contains("on")) return i === 0;
      return false;
    }));
  } else {
    console.log("  skip radar scrubber (no frames from the network)");
  }
} else {
  console.log("  skip weather + radar checks (network unavailable)");
}

/* 5. the real smoke signal: nothing threw */
ok("no uncaught page errors", pageErrors.length === 0, pageErrors.join("; "));

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : "\nsmoke ok");
process.exit(failures ? 1 : 0);