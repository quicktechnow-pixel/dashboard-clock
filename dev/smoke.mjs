/* dev/smoke.mjs — dev-only smoke test. NOT part of the shipped page:
   the dashboard stays three files with no dependencies; this lives in
   dev/ and needs Playwright installed locally.

   cd dev && npm install && npx playwright install chromium && npm run smoke
   (no bundled browser? it falls back to a system Chrome — set SMOKE_CHROME
   to point at one explicitly)

   Serves the repo root itself, boots the page in headless Chromium and
   asserts the things that break silently: routing, the keyboard guards,
   the rotation Off round-trip, and — when the network allows — the
   weather chips, the UV sheet and the radar scrubber. Uncaught page
   errors fail the run; blocked third-party domains in a sandbox do not. */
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
    /* join (not resolve): a leading "/" stays under ROOT, and the
       containment check rejects any ".." escape attempt */
    const fp = path.join(ROOT, rel === "/" ? "index.html" : rel);
    if (fp !== ROOT && !fp.startsWith(ROOT + path.sep)) throw new Error("outside root");
    const body = await readFile(fp);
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
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  await page.goto(`http://127.0.0.1:${PORT}/index.html?view=clock&lat=52.52&lon=13.405&label=Berlin`);
  await page.waitForFunction(() => !!window.Dash, null, { timeout: 10000 });
  ok("boot: Dash handle present", true);

  /* the chip-count check below wants the full density tier, whatever the
     viewport's short edge would auto-pick: a density-budgeted page shows
     fewer chips on small screens by design, and this test is about chips
     rendering at all, not about the budget. On builds without Density the
     key is simply ignored. */
  await page.evaluate(() => { Dash.Store.settings.density = "full"; });

  /* 1. routing */
  await page.evaluate(() => Dash.App.show("news"));
  ok("routing: App.show switches view + menu mark", await page.evaluate(
    () => Dash.App.current === "news" && document.getElementById("view-news").classList.contains("active")
      && document.querySelector("#hub-pop .hub-item.on")
      && document.querySelector("#hub-pop .hub-item.on").getAttribute("data-view") === "news"));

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

    /* UV: the weather view's chip opens the day's curve sheet, and the
       showcase card's UV line opens the same sheet */
    const uv = await page.evaluate(() => {
      const chip = document.querySelector("#wx-now [data-wxuv]");
      if (!chip) return { chip: false };
      chip.click();
      const sheet = document.getElementById("uv-sheet");
      const out = { chip: true, open: sheet.classList.contains("show"), bars: sheet.querySelectorAll(".uv-bar").length };
      document.getElementById("uv-cancel").click();
      out.closed = !sheet.classList.contains("show");
      return out;
    });
    ok("uv: chip opens the day's curve", uv.chip && uv.open && uv.bars >= 20 && uv.closed, JSON.stringify(uv));

    const spUv = await page.evaluate(() => {
      Dash.App.show("showcase");
      const pill = document.querySelector("#sp-wx [data-wxuv]");
      if (!pill) return { pill: false };
      pill.click();
      const open = document.getElementById("uv-sheet").classList.contains("show");
      Dash.UVSheet.close();
      return { pill: true, open };
    });
    ok("uv: showcase line opens the sheet", spUv.pill && spUv.open, JSON.stringify(spUv));

    /* UV pager: the arrows walk the curve through the week and the title
       always names the day on show, dated and counted */
    const uvp = await page.evaluate(() => {
      const chip = document.querySelector("#wx-now [data-wxuv]");
      if (!chip) return { chip: false };
      chip.click();
      const name = () => document.getElementById("uv-name").textContent;
      const out = { chip: true, today: name(), barsToday: document.querySelectorAll("#uv-chart .uv-bar").length };
      document.getElementById("uv-next").click();
      out.next = name();
      out.sub = document.getElementById("uv-sub").textContent;
      out.barsNext = document.querySelectorAll("#uv-chart .uv-bar").length;
      out.nowTickNext = document.querySelectorAll("#uv-chart .uv-now").length;
      document.getElementById("uv-prev").click();
      out.back = name();
      Dash.UVSheet.close();
      return out;
    });
    ok("uv: arrows page the days", uvp.chip && /Today/.test(uvp.today) && /Tomorrow/.test(uvp.next) &&
      /Today/.test(uvp.back) && uvp.barsNext >= 20 && uvp.nowTickNext === 0 && /\d \/ \d/.test(uvp.sub),
      JSON.stringify(uvp));

    /* weather view: the hour strip's pager steps the days, the day cards
       are doors onto it, and the title names the day on show */
    const pager = await page.evaluate(() => {
      const lbl = () => document.getElementById("wx-hr-day").textContent;
      const sel = () => { const c = document.querySelector("#wx-daily .day-card.sel"); return c ? c.getAttribute("data-k") : null; };
      Dash.App.show("weather");
      const out = { first: lbl(), cards: document.querySelectorAll("#wx-daily .day-card").length };
      document.getElementById("wx-hr-next").click();
      out.second = lbl();
      out.sel1 = sel();
      const c3 = document.querySelector('#wx-daily .day-card[data-k="3"]');
      if (c3) c3.click();
      out.fourth = lbl();
      out.sel3 = sel();
      document.getElementById("wx-hr-prev").click();
      document.getElementById("wx-hr-prev").click();
      document.getElementById("wx-hr-prev").click();
      out.backToday = lbl();
      out.sel0 = sel();
      return out;
    });
    ok("weather: day pager pages the hour strip", /Today/.test(pager.first) && pager.cards >= 7 &&
      /Tomorrow/.test(pager.second) && pager.sel1 === "1" && pager.sel3 === "3" &&
      /Today/.test(pager.backToday) && pager.sel0 === "0", JSON.stringify(pager));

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
} finally {
  /* a failing assertion must not leave a headless Chromium or the
     ephemeral server holding the run open */
  await browser.close().catch(() => {});
  server.closeAllConnections?.();
  server.close();
}
console.log(failures ? `\n${failures} failure(s)` : "\nsmoke ok");
process.exitCode = failures ? 1 : 0;
