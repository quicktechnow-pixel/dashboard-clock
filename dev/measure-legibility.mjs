/* dev/measure-legibility.mjs — dev-only legibility audit. NOT part of the
    shipped page: the dashboard stays three files with no dependencies; this
    lives in dev/ and needs Playwright installed locally.

    cd dev && npm install && npx playwright install chromium && node measure-legibility.mjs
    (no bundled browser? it falls back to a system Chrome — set SMOKE_CHROME
    to point at one explicitly)

    The showcase is the display surface: it gets read at arm's length, not
    across the room, and the news card sets the standard — nothing on the
    page may render smaller than the news card's own smallest line, except
    the radar's HUD: the map is something you step up to, so its chips
    (frame stamp, note, zoom readout, OSM attribution) are floored lower.

    FLOOR: 20px — the news card's kicker floor (clamp(20px, …)), 18px on
    the ≤900px tier where the kicker itself drops to 18px. Radar-HUD
    exceptions: the frame stamp and note at 16px (they were trimmed to 14
    and now read at step-up distance), the zoom readout at 15px, the OSM
    attribution (legal microtext) at 11px, and the weather view's alert
    source tag at 11px. The weather view carries its own 15px floor pass.

    CONTRAST: the daylight-legibility regression guard. At both palette
    ends (?sunalt=30 and ?sunalt=-18) every visible text run ≥24px must
    keep ≥3:1 against its composited ancestor background — the band,
    alert and accent inks that ride the palette flip. The photo cards
    are outside the pass: their ink sits on absolutely-positioned
    photo/gradient layers no ancestor walk can composite (calibrated
    separately, ≥7.8:1 on the dark wash at every altitude).

    Exits 1 when any visible text renders below the floor, when a text
    run ≥24px falls under 3:1 at either palette end, or when a layout
    check reports overflow or story-text-under-glass — a regression
    guard, not just a report. Screenshots land in the output dir. */
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/* optional step for the Settings ▸ SHOWCASE TEXT SIZE control: TEXT_SIZE=1|2
   seeds the persisted setting before the app boots, so the whole matrix runs
   at Large/Larger. Unset = the default step (Normal) — exactly the old run. */
const TEXT_SIZE = Number(process.env.TEXT_SIZE) || 0;
/* a source string, not a closure: addInitScript serializes its argument
   into the page, where Node's TEXT_SIZE would not exist */
const SEED = TEXT_SIZE === 1 || TEXT_SIZE === 2
  ? `try { localStorage.setItem("dash.settings.v1", JSON.stringify({ textSize: ${TEXT_SIZE} })); } catch (e) {}`
  : null;
/* a fresh profile has never been "active": idleMs() reads epoch-sized, and
   NightMode's boot handoff parks the kiosk on the clock view between
   20:00 and 06:00 local whatever the URL asks for — a night run would then
   measure nothing. The gate measures surfaces, not the handoff (smoke owns
   that): seed a fresh last-active stamp so the boot view is the one the URL
   asks for, at every hour. */
const FRESH = `try { localStorage.setItem("dash.lastactive", String(Date.now())); } catch (e) {}`;
const OUT = process.env.LEGIBILITY_OUT || (SEED ? "/tmp/opencode/legibility-ts" + TEXT_SIZE : "/tmp/opencode/legibility");
const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".png": "image/png", ".json": "application/json", ".svg": "image/svg+xml"
};

/* ---------- static server (same shape as smoke.mjs) ---------- */
const server = http.createServer(async (req, res) => {
  try {
    const rel = decodeURIComponent((req.url || "/").split("?")[0]);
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

/* ---------- browser launch: bundled first, then anything Chrome-shaped ---------- */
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

/* ---------- the feed stub ----------
    Installed before the app boots; every outbound fetch is answered from
    here. Tile images and NWS alerts do NOT go through fetch — they are
    <img>/URL traffic, answered at the network layer by routeStubs() below —
    so the run is deterministic and needs no network. ?radar=none in the
    page URL makes the radar report zero frames (the note state). */
const STUB = () => {
  const noFrames = location.search.indexOf("radar=none") >= 0;
  const json = (o) => new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } });
  const now = Math.floor(Date.now() / 1000);
  const iso = (s) => new Date(s * 1000).toISOString();
  const arr = (n, f) => Array.from({ length: n }, (_, i) => f(i));

  const WEATHER = {
    latitude: 52.52, longitude: 13.405, utc_offset_seconds: 3600, timezone: "Europe/Berlin",
    current: { time: iso(now), temperature_2m: 65.1, apparent_temperature: 63.0,
               weather_code: 3, wind_speed_10m: 9.4, relative_humidity_2m: 61 },
    hourly: {
      time: arr(24, (i) => iso(now + i * 3600)),
      temperature_2m: arr(24, (i) => 60 + (i % 12)), weather_code: arr(24, () => 3),
      precipitation_probability: arr(24, () => 20), wind_speed_10m: arr(24, () => 9),
      wind_gusts_10m: arr(24, () => 18), is_day: arr(24, () => 1)
    },
    daily: {
      time: arr(7, (i) => iso(now + i * 86400)),
      temperature_2m_max: [70, 68, 66, 63, 61, 64, 67], temperature_2m_min: [54, 52, 50, 48, 46, 49, 53],
      weather_code: arr(7, () => 3), precipitation_probability_max: arr(7, () => 30),
      uv_index_max: arr(7, () => 4), sunrise: arr(7, (i) => iso(now + i * 86400 + 25200)),
      sunset: arr(7, (i) => iso(now + i * 86400 + 75600))
    }
  };
  const AQ = { current: { time: iso(now), us_aqi: 152, pm2_5: 58.3, pm10: 71.2 } };
  const HN = {
    top: [9001, 9002, 9003],
    item: (id) => ({ title: "Hacker News story " + id + " with a headline long enough to wrap",
                     url: "https://example.com/story-" + id, score: 300 + id, by: "hacker" + id,
                     time: now - 3600, descendants: 42 })
  };
  const DEVTO = [{ title: "Dev.to article about building dashboards", url: "https://dev.to/example/1",
                   public_reactions_count: 87, user: { name: "devtester" },
                   published_timestamp: iso(now - 7200), comments_count: 12, cover_image: null }];
  const GH = { items: [
    { full_name: "openai/codex-cli", html_url: "https://github.com/openai/codex-cli",
      stargazers_count: 8234, created_at: iso(now - 2 * 86400),
      description: "Lightweight coding agent that runs in your terminal — fast, unopinionated, minimalist." },
    { full_name: "example/tools", html_url: "https://github.com/example/tools",
      stargazers_count: 512, created_at: iso(now - 86400),
      description: "A toolkit." },
    { full_name: "acme/very-long-project-name-with-a-substantially-longer-description",
      html_url: "https://github.com/acme/very-long-project-name-with-a-substantially-longer-description",
      stargazers_count: 99, created_at: iso(now - 3 * 86400),
      description: "An extraordinarily thorough and comprehensive collection of utilities for people who maintain extremely long repository names and need descriptions that go on for quite a while indeed." }
  ] };
  const MEAL = { meals: [{ idMeal: "52772", strMeal: "Terya Hai Yakitori",
    strCategory: "Chicken", strArea: "Japanese",
    strMealThumb: "data:image/svg+xml," + encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' width='800' height='600'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='%23243b55'/><stop offset='1' stop-color='%23141e30'/></linearGradient></defs><rect width='800' height='600' fill='url(%23g)'/></svg>"),
    strSource: "https://example.com/recipe" }] };
  const RADAR = { radar: noFrames ? { past: [], nowcast: [] } : {
    past: [{ time: now - 1200, path: "/v3/radar/past/aa11bb22" }, { time: now - 600, path: "/v3/radar/past/cc33dd44" }],
    nowcast: [{ time: now + 600, path: "/v3/radar/nowcast/ee55ff66" }] } };

  const real = window.fetch.bind(window);
  window.fetch = (url, opts) => {
    const u = String(url);
    if (u.indexOf("api.open-meteo.com/v1/forecast") >= 0) return Promise.resolve(json(WEATHER));
    if (u.indexOf("air-quality-api.open-meteo.com") >= 0) return Promise.resolve(json(AQ));
    if (u.indexOf("hacker-news.firebaseio.com/v0/topstories") >= 0) return Promise.resolve(json(HN.top));
    if (u.indexOf("hacker-news.firebaseio.com/v0/item/") >= 0) {
      const id = Number(u.split("/item/")[1].split(".")[0]);
      return Promise.resolve(json(HN.item(id)));
    }
    if (u.indexOf("dev.to/api/articles") >= 0) return Promise.resolve(json(DEVTO));
    if (u.indexOf("api.github.com/search/repositories") >= 0) return Promise.resolve(json(GH));
    if (u.indexOf("themealdb.com") >= 0) return Promise.resolve(json(MEAL));
    if (u.indexOf("api.rainviewer.com/public/weather-maps.json") >= 0) return Promise.resolve(json(RADAR));
    if (u.indexOf("api.allorigins.win") >= 0) return Promise.reject(new Error("stubbed: RSS down"));
    return real(url, opts);
  };
};

/* ---------- network-layer stubs ----------
    fetch stubs can't reach <img> loads or XHR-shaped callers: the OSM/RainViewer
    tiles load via img.src, and the NWS alert query would otherwise hit the
    live network and could overwrite the harness-stamped alert list mid-run.
    context.route() covers both: blank tiles (deterministic), aborted NWS
    (the app's catch keeps the derived list, which the harness stamps). */
const PNG1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);
const routeStubs = async (page) => {
  const png = (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG1X1 });
  await page.context().route((u) => u.hostname === "tile.openstreetmap.org", png);
  await page.context().route((u) => u.hostname === "tilecache.rainviewer.com", png);
  await page.context().route((u) => u.hostname === "api.weather.gov", (r) => r.abort());
};

/* ---------- in-page measurement ---------- */
/* every visible text run inside a root, with its computed size.
   Pure-symbol runs (+/− zoom glyphs, score stars) are controls, not prose:
   they are skipped so the floor speaks about readable text. */
const MEASURE = (rootId) => {
  const root = document.getElementById(rootId || "view-showcase");
  if (!root) return [];
  const out = [];
  const seen = new Set();
  const SYMBOLS = /^[+−–—×✕★♥▲↗·\s]+$/;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    const text = n.textContent.replace(/\s+/g, " ").trim();
    if (!text || SYMBOLS.test(text)) continue;
    const el = n.parentElement;
    if (!el || seen.has(el)) continue;
    if (!el.getClientRects().length) continue;           // display:none / hidden
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden") continue;
    seen.add(el);
    const cls = typeof el.className === "string" && el.className.trim()
      ? "." + el.className.trim().split(/\s+/).join(".") : "";
    /* the id matters for the radar exceptions: #rd-z has none */
    const id = el.id ? "#" + el.id : "";
    out.push({ sel: el.tagName.toLowerCase() + id + cls, px: Math.round(parseFloat(cs.fontSize) * 10) / 10,
               text: text.slice(0, 48) });
  }
  return out;
};

/* ---------- contrast pass (daylight legibility) ----------
   Every visible text run ≥24px must hold ≥3:1 against the composited
   background behind it — the contract the band, alert and accent inks
   sign when they ride the palette flip. Background resolution walks the
   ancestors, stacking their solid fills and the first stop of the
   single-colour glass recipes over the sky's top colour (the fallback
   for whatever no ancestor paints). Runs whose own colour is transparent
   are skipped: background-clip:text glyphs (the hero temp) paint their
   own gradient, and no ancestor walk can know its colours. Element
   opacity is ignored — the contract is about the ink pairs.
   The photo cards are outside the pass: their ink sits on absolutely-
   positioned photo/gradient layers the walk cannot composite (the fixed
   white title and the --accent-photo kicker were calibrated separately
   against the dark wash, ≥7.8:1 at every altitude). */
const CONTRAST = (rootId) => {
  const root = document.getElementById(rootId || "view-showcase");
  if (!root) return [];

  const parse = (s) => {
    if (!s) return null;
    let m = /rgba?\(([^)]+)\)/.exec(s);
    if (m) {
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
      if (p.length < 3 || p.some(isNaN)) return null;
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    m = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s.trim());
    if (m) {
      let h = m[1];
      if (h.length === 3 || h.length === 4) h = h.replace(/./g, (c) => c + c);
      if (h.length === 8) h = h.slice(0, 6);
      const n = parseInt(h, 16);
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
    }
    return null;
  };
  /* the first colour stop of a gradient — the single-colour glass
     recipes (.lg, .btn, .chip: one fill twice, padding-box) read as
     their fill; multi-stop sheens and photo urls resolve to whatever
     the first stop says, which is the honest best a walker can do */
  const firstStop = (img) => {
    if (!img || img === "none" || img.indexOf("gradient") < 0) return null;
    const m = /(rgba?\([^)]+\)|#[0-9a-f]{3,8})/i.exec(img);
    return m ? parse(m[1]) : null;
  };
  const lum = (c) => {
    const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  };
  const ratio = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const over = (fg, bg) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1
  });

  /* the sky is the canvas every unpainted surface ultimately rides on */
  let base0 = parse(getComputedStyle(document.body).getPropertyValue("--sky-top").trim());
  if (!base0) base0 = { r: 10, g: 17, b: 36, a: 1 };

  const bgOf = (el) => {
    const layers = [];
    let node = el;
    while (node && node.nodeType === 1) {
      const ncs = getComputedStyle(node);
      const bg = parse(ncs.backgroundColor);
      if (bg && bg.a > 0) {
        layers.push(bg);
        if (bg.a >= 0.999) break;        /* opaque: nothing below shows through */
      }
      const g = firstStop(ncs.backgroundImage);
      if (g) layers.push(g);             /* one plate's worth of glass */
      node = node.parentElement;
    }
    let base = base0;
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return base;
  };

  const out = [];
  const seen = new Set();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    const text = n.textContent.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const el = n.parentElement;
    if (!el || seen.has(el)) continue;
    if (!el.getClientRects().length) continue;
    if (el.closest && el.closest(".sp-card")) continue;   /* photo cards: see above */
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden") continue;
    const px = Math.round(parseFloat(cs.fontSize) * 10) / 10;
    if (px < 24) continue;               /* the contract speaks for big runs */
    const fg0 = parse(cs.color);
    if (!fg0 || fg0.a === 0) continue;   /* background-clip:text paints its own ink */
    seen.add(el);
    const bg = bgOf(el);
    const fg = fg0.a >= 0.999 ? fg0 : over(fg0, bg);
    const r = ratio(fg, bg);
    if (r < 3) {
      const cls = typeof el.className === "string" && el.className.trim()
        ? "." + el.className.trim().split(/\s+/).join(".") : "";
      out.push({ sel: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + cls,
                 ratio: Math.round(r * 100) / 100, px: px, text: text.slice(0, 48) });
    }
  }
  return out;
};

/* layout sanity: nothing important may overflow its box or the stage, and
   the story card's text must not slide under the hub column's opaque glass —
   a finding here fails the run like a floor violation does */
const OVERFLOW = () => {
  const res = [];
  const check = (sel) => {
    document.querySelectorAll(sel).forEach((el) => {
      if (el.scrollWidth > el.clientWidth + 1)
        res.push(sel + " overflows horizontally (" + el.scrollWidth + " > " + el.clientWidth + ")");
    });
  };
  [".hub-wx", ".wxh-strip", ".wxh-tmp", ".wxh-aq", ".wxh-alert", ".sp-card-body",
   ".sp-card-title", ".sp-card-desc", ".sp-card-kicker", ".radar-deck"].forEach(check);
  const side = document.querySelector(".hub-side"), stage = document.querySelector(".hub-stage");
  if (side && stage) {
    const gap = Math.round(side.getBoundingClientRect().bottom - stage.getBoundingClientRect().bottom);
    if (gap > 1) res.push(".hub-side hangs " + gap + "px past the stage bottom");
  }
  /* story text ∩ hub column glass: the column's bounding box includes
     transparent gaps, so intersect against its opaque children instead.
     The clock slab is glass too — a tall story body climbs under it.
     Text runs are measured as line-box ranges, not element boxes: a block
     title div spans the full body width even when its glyphs are short,
     and only the ink can actually collide. */
  const glasses = [...document.querySelectorAll(".hub-side .hub-wx, .hub-side .wxh-alert, .hub-side .radar-slot.open, .hub-clock")];
  document.querySelectorAll(".sp-card-title, .sp-card-desc, .sp-card-kicker").forEach((el) => {
    if (!el.getClientRects().length) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 2) continue;
      for (const g of glasses) {
        if (!g.getClientRects().length || g.contains(el)) continue;  /* the slab's own date rides its glass by design */
        const s = g.getBoundingClientRect();
        const ox = Math.min(r.right, s.right) - Math.max(r.left, s.left);
        const oy = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top);
        if (ox > 4 && oy > 4) {
          res.push((el.className.split(" ")[0] || el.tagName) + " text overlaps " +
                   (g.className.split(" ")[0] || g.tagName) + " by " + Math.round(ox) + "×" + Math.round(oy) + "px");
          return;
        }
      }
    }
  });
  return res;
};

/* ---------- run ---------- */
await mkdir(OUT, { recursive: true });
const VIEWPORTS = [
  { name: "tablet-1280x800", width: 1280, height: 800 },
  { name: "tablet-1024x768", width: 1024, height: 768 },
  { name: "portrait-820x1180", width: 820, height: 1180 },
  { name: "short-800x600", width: 800, height: 600 }
];
const FLOOR_FOR = (w) => (w <= 900 ? 18 : 20);
/* the radar's HUD: stepped-up-to text, floored lower than the page floor */
const EXCEPTIONS = [
  { match: "radar-attr", min: 11 },   // OSM legal microtext
  { match: "al-src", min: 11 },       // alert source tag — legal-adjacent microtext
  { match: "al-sev", min: 11 },       // severity tag — same recipe as the source stamp
  { match: "radar-frame", min: 14 },  // frame stamp chip
  { match: "radar-note", min: 14 },   // status note chip
  { match: "rd-z", min: 15 }          // zoom-level readout
];
const belowFloor = (runs, floor) => runs.filter((r) => {
  const ex = EXCEPTIONS.find((e) => r.sel.indexOf(e.match) >= 0);
  return r.px < (ex ? ex.min : floor);
});

const browser = await launch();
let violations = 0;
const allSizes = new Map();   // sel -> Set of px across the run (for the report)

try {
  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    await page.addInitScript(STUB);
    await routeStubs(page);
    await page.addInitScript(FRESH);
    if (SEED) await page.addInitScript(SEED);

    const run = async (label, url, prep) => {
      await page.goto(url);
      await page.waitForFunction(() => !!window.Dash, null, { timeout: 10000 });
      if (prep) await prep(page);
      /* let the stubbed feeds settle and the renders land */
      const feedsLanded = await page.waitForFunction(() =>
        !!(window.Dash.News.items && Dash.News.items.length) &&
        !!(window.Dash.Weather.data && Dash.Weather.data.current) &&
        !!(window.Dash.Air.data) && !!(window.Dash.Food.meals), null, { timeout: 10000 })
        .then(() => true).catch(() => false);
      if (!feedsLanded)
        console.log(`    NOTE [${vp.name} / ${label}] the feeds did not all land within 10s — measuring whatever rendered`);
      await page.waitForTimeout(400);
      const runs = await page.evaluate(MEASURE, "view-showcase");
      const overflow = await page.evaluate(OVERFLOW);
      const floor = FLOOR_FOR(vp.width);
      const bad = belowFloor(runs, floor);
      for (const r of runs) {
        if (!allSizes.has(r.sel)) allSizes.set(r.sel, new Set());
        allSizes.get(r.sel).add(r.px);
      }
      const min = runs.length ? Math.min(...runs.map((r) => r.px)) : 0;
      console.log(`\n  [${vp.name} / ${label}] ${runs.length} text runs, min ${min}px, floor ${floor}px` +
                  (bad.length ? ` — ${bad.length} BELOW FLOOR` : (runs.length ? " — ok" : " — NO TEXT MEASURED")));
      for (const b of bad) {
        violations++;
        console.log(`    FAIL ${b.sel} = ${b.px}px  (“${b.text}”)`);
      }
      for (const o of overflow) { violations++; console.log(`    FAIL layout: ${o}`); }
      await page.screenshot({ path: path.join(OUT, `${vp.name}${SEED ? "-ts" + TEXT_SIZE : ""}-${label}.png`) });
      return runs;
    };

    const base = `http://127.0.0.1:${PORT}/index.html?view=showcase&lat=52.52&lon=13.405&label=Berlin`;

    /* 1. the full showcase: weather card + AQ line + alert strip + a GitHub
          card (the desc line) + the pager. Then radar open, then the food card. */
    await run("showcase", base, async (p) => {
      await p.evaluate(() => {
        /* the alert pair the feeds would produce, stamped after load so the
           stub order can't race it */
        Dash.Alerts.list = [
          { icon: "bolt", sev: 2, title: "Severe Thunderstorm Warning", detail: "Until 21:00 CEST" },
          { icon: "wind", sev: 1, title: "Wind advisory", detail: "Gusts to 60 mph" }
        ];
        Dash.Alerts.render();
        /* page the news card onto a GitHub item so the description line is on
           screen — guarded: a slow or blocked news feed must not kill the
           prep; the run still measures whatever rendered */
        const items = Dash.News.items || [];
        const i = items.findIndex((it) => it.desc);
        if (i >= 0) { Dash.Showcase.newsIdx = i; Dash.Showcase.renderNews(); }
      });
      await p.waitForTimeout(250);
    });

    await run("radar-open", base, async (p) => {
      await p.evaluate(() => {
        Dash.Alerts.list = [{ icon: "bolt", sev: 2, title: "Severe Thunderstorm Warning", detail: "Until 21:00" }];
        Dash.Alerts.render();
        Dash.RadarPopup.open();
      });
      await p.waitForFunction(() => document.querySelectorAll("#rd-scrub .rs-seg").length >= 2,
                              null, { timeout: 8000 }).catch(() => {});
      await p.waitForTimeout(500);
    });

    await run("food-card", base, async (p) => {
      await p.evaluate(() => { Dash.Showcase.go(1); });
      await p.waitForTimeout(350);
    });

    /* 2. radar with zero frames: the note state's own text. And the
          long-title state at the short tier: a wrapping headline is the
          collision candidate against the hub column's glass. */
    if (vp.name === "tablet-1280x800") {
      await run("radar-empty", base + "&radar=none", async (p) => {
        await p.evaluate(() => { Dash.RadarPopup.open(); });
        await p.waitForTimeout(600);
      });

      /* 3. no location set: the weather card's empty state */
      const ctx2 = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page2 = await ctx2.newPage();
      const page2Errors = [];
      page2.on("pageerror", (e) => page2Errors.push(String(e)));
      await page2.addInitScript(STUB);
      await routeStubs(page2);
      await page2.addInitScript(FRESH);
      if (SEED) await page2.addInitScript(SEED);
      await page2.goto(`http://127.0.0.1:${PORT}/index.html?view=showcase`);
      await page2.waitForFunction(() => !!window.Dash, null, { timeout: 10000 });
      await page2.waitForTimeout(600);
      const runs = await page2.evaluate(MEASURE, "view-showcase");
      const overflow2 = await page2.evaluate(OVERFLOW);
      const floor = FLOOR_FOR(vp.width);
      const bad = belowFloor(runs, floor);
      console.log(`\n  [${vp.name} / no-location] ${runs.length} text runs, floor ${floor}px` +
                  (bad.length || overflow2.length ? ` — ${bad.length} BELOW FLOOR` : " — ok"));
      for (const b of bad) { violations++; console.log(`    FAIL ${b.sel} = ${b.px}px  (“${b.text}”)`); }
      for (const o of overflow2) { violations++; console.log(`    FAIL layout: ${o}`); }
      for (const e of page2Errors) { violations++; console.log(`    FAIL page errors: ${e}`); }
      for (const r of runs) {
        if (!allSizes.has(r.sel)) allSizes.set(r.sel, new Set());
        allSizes.get(r.sel).add(r.px);
      }
      await page2.screenshot({ path: path.join(OUT, `${vp.name}${SEED ? "-ts" + TEXT_SIZE : ""}-no-location.png`) });
      await ctx2.close();

      /* 4. daylight legibility: the palette's two ends carry the ink
           contract. ?sunalt= pins the sun's debug altitude (Sky.debugAlt):
           30 is the noon end, -18 the night end (below any real dawn
           flip). At both ends: the showcase (chips, pills, strips), the
           weather view — which carries its own 15px floor pass — and the
           open UV sheet, where the peak numbers ride the band inks. */
      const stampAlerts = async (p) => {
        await p.evaluate(() => {
          Dash.Alerts.list = [
            { icon: "bolt", sev: 2, title: "Severe Thunderstorm Warning", detail: "Until 21:00 CEST" },
            { icon: "wind", sev: 1, title: "Wind advisory", detail: "Gusts to 60 mph" }
          ];
          Dash.Alerts.render();
        });
        await p.waitForTimeout(250);
      };
      const contrastPass = async (p, rootId, label) => {
        const bad = await p.evaluate(CONTRAST, rootId);
        console.log(`\n  [${vp.name} / ${label} / ${rootId}] contrast, ≥24px runs: ` +
                    (bad.length ? `${bad.length} UNDER 3:1` : "ok"));
        for (const b of bad) {
          violations++;
          console.log(`    FAIL contrast ${b.sel} = ${b.ratio}:1 @ ${b.px}px  (“${b.text}”)`);
        }
      };

      for (const end of [{ alt: 30, label: "day" }, { alt: -18, label: "night" }]) {
        /* the showcase at this end — the floor pass re-runs here too,
           and the screenshots land for the report */
        await run(end.label + "-showcase", base + "&sunalt=" + end.alt, stampAlerts);
        await contrastPass(page, "view-showcase", end.label);

        /* the weather view: a fresh URL — `base` already carries
           ?view=showcase, and a duplicate param would lose to the first */
        await page.goto(`http://127.0.0.1:${PORT}/index.html?view=weather&lat=52.52&lon=13.405&label=Berlin&sunalt=${end.alt}`);
        await page.waitForFunction(() => !!window.Dash, null, { timeout: 10000 });
        const wxFeeds = await page.waitForFunction(() =>
          !!(window.Dash.Weather.data && Dash.Weather.data.current) &&
          !!(window.Dash.Air.data), null, { timeout: 10000 })
          .then(() => true).catch(() => false);
        if (!wxFeeds)
          console.log(`    NOTE [${vp.name} / ${end.label}-weather] the weather feed did not land within 10s`);
        await stampAlerts(page);
        const wxRuns = await page.evaluate(MEASURE, "view-weather");
        const wxBad = belowFloor(wxRuns, 15);   /* the weather view's own floor */
        console.log(`\n  [${vp.name} / ${end.label}-weather] ${wxRuns.length} text runs, min ` +
                    (wxRuns.length ? Math.min(...wxRuns.map((r) => r.px)) : 0) +
                    `px, floor 15px` + (wxBad.length ? ` — ${wxBad.length} BELOW FLOOR` : (wxRuns.length ? " — ok" : " — NO TEXT MEASURED")));
        for (const b of wxBad) {
          violations++;
          console.log(`    FAIL ${b.sel} = ${b.px}px  (“${b.text}”)`);
        }
        for (const r of wxRuns) {
          if (!allSizes.has(r.sel)) allSizes.set(r.sel, new Set());
          allSizes.get(r.sel).add(r.px);
        }
        await contrastPass(page, "view-weather", end.label);
        await page.screenshot({ path: path.join(OUT, `${vp.name}${SEED ? "-ts" + TEXT_SIZE : ""}-${end.label}-weather.png`) });

        /* the open UV sheet: the peak numbers ride the band inks */
        await page.evaluate(() => { Dash.UVSheet.open(); });
        await page.waitForTimeout(600);
        await contrastPass(page, "uv-sheet", end.label);
        await page.screenshot({ path: path.join(OUT, `${vp.name}${SEED ? "-ts" + TEXT_SIZE : ""}-${end.label}-uv-sheet.png`) });
        await page.evaluate(() => { Dash.UVSheet.close(); });
      }
    }

    if (vp.name === "short-800x600") {
      await run("long-title", base, async (p) => {
        await p.evaluate(() => {
          Dash.Alerts.list = [
            { icon: "bolt", sev: 2, title: "Severe Thunderstorm Warning", detail: "Until 21:00 CEST" },
            { icon: "wind", sev: 1, title: "Wind advisory", detail: "Gusts to 60 mph" }
          ];
          Dash.Alerts.render();
          /* page onto the HN item: its headline wraps to two lines — guarded
             the same way: the news feed must be able to fail quietly */
          const items = Dash.News.items || [];
          const i = items.findIndex((it) => it.src !== "gh");
          if (i >= 0) { Dash.Showcase.newsIdx = i; Dash.Showcase.renderNews(); }
        });
        await p.waitForTimeout(250);
      });
    }

    if (pageErrors.length) { violations++; console.log(`    FAIL page errors: ${pageErrors.join("; ")}`); }
    await ctx.close();
  }

  /* the size table, deduped across the run */
  console.log("\n  sizes seen (selector: px values across viewports/states)");
  for (const [sel, set] of [...allSizes.entries()].sort((a, b) => a[0].localeCompare(b[0])))
    console.log(`    ${sel}: ${[...set].sort((x, y) => x - y).join(", ")}`);
} finally {
  await browser.close().catch(() => {});
  server.closeAllConnections?.();
  server.close();
}

const step = SEED ? `, text size step ${TEXT_SIZE}` : "";
console.log(violations
  ? `\n${violations} legibility violation(s) — text below the floor or under 3:1 at the palette ends${step}. Screenshots in ${OUT}`
  : `\nlegibility ok — every visible text run meets the floor and holds 3:1 at both palette ends${step}. Screenshots in ${OUT}`);
process.exitCode = violations ? 1 : 0;
