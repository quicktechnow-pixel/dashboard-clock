/* dev/smoke.mjs — dev-only smoke test. NOT part of the shipped page:
   the dashboard stays three files with no dependencies; this lives in
   dev/ and needs Playwright installed locally.

   cd dev && npm install && npx playwright install chromium && npm run smoke
   (no bundled browser? it falls back to a system Chrome — set SMOKE_CHROME
   to point at one explicitly)

   Serves the repo root itself, boots the page in headless Chromium and
   asserts the things that break silently: routing, the keyboard guards,
   the rotation Off round-trip, the wake guardian's three ways of losing
   the screen, and — when the network allows — the weather chips, the UV
   sheet and the radar popup (open, scrub, close). Uncaught page errors
   fail the run; blocked third-party domains in a sandbox do not. */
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

  /* 1b. the clock is a menu stop: it used to be reachable only by night
         mode or a deep link, now the hub menu opens it like any section —
         and lights its item while it is on screen */
  const hubClock = await page.evaluate(() => {
    const item = document.querySelector('#hub-pop .hub-item[data-view="clock"]');
    if (!item) return { item: false };
    /* open first, so the closed check below really tests the handler's
       self.close() rather than a popover that was never shown */
    Dash.HubMenu.open();
    const opened = document.getElementById("hub-pop").classList.contains("show");
    item.click();
    const on = document.querySelector("#hub-pop .hub-item.on");
    return {
      item: true,
      opened: opened,
      shown: Dash.App.current === "clock" && document.getElementById("view-clock").classList.contains("active"),
      marked: !!on && on.getAttribute("data-view") === "clock",
      closed: !document.getElementById("hub-pop").classList.contains("show")
    };
  });
  ok("hub: the clock item opens the clock and lights itself",
    hubClock.item && hubClock.opened && hubClock.shown && hubClock.marked && hubClock.closed,
    JSON.stringify(hubClock));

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

  /* 3b. day zero follows the clock, not the cache: a cache written before
     midnight outlives the night — the daily row still names yesterday
     while the hourly grid has turned over, and Today must still show the
     day the clock is on. A hand-built fake feed makes it deterministic. */
  const anchor = await page.evaluate(() => {
    const p2 = (n) => (n < 10 ? "0" : "") + n;
    const ymd = (ms) => { const t = new Date(ms); return t.getUTCFullYear() + "-" + p2(t.getUTCMonth() + 1) + "-" + p2(t.getUTCDate()); };
    const now = new Date(Date.now() + 3600000);              /* location-local, +1h */
    const yStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1);
    const times = [];
    for (let i = 0; i < 72; i++) {
      const t = new Date(yStart + i * 3600000);
      times.push(ymd(yStart + i * 3600000) + "T" + p2(t.getUTCHours()) + ":00");
    }
    const day = (i) => (i / 24) | 0;                         /* 0 yesterday · 1 today · 2 tomorrow */
    const fake = {
      utc_offset_seconds: 3600,
      daily: { time: [times[0].slice(0, 10), times[24].slice(0, 10), times[48].slice(0, 10)],
               uv_index_max: [1.5, 2.5, 3.5] },
      hourly: { time: times,
                uv_index: times.map((_, i) => (day(i) + (i % 24) % 12) / 4),
                temperature_2m: times.map((_, i) => 50 + day(i) * 10 + (i % 24)),
                weather_code: times.map(() => 3),
                precipitation_probability: times.map(() => 10),
                is_day: times.map(() => 1) }
    };
    const W = Dash.Weather, real = W.data;
    W.data = fake;
    const s = W.startIndex();
    const strip = W.dayHTML(fake, 0, s);
    const series = Dash.UV.daySeries(fake, 0) || [];
    const out = {
      clockDay: Dash.UV.dayDateStr(fake, 0),
      cacheDay: fake.daily.time[0],
      realDay: ymd(now.getTime()),
      stripCards: (strip.match(/hr-card/g) || []).length,
      stripNow: strip.indexOf('class="hr-card now"') >= 0,
      seriesLen: series.length,
      seriesFirstUv: series.length ? series[0].uv : -1
    };
    W.data = real; W._siD = null;
    return out;
  });
  ok("pager: day zero follows the clock, not a day-crossed cache",
    anchor.clockDay === anchor.realDay && anchor.cacheDay !== anchor.realDay &&
    anchor.stripCards > 0 && anchor.stripNow &&
    anchor.seriesLen === 24 && anchor.seriesFirstUv === 0.25,
    JSON.stringify(anchor));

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

    /* temperature + rain: the hero temperature and the Rain chip open
       their sheets in the weather view, and the card's temperature
       block and rain line open theirs on the showcase */
    await page.evaluate(() => Dash.App.show("weather"));
    const tp = await page.evaluate(() => {
      const hero = document.querySelector("#wx-now [data-wxtemp]");
      if (!hero) return { hero: false };
      hero.click();
      const sheet = document.getElementById("temp-sheet");
      const out = { hero: true, open: sheet.classList.contains("show"), bars: sheet.querySelectorAll(".wxchart-bar").length };
      document.getElementById("temp-cancel").click();
      out.closed = !sheet.classList.contains("show");
      return out;
    });
    ok("temp: hero opens the day's curve", tp.hero && tp.open && tp.bars >= 20 && tp.closed, JSON.stringify(tp));

    const rn = await page.evaluate(() => {
      const chip = document.querySelector("#wx-now [data-wxrain]");
      if (!chip) return { chip: false };
      chip.click();
      const sheet = document.getElementById("rain-sheet");
      const out = { chip: true, open: sheet.classList.contains("show"), bars: sheet.querySelectorAll(".wxchart-bar").length };
      document.getElementById("rain-cancel").click();
      out.closed = !sheet.classList.contains("show");
      return out;
    });
    ok("rain: chip opens the day's chances", rn.chip && rn.open && rn.bars >= 20 && rn.closed, JSON.stringify(rn));

    await page.evaluate(() => Dash.App.show("showcase"));
    const spTp = await page.evaluate(() => {
      const block = document.querySelector("#sp-wx [data-wxtemp]");
      if (!block) return { block: false };
      block.click();
      const open = document.getElementById("temp-sheet").classList.contains("show");
      Dash.TempSheet.close();
      return { block: true, open };
    });
    ok("temp: showcase block opens the sheet", spTp.block && spTp.open, JSON.stringify(spTp));

    const spRn = await page.evaluate(() => {
      const line = document.querySelector("#sp-wx [data-wxrain]");
      if (!line) return { line: false };
      line.click();
      const open = document.getElementById("rain-sheet").classList.contains("show");
      Dash.RainSheet.close();
      return { line: true, open };
    });
    ok("rain: showcase line opens the sheet", spRn.line && spRn.open, JSON.stringify(spRn));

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
    ok("radar: the button opens the full-screen popup",
      await page.evaluate(() => document.getElementById("rd-popup").classList.contains("show")));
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
    await page.evaluate(() => document.getElementById("rd-close").click());
    ok("radar: the close button shuts the popup and parks the map",
      await page.evaluate(() => !document.getElementById("rd-popup").classList.contains("show") &&
                                !Dash.Radar.onScreen()));
  } else {
    console.log("  skip weather + radar checks (network unavailable)");
  }

  /* 5. the wake guardian (the screen stays lit): a kiosk that sleeps is a
        kiosk that's dark, and the lock is a promise the OS can take back —
        or an engine refuses to make at all. Each scenario sabotages one way
        of losing it; the guardian must recover, or say so out loud. Never
        both silent. */
  const WAKE_STUB = () => {
    const mode = window.__WK_MODE;
    window.__wk = { requests: 0, releases: 0 };
    if (mode === "absent") {
      Object.defineProperty(navigator, "wakeLock", { configurable: true, value: undefined });
      return;
    }
    const mk = () => {
      const ls = {};
      return {
        type: "screen", released: false,
        addEventListener(t, f) { (ls[t] = ls[t] || []).push(f); },
        removeEventListener() {},
        release() { this.released = true; window.__wk.releases++; (ls.release || []).forEach((f) => f()); },
        /* stand-in for the OS taking the lock back: fires "release" only */
        _fire() { window.__wk.releases++; (ls.release || []).forEach((f) => f()); }
      };
    };
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: {
      request() {
        window.__wk.requests++;
        /* delayed, so the boot's own pageshow/focus wakes land while the
           first request is still in flight and cannot mask the ladder */
        if (mode === "reject-once" && window.__wk.requests === 1)
          return new Promise(function (res, rej) {
            setTimeout(function () { rej(new DOMException("nope", "NotAllowedError")); }, 150);
          });
        return Promise.resolve(mk());
      }
    } });
  };
  const wakeRun = async (mode, settle, act) => {
    const p = await browser.newPage({ viewport: { width: 800, height: 600 } });
    const errs = [];
    p.on("pageerror", (e) => errs.push(String(e)));
    await p.addInitScript(`window.__WK_MODE = ${JSON.stringify(mode)};`);
    await p.addInitScript(WAKE_STUB);
    await p.goto(`http://127.0.0.1:${PORT}/index.html?view=clock&lat=52.52&lon=13.405&label=Berlin`);
    await p.waitForFunction(() => !!window.Dash, null, { timeout: 10000 });
    await p.waitForTimeout(settle);
    if (act) await p.evaluate(act);
    /* the toast is the once-per-boot signal, and the request count at this
       moment is what proves the ladder has not fired early: read both here */
    const early = await p.evaluate(() => {
      const t = document.getElementById("toast");
      return { requests: window.__wk.requests, toast: t && t.classList.contains("show") ? t.textContent : "" };
    });
    /* the backoff ladder's first rung is 5s: outlast it, then look */
    await p.waitForTimeout(7000);
    const w = await p.evaluate(() => {
      const lk = Dash.Wake.lock;
      return {
        held: !!(lk && !lk.released), requests: window.__wk.requests, releases: window.__wk.releases,
        status: Dash.Wake.status()
      };
    });
    w.earlyRequests = early.requests;
    w.toast = early.toast;
    w.errs = errs;
    await p.close();
    return w;
  };

  const wAbsent = await wakeRun("absent", 1200);
  ok("wake: no lock API — the owner is told, not left in the dark",
    !wAbsent.held && wAbsent.earlyRequests === 0 &&
    /can't keep the screen awake/.test(wAbsent.toast) &&
    /not offered/.test(wAbsent.status) && wAbsent.errs.length === 0, JSON.stringify(wAbsent));

  /* the refusal must wait out the ladder's first rung (5s), then retry and
     hold: one request at 2.5s, two and a live lock by 9.5s. A ladder that
     retries early or never at all fails one half of this. */
  const wRetry = await wakeRun("reject-once", 2500);
  ok("wake: a refused request waits the first rung, then retries and holds",
    wRetry.earlyRequests === 1 && wRetry.requests === 2 && wRetry.held &&
    wRetry.errs.length === 0, JSON.stringify(wRetry));

  const wLost = await wakeRun("ok", 1500,
    () => { if (Dash.Wake.lock && Dash.Wake.lock._fire) Dash.Wake.lock._fire(); });
  ok("wake: a lock the OS takes back is re-held while the page stays visible",
    wLost.earlyRequests === 1 && wLost.releases >= 1 && wLost.requests === 2 &&
    wLost.held && wLost.errs.length === 0, JSON.stringify(wLost));

  /* 6. the real smoke signal: nothing threw */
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
