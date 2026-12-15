(function () {
"use strict";

var BUILD = "v54";   // shown in Settings ▸ fineprint; helps spot stale caches

/* ================================================================
   HELPERS
   ================================================================ */
var RAD = Math.PI / 180;
var DAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
var DAYS_SHORT = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
var MONTHS = ["January","February","March","April","May","June",
              "July","August","September","October","November","December"];
var MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun",
                    "Jul","Aug","Sep","Oct","Nov","Dec"];

function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function pad(n) { return (n < 10 ? "0" : "") + n; }
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
/* Four native passes, but only when there is something to escape: four
   indexOf scans are an order of magnitude cheaper than four replace passes,
   and almost every string that reaches here (numbers, labels, temperatures)
   is clean. The replace chain stays the slow path so a headline full of
   quotes never regresses. */
function esc(s) {
  s = String(s);
  if (s.indexOf("&") < 0 && s.indexOf("<") < 0 && s.indexOf(">") < 0 && s.indexOf('"') < 0) return s;
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;")
          .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
/* Feed-derived links get exactly one scheme: http(s). The kiosk gate only
   intercepts a[href^='http'], so a javascript: or data: href that rides in
   from a community-editable field (TheMealDB's strSource!) or a compromised
   response would skip the confirmation sheet and execute on tap. Anything
   else comes back null and the caller renders the text without a link. */
function safeUrl(u) {
  /* empty must mean empty: new URL("") resolves to the base itself and
     new URL(null) to "<base>/null" — both truthy http(s) links that would
     silently replace the caller's working fallback (a meal's youtube url,
     the recipe search) with a 404 or a link back to the dashboard itself.
     Credential-bearing urls are never legitimate in a feed, and the
     confirmation sheet would display them verbatim. */
  if (typeof u !== "string" || !u.trim()) return null;
  try {
    var p = new URL(u, location.href);
    if (p.username || p.password) return null;
    return (p.protocol === "https:" || p.protocol === "http:") ? p.href : null;
  } catch (e) { return null; }
}
function hexToRgb(h) {
  h = h.replace("#", "");
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  var n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex(r, g, b) {
  return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}
/* WCAG relative luminance — the one number the ink-pair picks ride on:
   an accent brighter than ~0.19 wants dark ink, a darker one wants white */
function relLum(rgb) {
  function lin(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

function lerpHex(a, b, t) {
  var pa = hexToRgb(a), pb = hexToRgb(b);
  return rgbToHex(
    Math.round(lerp(pa[0], pb[0], t)),
    Math.round(lerp(pa[1], pb[1], t)),
    Math.round(lerp(pa[2], pb[2], t))
  );
}
/* fetch with a hard deadline. On kiosk networks (captive portal, DNS
   blackhole) a connect can stay pending for minutes to hours, and every
   view gates on a `fetching` latch that only the promise chain releases —
   one hung request would pin its view for the whole session. Aborting at
   the deadline drops the request into the catch paths that already exist
   (error card, cache fallback). Engines without AbortController (older
   Silk on Fire tablets) get the plain fetch, exactly as before. The timer
   covers the connect/headers phase, which is where hangs actually happen;
   a slow-but-alive body still streams through. */
function fetchT(url, ms) {
  if (typeof AbortController === "undefined") return fetch(url);
  var ctl = new AbortController();
  var timer = setTimeout(function () { ctl.abort(); }, ms || 15000);
  var p;
  try { p = fetch(url, { signal: ctl.signal }); }
  /* a synchronous throw would leak the timer and escape the caller's
     chain before it could pin a latch — hand it back as a rejection */
  catch (e) { clearTimeout(timer); return Promise.reject(e); }
  return p.then(
    function (r) { clearTimeout(timer); return r; },
    function (e) {
      clearTimeout(timer);
      /* "The user aborted a request" reads wrong on a kiosk with no user;
         the surfaces that print e.message should say what happened */
      throw (e && e.name === "AbortError") ? new Error("request timed out") : e;
    }
  );
}

/* Promise.allSettled for older engines (e.g. older Silk on Fire tablets) */
function allSettled(ps) {
  return Promise.all(ps.map(function (p) {
    return Promise.resolve(p).then(
      function (value) { return { status: "fulfilled", value: value }; },
      function (reason) { return { status: "rejected", reason: reason }; }
    );
  }));
}
function timeAgo(ts) {
  var s = Date.now() / 1000 - ts;
  if (s < 60) return "now";            /* also covers clock-skewed future stamps */
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  return Math.floor(s / 86400) + "d ago";
}
function toast(msg, ms) {
  var t = $("#toast");
  /* the toast is a role="status" live region: setting the same text
     twice in a row is not a change, and a live region only announces
     changes — so clear first and let the message land a frame later.
     Two toasts back to back ("Set a location first" after a denied
     prompt, say) then announce every time. Both timers get cleared:
     a stale hide-timer would yank the next message off-screen. */
  t.textContent = "";
  t.classList.remove("show");
  clearTimeout(t._h);
  clearTimeout(t._h2);
  t._h = setTimeout(function () {
    t.textContent = msg;
    t.classList.add("show");
  }, 30);
  t._h2 = setTimeout(function () { t.classList.remove("show"); }, (ms || 3400) + 30);
}

/* While a true modal (Settings, the radar popup) is up, the dashboard
   behind it leaves the tab order and the a11y tree — otherwise Tab walks
   out of the dialog and into controls hidden under the backdrop (A11).
   Engines without `inert` ignore the assignment: there the old behaviour
   stands, no worse than before. One helper so open and close can never
   drift apart. */
function setModalInert(on) {
  ["#views", "#topbar", "#hub-fab"].forEach(function (sel) {
    var el = $(sel);
    if (el) el.inert = on;
  });
}

/* ================================================================
   ICONS — inline SVGs replace emoji everywhere: crisper at any
   size, tinted to match the theme, and no platform emoji font.
   Stroke icons inherit currentColor; weather scenes use a small
   fixed palette that reads on both dark and light skies.
   ================================================================ */
var IC = {
  clock:   '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.4V12l3.1 1.9"/>',
  showcase: '<rect x="3.2" y="4.6" width="17.6" height="14.8" rx="3"/><path d="M10.2 9.6v4.8l4.4-2.4z"/>',
  weather: '<circle cx="8" cy="6.8" r="2.9"/><path d="M18 11.2h-1.26A8 8 0 1 0 9 21.2h9a5 5 0 0 0 0-10z"/>',
  news:    '<rect x="4" y="3.6" width="16" height="16.8" rx="2.2"/><path d="M8 8.4h8M8 12h8M8 15.6h4.6"/>',
  food:    '<path d="M5.6 3.4v4.2a2.4 2.4 0 0 0 4.8 0V3.4"/><path d="M8 3.4v4.2"/><path d="M8 10v10.6"/><path d="M16.9 3c2.1 1.9 3.2 4.3 3.2 7 0 2.2-1.2 3.9-3.2 4.6v6"/>',
  grid:    '<rect x="3.6" y="3.6" width="7" height="7" rx="1.9"/><rect x="13.4" y="3.6" width="7" height="7" rx="1.9"/><rect x="3.6" y="13.4" width="7" height="7" rx="1.9"/><rect x="13.4" y="13.4" width="7" height="7" rx="1.9"/>',
  pin:     '<path d="M20 10.4c0 5.8-8 11.6-8 11.6s-8-5.8-8-11.6a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10.2" r="2.9"/>',
  gear:    '<circle cx="12" cy="12" r="3.1"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  radar:   '<circle cx="12" cy="12" r="8.6"/><circle cx="12" cy="12" r="4.2"/><path d="m12 12 5.9-5.9"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
  shuffle: '<polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/>',
  search:  '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  book:    '<path d="M2.5 4.6h6a3.5 3.5 0 0 1 3.5 3.5v11.3a2.8 2.8 0 0 0-2.8-2.8H2.5Z"/><path d="M21.5 4.6h-6a3.5 3.5 0 0 0-3.5 3.5v11.3a2.8 2.8 0 0 1 2.8-2.8h6.7Z"/>',
  ext:     '<path d="M7.5 16.5 16.5 7.5"/><path d="M9.5 7.5h7v7"/>',
  x:       '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
  info:    '<circle cx="12" cy="12" r="8.8"/><path d="M12 11.2v5.2"/><circle cx="12" cy="7.9" r="1.1" fill="currentColor" stroke="none"/>',
  drop:    '<path d="m12 2.7 5.66 5.66a8 8 0 1 1-11.32 0Z"/>',
  play:    '<path d="M7.6 4.9v14.2L19.3 12Z" fill="currentColor" stroke="none"/>',
  pause:   '<path d="M7 5h3.1v14H7ZM13.9 5H17v14h-3.1Z" fill="currentColor" stroke="none"/>',
  chevL:   '<path d="M15 5.2 8.2 12 15 18.8"/>',
  chevR:   '<path d="M9 5.2 15.8 12 9 18.8"/>',
  /* severe-weather glyphs */
  bolt:    '<path d="M13 2.2 4.8 13.4h5.6L9.6 21.8 19.2 10h-5.9z"/>',
  snow:    '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/>',
  /* stat-chip glyphs: the weather chips carry an icon instead of a word */
  thermo:  '<path d="M14 14.8V4.5a2.5 2.5 0 0 0-5 0v10.3a4.5 4.5 0 1 0 5 0Z"/>',
  up:      '<path d="M12 19V5"/><path d="m6.5 10.5 5.5-5.5 5.5 5.5"/>',
  down:    '<path d="M12 5v14"/><path d="m6.5 13.5 5.5 5.5 5.5-5.5"/>',
  wind:    '<path d="M9.6 4.6A2 2 0 1 1 11 8H2.5"/><path d="M12.6 19.4A2 2 0 1 0 14 16H2.5"/><path d="M17.5 7.5a2.5 2.5 0 1 1 1.9 4.2H2.5"/>',
  sun:     '<circle cx="12" cy="12" r="4"/><path d="M12 2.6v2.2M12 19.2v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.6 12h2.2M19.2 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/>',
  moon:    '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  sunset:  '<path d="M17 18a5 5 0 0 0-10 0"/><path d="M12 9V2.6"/><path d="m9 6 3 3 3-3"/><path d="M2.5 18H5M19 18h2.5"/><path d="M2 21.5h20"/>',
  cloudrain: '<path d="M20 16.6A5 5 0 0 0 18 7h-1.26A8 8 0 1 0 4 15.25"/><path d="M8 14.5v3.5M12 16v3.5M16 14.5v3.5"/>',
  /* air quality: a gust on the left, particles drifting off to the right */
  air: '<path d="M3 9.3h9.3a2.5 2.5 0 1 0-2.4-3.2"/><path d="M3 14.3h12.4"/><circle cx="19" cy="8" r="1.5" fill="currentColor" stroke="none"/><circle cx="20.4" cy="13.2" r="1.2" fill="currentColor" stroke="none"/><circle cx="17.8" cy="18" r="1.3" fill="currentColor" stroke="none"/>'
};
function svgIcon(name, cls) {
  return '<svg class="ic' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (IC[name] || "") + "</svg>";
}

/* shimmer placeholders: the news tab's rows and the food tab's photo slots.
   The same shapes stand in for content while a feed is on the way. */
function skelNewsRows() {
  var rows = "";
  for (var i = 0; i < 6; i++) {
    rows += '<div class="row"><span class="skel rk"></span>' +
      '<span class="skel tt' + (i % 2 ? " short" : "") + '"></span></div>';
  }
  return '<div class="hn-skel" aria-hidden="true">' + rows + "</div>";
}
function skelFoodSlots() {
  var s = "";
  for (var i = 0; i < 8; i++) s += '<span class="skel fsk"></span>';
  return s;
}

/* --- weather condition scenes (64×64, built from small parts) --- */
var WX_CLOUD = '<g fill="#ccd6e8"><circle cx="8" cy="14" r="4.6"/><circle cx="13.4" cy="10.9" r="5.6"/><circle cx="17.6" cy="14.7" r="3.9"/><rect x="3.4" y="13.9" width="18.1" height="4.7" rx="2.35"/></g>';
var WX_CLOUD_D = '<g fill="#9daac4"><circle cx="8" cy="14" r="4.6"/><circle cx="13.4" cy="10.9" r="5.6"/><circle cx="17.6" cy="14.7" r="3.9"/><rect x="3.4" y="13.9" width="18.1" height="4.7" rx="2.35"/></g>';
var WX_SUN = '<circle cx="12" cy="12" r="4.7" fill="#ffc24d"/><g stroke="#ffc24d" stroke-width="2.9" stroke-linecap="round"><path d="M12 2.9v2.3M12 18.8v2.3M2.9 12h2.3M18.8 12h2.3M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/></g>';
var WX_MOON = '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" fill="#e9edf8"/>';
var WX_RAIN = '<g stroke="#7fb0ff" stroke-width="2.3" stroke-linecap="round"><path d="M8.4 19.9 7 22.8M12.9 19.9l-1.4 3M17.4 19.9l-1.4 3"/></g>';
var WX_RAIN2 = '<g stroke="#7fb0ff" stroke-width="2.3" stroke-linecap="round"><path d="M10.3 19.9 9 22.7M15.5 19.9l-1.3 2.8"/></g>';
var WX_RAIN4 = '<g stroke="#7fb0ff" stroke-width="2.6" stroke-linecap="round"><path d="M6.8 19.7 5.2 23M10.6 19.7 9 23M14.4 19.7l-1.6 3.3M18.2 19.7l-1.6 3.3"/></g>';
var WX_DRIZZLE = '<g fill="#7fb0ff"><circle cx="8.6" cy="21" r="1.45"/><circle cx="12.9" cy="21" r="1.45"/><circle cx="17.2" cy="21" r="1.45"/></g>';
var WX_SNOW = '<g stroke="#dfe9ff" stroke-width="1.9" stroke-linecap="round"><path d="M7.2 19.9v3.4M5.65 20.8l3.1 1.7M8.75 20.8l-3.1 1.7"/><path d="M12.9 19.9v3.4M11.35 20.8l3.1 1.7M14.45 20.8l-3.1 1.7"/><path d="M18.6 19.9v3.4M17.05 20.8l3.1 1.7M20.15 20.8l-3.1 1.7"/></g>';
var WX_FOG = '<g stroke="#b6c1d4" stroke-width="2.3" stroke-linecap="round"><path d="M5.6 20.7h12.8M8.6 23.1h8.4"/></g>';
var WX_BOLT = '<path d="M13.4 2.6 5.4 13.6h5L9.6 21.4l8.4-11h-5l1.4-7.8Z" fill="#ffd166"/>';
var WX_FREEZE = '<g stroke="#7fb0ff" stroke-width="2.2" stroke-linecap="round"><path d="M8.8 19.9 7.6 22.6M13.2 19.9l-1.2 2.7"/></g><g stroke="#dfe9ff" stroke-width="1.8" stroke-linecap="round"><path d="M18.2 20.2v3M16.9 20.95l2.6 1.5M19.5 20.95l-2.6 1.5"/></g>';
var WX_HAIL = '<g fill="#dfe9ff"><circle cx="7.2" cy="21.2" r="1.5"/><circle cx="18.6" cy="21.2" r="1.5"/></g>';

/* place a 24-unit design space centred on (cx,cy), scaled by s */
function wxG(cx, cy, s, inner) {
  return '<g transform="translate(' + (cx - 12 * s).toFixed(1) + "," + (cy - 12 * s).toFixed(1) + ") scale(" + s + ')">' + inner + "</g>";
}
function wmoIcon(code, isDay) {
  var cel = isDay ? WX_SUN : WX_MOON;
  var body;
  switch (code) {
    case 0:  body = wxG(32, 32, 2.05, cel); break;
    case 1:  body = wxG(23, 21, 1.4, cel) + wxG(39, 40, 1.45, WX_CLOUD); break;
    case 2:  body = wxG(21, 19, 1.55, cel) + wxG(38, 38, 1.8, WX_CLOUD); break;
    case 3:  body = wxG(23, 23, 1.45, WX_CLOUD_D) + wxG(39, 39, 1.7, WX_CLOUD); break;
    case 45: case 48:
      body = wxG(32, 27, 1.75, WX_CLOUD + WX_FOG); break;
    case 51: case 53: case 55:
      body = wxG(32, 27, 1.8, WX_CLOUD + WX_DRIZZLE); break;
    case 56: case 57: case 66: case 67:
      body = wxG(32, 27, 1.8, WX_CLOUD + WX_FREEZE); break;
    case 61: body = wxG(32, 27, 1.8, WX_CLOUD + WX_RAIN2); break;
    case 63: case 80: case 81:
      body = wxG(32, 27, 1.8, WX_CLOUD + WX_RAIN); break;
    case 65: case 82:
      body = wxG(32, 27, 1.8, WX_CLOUD + WX_RAIN4); break;
    case 71: case 73: case 75: case 77: case 85: case 86:
      body = wxG(32, 27, 1.8, WX_CLOUD + WX_SNOW); break;
    case 95: body = wxG(32, 24, 1.7, WX_CLOUD) + wxG(33, 43, 1.3, WX_BOLT); break;
    case 96: case 99:
      body = wxG(32, 24, 1.7, WX_CLOUD) + wxG(33, 42, 1.25, WX_BOLT) + wxG(32, 30, 1.7, WX_HAIL); break;
    default: body = wxG(32, 32, 1.9, WX_CLOUD);
  }
  return '<svg class="wxsvg" viewBox="0 0 64 64" aria-hidden="true">' + body + "</svg>";
}

/* ================================================================
   STORE — settings + offline cache (localStorage)
   ================================================================ */
var Store = {
  settings: { lat: null, lon: null, label: "", timeFmt: "auto", units: "imperial", radarZoom: 6, glassTint: "clear", lite: false, splitInterval: 20, textSize: 0, nightOn: true, nightFrom: "20:00", nightTo: "06:00", nightIdle: 5, calendarUrl: "", newsSources: { hn: true, devto: true, gh: true, ars: true, tc: true, bbc: true, npr: true, guardian: true, aj: true, scidaily: true }, places: [] },
  KEY: "dash.settings.v1",
  load: function () {
    try {
      var s = JSON.parse(localStorage.getItem(this.KEY));
      if (s) for (var k in this.settings) if (s[k] !== undefined) this.settings[k] = s[k];
    } catch (e) {}
  },
  save: function () {
    try { localStorage.setItem(this.KEY, JSON.stringify(this.settings)); } catch (e) {}
  },
  cache: function (name, val) {
    var rec = { t: Date.now(), d: val };
    try { localStorage.setItem("dash.cache." + name + ".v1", JSON.stringify(rec)); } catch (e) {}
    this._c = this._c || {};
    this._c[name] = rec;          /* keep the parsed copy: read-back is free */
  },
  getCached: function (name) {
    var key = "dash.cache." + name + ".v1";
    try {
      var raw = localStorage.getItem(key);
      if (raw === null) return null;
      this._c = this._c || {};
      if (this._raw && this._raw[name] === raw) return this._c[name];
      var rec = JSON.parse(raw);
      this._raw = this._raw || {};
      this._raw[name] = raw; this._c[name] = rec;
      return rec;
    } catch (e) { return null; }
  },

  /* location-scoped caches: a saved place's weather and air data must not
     leak into another place's view. News and food are place-independent
     and stay on the plain names. The NWS alerts keep their lat/lon stamp
     (see Alerts.pick) instead of a suffix, so a moved tablet falls
     through to derived alerts immediately. */
  locKey: function () {
    var s = this.settings;
    return s.lat === null ? "none" : s.lat.toFixed(4) + "," + s.lon.toFixed(4);
  },
  cacheL: function (name, val) { this.cache(name + "@" + this.locKey(), val); },
  getCachedL: function (name) { return this.getCached(name + "@" + this.locKey()); },
  /* drop one place's location-scoped caches — called when a saved place
     is removed and it is not the place currently being viewed */
  dropL: function (name, lat, lon) {
    try { localStorage.removeItem("dash.cache." + name + "@" + lat.toFixed(4) + "," + lon.toFixed(4) + ".v1"); } catch (e) {}
  },
  /* drop one plain cache record — the calendar's old-URL key is the
     caller for now; parsed copies go with it or the next read of the
     (recreated) key could be served from memory */
  drop: function (name) {
    try { localStorage.removeItem("dash.cache." + name + ".v1"); } catch (e) {}
    if (this._raw) delete this._raw[name];
    if (this._c) delete this._c[name];
  },

  /* Storage honesty (U15): every localStorage touch in this file
     swallows its exceptions — right for resilience, wrong for the
     owner. A kiosk in private mode or on a full quota loses settings,
     saved places, the idle mark and every cache at each reload, with
     nothing anywhere saying so. One write-read-delete of a sentinel
     key at boot settles the question once; the diagnostics line and a
     toast carry the answer. */
  storageOk: true,
  probe: function () {
    try {
      localStorage.setItem("dash.probe", "1");
      this.storageOk = localStorage.getItem("dash.probe") === "1";
      localStorage.removeItem("dash.probe");
    } catch (e) { this.storageOk = false; }
    return this.storageOk;
  },

  /* Age-based eviction: caches never evicted — a kiosk that runs for
     months accumulates every place it ever visited, every calendar URL
     it ever rotated through, every news and weather record between.
     Anything older than 30 days goes; a record with no parsable stamp
     goes with it (nothing honest can be built from it, and it can only
     predate the stamp itself). The sweep runs once per boot, guarded
     like every other storage touch: hygiene must never outrank boot. */
  sweep: function () {
    try {
      var cutoff = Date.now() - 30 * 86400000;
      var dead = [], i, k, t;
      for (i = 0; i < localStorage.length; i++) {
        k = localStorage.key(i);
        if (!k || k.indexOf("dash.cache.") !== 0) continue;
        t = 0;
        try { t = (JSON.parse(localStorage.getItem(k)) || {}).t || 0; } catch (e) {}
        if (!t || t < cutoff) dead.push(k);
      }
      for (i = 0; i < dead.length; i++) localStorage.removeItem(dead[i]);
    } catch (e) {}
  },

  /* freshness horizons (ms). Every cache record carries a `t` stamp that
     nothing used to read — so a kiosk rebooted into a dead network showed
     cached weather, a cached alert strip and a cached AQI chip with zero
     indication any of it was old. The horizons say how long a record may
     stand in for fresh data before the surface showing it must say so:
     weather gets a long rope (a day-old read is still more useful on a
     wall than a blank, it just has to be labelled), air and official
     alerts get a short one — a stale AQI chip or an unconfirmed red alert
     is worse than none. */
  TTL: { weather: 6 * 3600000, aq: 2 * 3600000, alerts: 2 * 3600000 },
  ageMs: function (rec) { return rec && rec.t ? Date.now() - rec.t : Infinity; }
};

function placeKey(p) { return p.lat.toFixed(4) + "," + p.lon.toFixed(4); }

/* ================================================================
   ASTRO — sun position, sunrise/sunset, moon phase & drawing
   (simplified NOAA algorithms; accurate to ~1-2 minutes)
   ================================================================ */
var Astro = {
  SYNODIC: 29.530588853,                 // synodic month, days
  NEW_MOON: Date.UTC(2000, 0, 6, 18, 14), // reference new moon

  jd: function (date) { return date.getTime() / 86400000 + 2440587.5; },

  params: function (date) {
    var n = this.jd(date) - 2451545.0;
    var mL = (280.460 + 0.9856474 * n) % 360;          // mean longitude
    var mA = (357.528 + 0.9856003 * n) % 360;          // mean anomaly
    var eL = mL + 1.915 * Math.sin(mA * RAD) + 0.020 * Math.sin(2 * mA * RAD); // ecliptic longitude
    var ob = 23.439 - 0.0000004 * n;                    // obliquity
    var decl = Math.asin(Math.sin(ob * RAD) * Math.sin(eL * RAD)) / RAD;
    var ra = Math.atan2(Math.cos(ob * RAD) * Math.sin(eL * RAD), Math.cos(eL * RAD)) / RAD;
    var y0 = Date.UTC(date.getUTCFullYear(), 0, 1);
    var doy = (Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - y0) / 86400000 + 1;
    var B = 2 * Math.PI * (doy - 1) / 365;
    var eot = 229.18 * (0.000075 + 0.001868 * Math.cos(B) - 0.032071 * Math.sin(B)
              - 0.014615 * Math.cos(2 * B) - 0.040849 * Math.sin(2 * B)); // equation of time, minutes
    return { n: n, decl: decl, ra: ra, eot: eot };
  },

  /* returns { altitude, azimuth, hourAngle } in degrees; azimuth from North, clockwise */
  position: function (date, lat, lon) {
    var p = this.params(date);
    var gmst = (18.697374558 + 24.06570982441908 * p.n) % 24;
    var lst = ((gmst + lon / 15) % 24 + 24) % 24;
    var H = ((lst * 15 - p.ra + 540) % 360) - 180;
    var sinAlt = Math.sin(lat * RAD) * Math.sin(p.decl * RAD) +
                 Math.cos(lat * RAD) * Math.cos(p.decl * RAD) * Math.cos(H * RAD);
    var alt = Math.asin(clamp(sinAlt, -1, 1)) / RAD;
    var cosAz = 0;
    var cosAlt = Math.cos(alt * RAD);
    if (Math.abs(cosAlt) > 1e-6) {
      cosAz = (Math.sin(p.decl * RAD) - Math.sin(lat * RAD) * sinAlt) / (Math.cos(lat * RAD) * cosAlt);
    }
    var az = Math.acos(clamp(cosAz, -1, 1)) / RAD;
    if (H > 0) az = 360 - az; // afternoon -> west
    return { altitude: alt, azimuth: az, hourAngle: H };
  },

  /* sunrise/sunset for the local calendar day of `date` (official -0.833° zenith) */
  sunriseSunset: function (date, lat, lon) {
    var p = this.params(date);
    var cosH0 = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * Math.sin(p.decl * RAD)) /
                (Math.cos(lat * RAD) * Math.cos(p.decl * RAD));
    if (cosH0 < -1) return { polarDay: true };
    if (cosH0 > 1) return { polarNight: true };
    var H0 = Math.acos(cosH0) / RAD;               // hour angle, degrees
    var noonUTC = 12 - lon / 15 - p.eot / 60;      // solar noon in UTC hours
    var mid = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    return {
      sunrise: new Date(mid + (noonUTC - H0 / 15) * 3600000),
      sunset:  new Date(mid + (noonUTC + H0 / 15) * 3600000)
    };
  },

  /* moon phase: 0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter */
  moonPhase: function (date) {
    var days = (date.getTime() - this.NEW_MOON) / 86400000;
    var phase = (((days % this.SYNODIC) + this.SYNODIC) % this.SYNODIC) / this.SYNODIC;
    var illum = (1 - Math.cos(2 * Math.PI * phase)) / 2;
    return { phase: phase, illum: illum, name: this.moonName(phase) };
  },

  moonName: function (p) {
    if (p < 0.02 || p > 0.98) return "New Moon";
    if (p < 0.23) return "Waxing Crescent";
    if (p < 0.27) return "First Quarter";
    if (p < 0.48) return "Waxing Gibbous";
    if (p < 0.52) return "Full Moon";
    if (p < 0.73) return "Waning Gibbous";
    if (p < 0.77) return "Last Quarter";
    return "Waning Crescent";
  },

  /* Draw the moon with an accurate terminator (ellipse) + subtle craters.
      Northern-hemisphere orientation: waxing lit on the right.
      opts: { size, mirror } — mirror=true flips for southern hemisphere.
      The phase moves 0.034 a day, so this is repainted only when something
      that changes the picture changes (or, at 5-decimal phase resolution,
      once a minute) — not on every view switch or window focus. */
  drawMoon: function (canvas, phase, opts) {
    opts = opts || {};
    var size = opts.size || 200;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var key = size + "," + dpr + "," + phase.toFixed(5) + "," + (opts.mirror ? 1 : 0);
    if (canvas._moonKey === key) return;
    canvas._moonKey = key;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = size + "px";
    canvas.style.height = size + "px";
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    if (opts.mirror) { ctx.translate(size, 0); ctx.scale(-1, 1); }

    var cx = size / 2, cy = size / 2, r = size * 0.34;

    /* halo */
    var halo = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, r * 1.45);
    halo.addColorStop(0, "rgba(240,238,218,0.22)");
    halo.addColorStop(1, "rgba(240,238,218,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, size, size);

    /* dark side */
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 2 * Math.PI);
    ctx.fillStyle = "#1b2130";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.10)";
    ctx.lineWidth = 1;
    ctx.stroke();

    /* lit region path: limb semicircle + terminator half-ellipse */
    var c = Math.cos(phase * 2 * Math.PI);   // +1 new, 0 quarter, -1 full
    var rx = r * Math.abs(c);
    var waxing = phase < 0.5;
    var litPath = function () {
      ctx.beginPath();
      if (waxing) {
        ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI / 2, false);            // right limb
        if (c > 0) ctx.ellipse(cx, cy, rx, r, 0, Math.PI / 2, -Math.PI / 2, true);   // crescent: bulge right
        else       ctx.ellipse(cx, cy, rx, r, 0, Math.PI / 2, 3 * Math.PI / 2, false); // gibbous: bulge left
      } else {
        ctx.arc(cx, cy, r, Math.PI / 2, 3 * Math.PI / 2, false);         // left limb
        if (c > 0) ctx.ellipse(cx, cy, rx, r, 0, 3 * Math.PI / 2, Math.PI / 2, true);  // waning crescent
        else       ctx.ellipse(cx, cy, rx, r, 0, -Math.PI / 2, Math.PI / 2, false);    // waning gibbous
      }
      ctx.closePath();
    };

    litPath();
    ctx.fillStyle = "#f2eeda";
    ctx.shadowColor = "rgba(242,238,218,0.45)";
    ctx.shadowBlur = r * 0.3;
    ctx.fill();
    ctx.shadowBlur = 0;

    /* craters + maria, clipped to the lit part */
    ctx.save();
    litPath();
    ctx.clip();
    var MARIA = [
      { x: -0.18, y: -0.12, r: 0.24 }, { x: 0.22, y: 0.24, r: 0.18 }, { x: 0.05, y: -0.35, r: 0.14 }
    ];
    var CRATERS = [
      { x: -0.30, y: -0.28, r: 0.10 }, { x: 0.12, y: -0.42, r: 0.07 }, { x: 0.38, y: 0.10, r: 0.09 },
      { x: -0.08, y: 0.34, r: 0.06 },  { x: 0.28, y: -0.12, r: 0.05 }, { x: -0.46, y: 0.20, r: 0.05 },
      { x: 0.02, y: 0.02, r: 0.04 },   { x: 0.44, y: -0.34, r: 0.04 }, { x: -0.22, y: -0.52, r: 0.035 },
      { x: -0.40, y: 0.44, r: 0.04 },  { x: 0.20, y: 0.44, r: 0.045 }
    ];
    var i;
    ctx.fillStyle = "rgba(150,143,120,0.14)";
    for (i = 0; i < MARIA.length; i++) {
      ctx.beginPath();
      ctx.arc(cx + MARIA[i].x * r, cy + MARIA[i].y * r, MARIA[i].r * r, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(140,133,110,0.22)";
    for (i = 0; i < CRATERS.length; i++) {
      ctx.beginPath();
      ctx.arc(cx + CRATERS[i].x * r, cy + CRATERS[i].y * r, CRATERS[i].r * r, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.restore();
  }
};

/* ================================================================
   SKY — palette engine: interpolates the whole UI theme from the
   sun's altitude (day -> golden hour -> twilight -> night)

   The day accent is floored at the noon value: the accent rides as
   foreground on the ambient glass (the clock's meridiem, links), and
   the lighter #1f6ab0 fell to 2.95:1 — under the 3:1 large-text bar —
   on the brightest day glass the legibility gate samples (alt 30).
   #1a62a8 clears it at 3.3:1 and keeps the ramp monotonic; the ink-on-
   accent pair only improves (white gains a point), and the flip
   threshold below (relLum 0.19) is untouched.
   ================================================================ */
var SKY_STOPS = [
  { alt: -90, top: "#020409", bot: "#070b14", txt: "#c9cdd9", dim: "#9aa1b5", acc: "#7fb0ff", card: "#0d111b", cardA: 0.63, line: "#ffffff", lineA: 0.08 },
  { alt: -18, top: "#04070f", bot: "#0c1120", txt: "#cfd3df", dim: "#a3aabc", acc: "#86b4ff", card: "#0f131e", cardA: 0.63, line: "#ffffff", lineA: 0.09 },
  { alt: -10, top: "#0a1124", bot: "#1e2745", txt: "#d6dae6", dim: "#adb5c8", acc: "#8fbcff", card: "#131827", cardA: 0.60, line: "#ffffff", lineA: 0.10 },
  { alt:  -4, top: "#182142", bot: "#4a3355", txt: "#e5dcdc", dim: "#b7aab5", acc: "#ff9d70", card: "#1c1a2b", cardA: 0.58, line: "#ffffff", lineA: 0.11 },
  { alt:   0, top: "#283459", bot: "#a25a48", txt: "#f6eadc", dim: "#d0b9a5", acc: "#ffb377", card: "#262232", cardA: 0.56, line: "#ffffff", lineA: 0.13 },
  { alt:   6, top: "#46608f", bot: "#d98e52", txt: "#fdf2e2", dim: "#dcc5ac", acc: "#ffcb85", card: "#322f3e", cardA: 0.54, line: "#ffffff", lineA: 0.15 },
  { alt:  14, top: "#5f87bb", bot: "#b8c9d9", txt: "#243040", dim: "#3a4a5c", acc: "#2c6cb0", card: "#ffffff", cardA: 0.58, line: "#14283c", lineA: 0.12 },
  { alt:  30, top: "#6fa5dc", bot: "#d4e9f5", txt: "#182430", dim: "#314154", acc: "#1a62a8", card: "#ffffff", cardA: 0.63, line: "#14283c", lineA: 0.12 },
  { alt:  90, top: "#79b0e4", bot: "#dceef8", txt: "#141f2b", dim: "#2c3c4f", acc: "#1a62a8", card: "#ffffff", cardA: 0.66, line: "#14283c", lineA: 0.12 }
];
/* the two ink-flip thresholds, both computed against the composited
   surfaces this engine produces: the band inks flip at d 0.66 — where
   their day sets beat the night sets on every hue over the chip glass —
   and the alert strips flip later, at 0.86: they ride bare sky and the
   denser modal glass, which brighten after the chips do. */
var SKY_BAND_FLIP_D = 0.66;
var SKY_ALERT_FLIP_D = 0.86;

var Sky = {
  debugAlt: null,   // set via ?sunalt= for palette preview
  /* the band-ink state bandInk() reads (see below): false until the first
     Sky.apply proves the sky is bright enough for the day inks */
  inkDay: false,
  _inkDay: false,   /* last value applied — the flip hook compares against it */
  /* wired at boot: re-renders the persistent surfaces whose markup bakes
     band inks in, the moment the palette flips under them */
  onInkFlip: null,

  /* rough sun altitude when no location is set (time-of-day approximation) */
  fallbackAlt: function (date) {
    var h = date.getHours() + date.getMinutes() / 60;
    return 75 * Math.sin(Math.PI * (h - 6) / 12.5);
  },

  currentAlt: function (date) {
    if (this.debugAlt !== null) return this.debugAlt;
    var s = Store.settings;
    if (s.lat !== null && s.lon !== null) {
      var alt = Astro.position(date, s.lat, s.lon).altitude;
      /* sanity: the theme should agree with the viewer's own clock.
         If the saved location lives in a different timezone than the
         device (stale or mis-set location), a "day" sun there would
         paint the UI light while the device says midnight — trust the
         device's local solar time in that case. */
      var wd = WeatherView.data || (Store.getCachedL("weather") || {}).d;
      if (wd && wd.utc_offset_seconds !== undefined) {
        var locOff = wd.utc_offset_seconds / 3600;
        var devOff = -date.getTimezoneOffset() / 60;
        if (Math.abs(locOff - devOff) > 2) alt = this.fallbackAlt(date);
      }
      return alt;
    }
    return this.fallbackAlt(date);
  },

  palette: function (alt) {
    var stops = SKY_STOPS;
    alt = clamp(alt, stops[0].alt, stops[stops.length - 1].alt);
    var i = 0;
    while (i < stops.length - 2 && alt > stops[i + 1].alt) i++;
    var a = stops[i], b = stops[i + 1];
    var t = (alt - a.alt) / (b.alt - a.alt);
    return {
      top: lerpHex(a.top, b.top, t), bot: lerpHex(a.bot, b.bot, t),
      txt: lerpHex(a.txt, b.txt, t), dim: lerpHex(a.dim, b.dim, t),
      acc: lerpHex(a.acc, b.acc, t), card: lerpHex(a.card, b.card, t),
      cardA: lerp(a.cardA, b.cardA, t),
      line: lerpHex(a.line, b.line, t), lineA: lerp(a.lineA, b.lineA, t)
    };
  },

  apply: function (alt) {
    /* Every value written here is a function of (alt, glass tint) alone, so a
       minute that lands on the same palette costs the page nothing: no CSS
       variables, no style invalidation, no repaint. */
    var tint = Store.settings.glassTint === "tinted" ? 1 : 0;
    var key = alt.toFixed(3) + "|" + tint;
    if (key === this._key) return;
    this._key = key;

    var p = this.palette(alt);
    var rs = document.documentElement.style;
    rs.setProperty("--sky-top", p.top);
    rs.setProperty("--sky-bot", p.bot);
    rs.setProperty("--scrim-rgb", hexToRgb(p.top).join(","));
    rs.setProperty("--fg", p.txt);
    rs.setProperty("--fg-dim", p.dim);
    rs.setProperty("--accent", p.acc);
    rs.setProperty("--accent-rgb", hexToRgb(p.acc).join(","));
    rs.setProperty("--card", "rgba(" + hexToRgb(p.card).join(",") + "," + p.cardA.toFixed(2) + ")");
    rs.setProperty("--card-line", "rgba(" + hexToRgb(p.line).join(",") + "," + p.lineA.toFixed(2) + ")");
    /* the mood's wash rides the sky too: pale day glass swallows a faint
       tint, so the card's strength steps up once the sun is properly up */
    rs.setProperty("--wx-mood-day", alt > 6 ? "0.12" : "0");
    var starOp = clamp((-alt - 3) / 11, 0, 1);
    rs.setProperty("--star-op", starOp.toFixed(2));
    /* a fully transparent full-screen canvas still costs a composited
       layer — drop it entirely while the sky is bright, and let the
       starfield catch up the moment it becomes visible again.
       Lite keeps the starfield: the canvas is static — drawn once when
       the dark arrives, then faded by a CSS transition, zero per-frame
       work — and the stars over the night clock are the look Lite must
       not cost. Rain animates every frame; that one does park. */
    var dark = starOp > 0.01;
    document.documentElement.classList.toggle("stars-off", !dark);
    if (dark && Stars.pending) Stars.draw();

    /* liquid-glass variables: adaptive fill / rim / shadow (dark glass <-> light glass) */
    var d = clamp((alt + 12) / 24, 0, 1);   // 0 = night glass, 1 = day glass
    var acc = hexToRgb(p.acc);
    function mix(a, b, t) { return Math.round(a + (b - a) * t); }
    function rgba(r, g, b, a) { return "rgba(" + r + "," + g + "," + b + "," + a + ")"; }
    /* html.nobf (boot's capability probe — an engine with no backdrop-
       filter and no reduced-transparency media): with no frost left to
       soften what shows through, the glass thickens itself. The fill
       alphas are inline styles on <html>, so the stylesheet cannot do
       this part — it has to happen here, where the alphas are born. */
    var nobf = document.documentElement.classList.contains("nobf");
    var fr = mix(14, 255, d), fg = mix(18, 255, d), fb = mix(28, 255, d);
    var fa = lerp(0.42, 0.30, d) + tint * 0.22;
    if (nobf) fa = Math.max(0.60, fa + 0.26);
    if (tint) { fr = mix(fr, acc[0], 0.14); fg = mix(fg, acc[1], 0.14); fb = mix(fb, acc[2], 0.14); }
    /* rain streak ink: light on dark skies, dark ink on bright ones */
    var inkN = [168, 196, 255], inkD = [58, 82, 124];
    var ink = [mix(inkN[0], inkD[0], d), mix(inkN[1], inkD[1], d), mix(inkN[2], inkD[2], d)]
      .map(Math.round).join(",");
    rs.setProperty("--rain-ink", ink);
    Rain.setInk(ink);
    rs.setProperty("--glass-fill", rgba(fr, fg, fb, fa.toFixed(2)));
    rs.setProperty("--ctl-fill", rgba(fr, fg, fb, Math.min(0.74, fa + 0.18).toFixed(2)));
    /* the modal fill: the .lg surfaces (sheets, settings, toast, hub menu)
       open over the dimmed backdrop — and on the showcase over the dark
       band under the story card — so their fill runs denser than the
       ambient glass: whatever sits behind must never read as noise under
       the sheet's own ink. Same recipe as the glass above (the palette
       plus the tint setting's accent mix, already folded into fr/fg/fb),
       turned up: a deep frost at night, a milky one by day, and in lite
       mode the same value flat — with the blur gone the fill alone has
       to carry the legibility. */
    var popA = lerp(0.82, 0.78, d);
    if (nobf) popA = Math.max(0.88, popA);
    rs.setProperty("--pop-fill", rgba(fr, fg, fb, popA.toFixed(2)));
    /* ...and its opaque plate for the modes that drop the blur: with no
       frost left to soften the backdrop, even a few percent of show-
       through reads as a window onto it at night, so lite and
       prefers-reduced-transparency lay this solid colour down instead.
       Same base and tint mix as the fill above. */
    rs.setProperty("--pop-plate", "rgb(" + fr + "," + fg + "," + fb + ")");
    rs.setProperty("--glass-hi", rgba(255, 255, 255, lerp(0.26, 0.72, d).toFixed(2)));
    rs.setProperty("--glass-lo", rgba(255, 255, 255, lerp(0.05, 0.22, d).toFixed(2)));
    rs.setProperty("--glass-inset-top", rgba(255, 255, 255, lerp(0.20, 0.55, d).toFixed(2)));
    rs.setProperty("--glass-inset-bot", rgba(0, 0, 0, lerp(0.22, 0.08, d).toFixed(2)));
    rs.setProperty("--glass-shadow", "0 10px 30px rgba(0,0,0," + lerp(0.38, 0.14, d).toFixed(2) + ")");

    /* --- the palette's ink flips (daylight-legibility) ---
       The band tables carry a night ink and a day ink per band; this is
       where the choice is made. The flip rides d — the same factor the
       glass runs on — because the surfaces the inks sit on brighten with
       it. bandInk() reads Sky.inkDay at render time; the alert strips,
       the accent pair and the photo kicker read the variables below and
       re-ink themselves live. */
    var inkDay = d >= SKY_BAND_FLIP_D;
    this.inkDay = inkDay;
    /* the alert strips ride bare sky and the denser modal glass, which
       brighten after the chip surfaces do — their day inks flip later */
    var a1 = d >= SKY_ALERT_FLIP_D ? "#735000" : "#ffb020";
    var a2 = d >= SKY_ALERT_FLIP_D ? "#963222" : "#ff6040";
    rs.setProperty("--alert-1", a1);
    rs.setProperty("--alert-1-rgb", hexToRgb(a1).join(","));
    rs.setProperty("--alert-2", a2);
    rs.setProperty("--alert-2-rgb", hexToRgb(a2).join(","));
    /* ink on accent fills: the night accent is a light blue that wants
       dark ink, the day accent a deep one that wants white — picked off
       the accent's own luminance so the pair never lands under 4.5:1 */
    rs.setProperty("--on-accent", relLum(acc) > 0.19 ? "#0b1220" : "#ffffff");
    /* the photo cards' kicker ink: the day accent (a deep blue) sinks
       into the cards' always-dark wash, so it lerps back toward the
       night accent as the glass brightens — legible at every altitude */
    rs.setProperty("--accent-photo", lerpHex(p.acc, "#8fbcff", d));

    /* fire the ink flip once, after every variable has landed: the
       persistent surfaces bake inks into their markup, so they re-render
       through the hook (wired at boot). The first apply compares against
       the false default — a page that boots into daylight re-inks the
       markup its views already drew. Sheets draw fresh on every open and
       need no hook. */
    if (inkDay !== this._inkDay && this.onInkFlip) this.onInkFlip();
    this._inkDay = inkDay;

    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", p.top);
  }
};

/* ================================================================
   BAND INKS — every band table (AQI, UV, temperature, rain) carries a
   night ink (col) and a day ink (colDay): the same hue, darkened until
   it reads on the day palette's bright glass — the night inks were
   tuned against night glass and sink into day glass (1.0–1.9:1).
   bandInk() picks between the two at render time; Sky.apply flips the
   choice and fires Sky.onInkFlip, and the surfaces that bake inks into
   their markup (the showcase card, the weather view) re-render through
   it. The sheets draw fresh on every open and need nothing here.
   ================================================================ */
function bandInk(b) { return Sky.inkDay && b.colDay ? b.colDay : b.col; }

/* the showcase's three pills share one recipe: the band's night hue as a
   13% wash at both ends of the palette — the wash says which band, the
   glyph's ink says how severe — over the base rule's shared hairline.
   The inline tint border this replaces fought the card's own mood rim on
   same-family nights (freezing, rain): one hue lane, one owner. */
function pillStyle(b) {
  return "background:rgba(" + hexToRgb(b.col).join(",") + ",0.13)";
}

/* ================================================================
   STARS — static starfield canvas, faded by --star-op
   ================================================================ */
var Stars = {
  canvas: null, pending: false,
  init: function () {
    this.canvas = $("#stars");
    this.resize();
    window.addEventListener("resize", function () { Stars.resize(); });
  },
  resize: function () {
    var c = this.canvas, w = window.innerWidth, h = window.innerHeight;
    /* the kiosk re-dispatches "resize" whenever its chrome moves; a viewport
       that did not change does not need a new canvas */
    if (c.width === w && c.height === h) return;
    c.width = w;
    c.height = h;
    this.draw();
  },
  draw: function () {
    /* faded out by --star-op: while the sky is bright a full-viewport
       repaint draws nothing anyone can see, so it waits for the dark */
    if (document.documentElement.classList.contains("stars-off")) { this.pending = true; return; }
    this.pending = false;
    var c = this.canvas, ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    var seed = 42;
    function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    var count = Math.round(c.width * c.height / 8500);
    for (var i = 0; i < count; i++) {
      var x = rnd() * c.width, y = rnd() * c.height;
      var r = 0.4 + rnd() * 1.1, a = 0.25 + rnd() * 0.65;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fillStyle = "rgba(255,255,255," + a.toFixed(2) + ")";
      ctx.fill();
    }
  }
};/* ================================================================
   TIME — formatting shared by all views
   ================================================================ */
var Time = {
  _auto: null,          /* the device locale never changes while we're running */
  is12: function () {
    var f = Store.settings.timeFmt;
    if (f === "24") return false;
    if (f === "12") return true;
    if (this._auto === null) {
      try { this._auto = Intl.DateTimeFormat().resolvedOptions().hour12 !== false; }
      catch (e) { this._auto = true; }
    }
    return this._auto;
  },
  fmt: function (d) {
    var h = d.getHours(), m = d.getMinutes();
    if (this.is12()) {
      var h12 = h % 12; if (h12 === 0) h12 = 12;
      return { main: h12 + ":" + pad(m), mer: (h < 12 ? "AM" : "PM") };
    }
    return { main: pad(h) + ":" + pad(m), mer: "" };
  },
  short: function (d) {
    var f = this.fmt(d);
    return f.main + (f.mer ? " " + f.mer : "");
  },
  dateLong: function (d) {
    return DAYS[d.getDay()] + ", " + MONTHS[d.getMonth()] + " " + d.getDate();
  }
};



/* ================================================================
   VIEW: CLOCK
   Sky-driven theme + sun/moon emblem + sunrise/sunset & moon status
   ================================================================ */
var ClockView = {
  els: {},

  init: function () {
    this.els = {
      time: $("#ck-time"), date: $("#ck-date"),
      sun: $("#ck-sun"), moon: $("#ck-moon"), moonwrap: $("#ck-moonwrap"),
      astro: $("#ck-astro")
    };
  },

  show: function () { this.tick(); this.updateSkyDependents(true); },

  tick: function () {
    var now = new Date();
    var f = Time.fmt(now);
    this.els.time.innerHTML =
      '<span class="t-main">' + f.main + "</span>" +
      (f.mer ? '<span class="t-mer">' + f.mer + "</span>" : "");
    this.els.date.textContent = Time.dateLong(now);
    document.title = f.main + (f.mer ? " " + f.mer : "") + " — Dashboard";
  },

  /* called once a minute (and on show): sky, emblem crossfade,
     moon illumination */
  updateSkyDependents: function (force) {
    var now = new Date();
    var alt = Sky.currentAlt(now);
    Sky.apply(alt);

    /* sun/moon emblem crossfade around the horizon */
    var sunOp = clamp((alt + 6) / 8, 0, 1);
    this.els.sun.style.opacity = sunOp.toFixed(2);
    this.els.moonwrap.style.opacity = (1 - sunOp).toFixed(2);

    /* moon with accurate phase (mirror in southern hemisphere) */
    var mp = Astro.moonPhase(now);
    if (1 - sunOp > 0.03 || force) {
      var size = Math.round(Math.min(window.innerWidth, window.innerHeight) * 0.24);
      Astro.drawMoon(this.els.moon, mp.phase, {
        size: size,
        mirror: Store.settings.lat !== null && Store.settings.lat < 0
      });
    }

    /* sunrise/sunset + day length: the same NOAA math the emblem already
       uses, so the clock carries the day's shape, not just its hour.
       Computed, not fetched — and hidden when there is no location or
       the sun stays put (polar day / night). */
    if (this.els.astro) {
      var st = Store.settings;
      var ss = (st.lat !== null && st.lon !== null) ? Astro.sunriseSunset(now, st.lat, st.lon) : null;
      if (ss && ss.sunrise) {
        var mins = Math.max(0, Math.round((ss.sunset - ss.sunrise) / 60000));
        this.els.astro.hidden = false;
        this.els.astro.innerHTML =
          svgIcon("sun") + "<span>" + Time.short(ss.sunrise) + "</span>" +
          svgIcon("sunset") + "<span>" + Time.short(ss.sunset) + "</span>" +
          '<span class="ck-daylen">' + Math.floor(mins / 60) + "h " + pad(mins % 60) + "m of daylight</span>";
      } else {
        this.els.astro.hidden = true;
      }
    }
  },

};

/* ================================================================
   VIEW: WEATHER  (Open-Meteo, no API key)
   Current conditions + hourly strip for the rest of the day
   ================================================================ */
var WMO = {
  0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast",
  45: "Fog", 48: "Rime fog",
  51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle",
  56: "Freezing drizzle", 57: "Freezing drizzle",
  61: "Light rain", 63: "Rain", 65: "Heavy rain",
  66: "Freezing rain", 67: "Freezing rain",
  71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
  80: "Rain showers", 81: "Rain showers", 82: "Violent showers",
  85: "Snow showers", 86: "Snow showers",
  95: "Thunderstorm", 96: "Storm with hail", 99: "Storm with hail"
};
/* [label, icon] for a WMO code — the pair every weather surface shows */
function wmo(code, isDay) {
  var label = WMO[code];
  if (!label) return ["Unknown", wmoIcon(null, isDay)];
  return [label, wmoIcon(code, isDay)];
}

/* The mood a condition paints the showcase's weather card with — the class
   suffix (wxm-*) whose tint the card's wash, rim and icon glow are keyed to,
   so the weather reads from across the room without the label being read.
   The hues are keyed to the icon art's palette: the sun's amber, the rain's
   blue, the snow's white — clear night gets the moon's silver instead. */
function wxMood(code, isDay) {
  switch (code) {
    case 0: case 1: return isDay ? "sun" : "moon";
    /* at night the partly glyph is moon-over-cloud, so the card takes the
       cloud's neutral grey rather than the day's warm gold */
    case 2: return isDay ? "partly" : "cloud";
    case 3: return "overcast";
    case 45: case 48: return "fog";
    case 51: case 53: case 55: return "drizzle";
    case 56: case 57: case 66: case 67: return "freeze";
    case 61: case 63: case 65:
    case 80: case 81: case 82: return "rain";
    case 71: case 73: case 75: case 77:
    case 85: case 86: return "snow";
    case 95: return "storm";
    case 96: case 99: return "hail";
    default: return "cloud";
  }
}

var WeatherView = {
  els: {}, data: null, lastFetch: 0, fetching: false, gen: 0,
  lastOk: 0, errs: 0, day: 0,   /* day: which day the hour strip shows */

  init: function () {
    this.els = { now: $("#wx-now"), hourly: $("#wx-hourly"), daily: $("#wx-daily"), meta: $("#wx-meta") };
    var self = this;
    /* the doors are chips and the hero now: a tap, an Enter or a Space
       opens the matching day sheet — the UV curve, the temperature
       curve or the rain chances (delegated — the chips re-render) */
    this.els.now.addEventListener("click", function (e) {
      var sheet = wxDoorSheet(e.target);
      if (sheet) sheet.open();
    });
    this.els.now.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (e.repeat) return;   /* a held key re-opens nothing, as on the card */
      var sheet = wxDoorSheet(e.target);
      if (sheet) { e.preventDefault(); sheet.open(); }
    });
    /* the hour strip's day pager: the arrows step through the week and
       the title between them names the day on show */
    $("#wx-hr-prev").onclick = function () { self.setDay(self.day - 1); };
    $("#wx-hr-next").onclick = function () { self.setDay(self.day + 1); };
    /* the week's cards are doors too: tapping (or Enter/Space on) one
       pages the hour strip to that day (delegated — they re-render) */
    this.els.daily.addEventListener("click", function (e) {
      var card = e.target.closest ? e.target.closest(".day-card") : null;
      if (!card) return;
      var k = parseInt(card.getAttribute("data-k"), 10);
      if (!isNaN(k)) self.setDay(k, true);
    });
    this.els.daily.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      var card = e.target.closest ? e.target.closest(".day-card") : null;
      if (!card) return;
      e.preventDefault();
      var k = parseInt(card.getAttribute("data-k"), 10);
      if (!isNaN(k)) self.setDay(k, true);
    });
    $("#wx-tz-fix").onclick = function () {
      if (!navigator.geolocation) { toast("Geolocation unavailable — set it in Settings"); return; }
      toast("Finding your location…", 8000);
      navigator.geolocation.getCurrentPosition(function (pos) {
        Store.settings.lat = Math.round(pos.coords.latitude * 10000) / 10000;
        Store.settings.lon = Math.round(pos.coords.longitude * 10000) / 10000;
        Store.settings.label = Store.settings.label || "My location";
        Store.save();
        App.updateLocLabel();
        /* a fetch in flight for the pre-fix location must not land under
           the post-fix cache keys or render as the new place's weather —
           the same bump saveSettings and afterLocationChange make. (If
           one is still in flight the fetching latch swallows the refresh
           below — same as those two callers; minuteTick re-fetches within
           the minute, since lastFetch was reset to 0.) */
        self.gen++; AirQuality.gen++;
        self.data = null; self.lastFetch = 0;
        UVSheet.closeIfOpen();   /* a new place, so the open sheets are stale */
        TempSheet.closeIfOpen();
        RainSheet.closeIfOpen();
        self.refresh(true);
        AirQuality.data = null; AirQuality.lastFetch = 0;
        AirQuality.refresh(true);
        ClockView.updateSkyDependents(true);
      }, function () { toast("Couldn't get a fix — set it in Settings"); }, { timeout: 10000, maximumAge: 300000 });
    };
    $("#wx-radar-btn").onclick = function () {
      /* the map's whole screen is the popup now — no slot to unfold,
         nothing below the fold to scroll to */
      RadarPopup.open();
      self.refresh(false);
    };
  },

  /* device-vs-location timezone sanity: a stale saved location (or a wrong
     device clock) shows up as a ~12h split — e.g. midnight on the tablet but
     "12p" in the hourly strip. Surface it instead of silently mismatching. */
  tzInfo: function () {
    var wd = this.data || (Store.getCachedL("weather") || {}).d;
    if (!wd || wd.utc_offset_seconds === undefined) return null;
    var loc = wd.utc_offset_seconds / 3600;
    var dev = -new Date().getTimezoneOffset() / 60;
    return { loc: loc, dev: dev, diff: Math.abs(loc - dev) };
  },
  fmtOff: function (h) { return (h >= 0 ? "+" : "") + h + "h"; },

  updateWarn: function () {
    var warn = $("#wx-tzwarn");
    var t = this.tzInfo();
    if (t && t.diff > 2) {
      $("#wx-tzwarn-text").innerHTML =
        "Weather & radar show <b>" + esc(Store.settings.label || "your saved location") + "</b> at UTC" +
        this.fmtOff(t.loc) + ", but this device's clock is UTC" + this.fmtOff(t.dev) +
        " — one of them is stale.";
      warn.hidden = false;
    } else {
      warn.hidden = true;
    }
  },

  show: function () {
    this.updateWarn();
    this.day = 0;               /* every opening starts on today */
    /* if the hero already shows cached data, put the strip back on today
       at once — the fetch throttle may skip the render that would */
    if (this.data) { this.renderHourly(); this.syncDayNav(); }
    if (Store.settings.lat === null) {
      /* the prose used to be the whole invitation, and Settings' doors
         (the gear, the location chip) hide with the chrome — a first-run
         owner whose browser denied geolocation had nowhere to click.
         The card carries its own door now (U17c). */
      this.els.now.innerHTML = '<div class="error-card"><div class="err-title">No location set</div>' +
        '<div class="err-detail">Set your location in Settings to see the weather.</div>' +
        '<button class="btn retry-btn">Open Settings</button></div>';
      var ob = this.els.now.querySelector(".retry-btn");
      if (ob) ob.onclick = function () { App.openSettings(); };
      this.els.hourly.innerHTML = "";
      this.els.meta.textContent = "";
      return;
    }
    var cached = Store.getCachedL("weather");
    if (!this.data && cached) {
      this.data = cached.d;
      this.render();
      /* cold boot into a dead network: the cache renders before the fetch
         is attempted, and the fetch's catch won't rewrite the meta (the
         data is already standing), so the honesty lands here — from the
         record's own stamp. Past the horizon the word changes from
         "Cached" to "Stale": the wall shows the last known weather,
         labelled with its age, never as if it were the now. */
      var age = Store.ageMs(cached);
      this.els.meta.innerHTML = svgIcon("clock", "meta-ic") + "<span>" +
        (age > Store.TTL.weather ? "Stale" : "Cached") + " · " + timeAgo(cached.t / 1000) + "</span>";
      this.els.meta.title = "Last fetched " + timeAgo(cached.t / 1000) + " · showing cached data";
    }
    this.refresh(false);
  },

  url: function () {
    var s = Store.settings;
    var temp = s.units === "imperial" ? "fahrenheit" : "celsius";
    var wind = s.units === "imperial" ? "mph" : "kmh";
    return "https://api.open-meteo.com/v1/forecast?latitude=" + s.lat + "&longitude=" + s.lon +
      "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m" +
      "&hourly=temperature_2m,weather_code,precipitation_probability,wind_speed_10m,wind_gusts_10m,is_day,uv_index" +
      "&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,uv_index_max,sunrise,sunset" +
      "&forecast_days=7&timezone=auto" +
      "&temperature_unit=" + temp + "&wind_speed_unit=" + wind;
  },

  refresh: function (force) {
    if (this.fetching) return;
    if (!force && Date.now() - this.lastFetch < 15 * 60000) return;
    if (Store.settings.lat === null) return;
    var self = this;
    var gen = this.gen;               /* a location change mid-flight invalidates this fetch */
    this.fetching = true;
    this.lastFetch = Date.now();      /* the attempt, so a dead feed isn't retried per card */
    fetchT(this.url())
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (data) {
        /* the old place's response must never land under the new place's
           cache key or render as its weather — the place moved mid-flight */
        if (gen !== self.gen) return;
        self.data = data;
        self.lastOk = Math.floor(Date.now() / 1000);
        self.errs = 0;
        Store.cacheL("weather", data);
        self.render();
        Rain.sync(data);
        /* the meta line is a clock glyph and the time; the sentence lives
           in the tooltip, and the Open-Meteo credit is in the fineprint */
        var updated = Time.short(new Date());
        self.els.meta.innerHTML = svgIcon("clock", "meta-ic") + "<span>" + updated + "</span>";
        self.els.meta.title = "Updated " + updated + " · Open-Meteo";
        self.updateWarn();
        if (self.onData) self.onData();
      })
      .catch(function (e) {
        self.errs++;
        if (gen !== self.gen) return; /* stale: the place moved under this fetch */
        if (!self.data) {
          var c = Store.getCachedL("weather");
          if (c) {
            self.data = c.d;
            self.render();
            Rain.sync(self.data);
            /* the age rides along: "showing cached data" said what, not
               when — a day-old read has to look like one */
            var cAge = Store.ageMs(c);
            self.els.meta.textContent = (cAge > Store.TTL.weather ? "Stale" : "Offline") +
              " — showing cached data (" + timeAgo(c.t / 1000) + ")";
            self.updateWarn();
            if (self.onData) self.onData();
          } else {
            self.els.now.innerHTML = '<div class="error-card"><div class="err-title">Weather unavailable</div>' +
              '<div class="err-detail">' + esc(e.message || "network error") + "</div>" +
              '<button class="btn retry-btn">Try again</button></div>';
            var rb = self.els.now.querySelector(".retry-btn");
            if (rb) rb.onclick = function () { WeatherView.refresh(true); };
          }
        }
      })
      .then(function () { self.fetching = false; });
  },

  /* renders into the weather tab: hero + stat chips + hourly + 7-day row */
  /* one day's hour strip markup: the hours of daily row k — today starts
     at the current hour ("Now" plus the rest of the day), later days run
     the full 24 — with a temperature curve threaded under the columns
     (one visual instead of card + chart duplicates). The daynav row's
     arrows pick the day; the title between them names it. */
  dayHTML: function (d, k, start) {
    if (start < 0 || !d.hourly || !d.hourly.time) return "";
    var times = d.hourly.time;
    var dayStr = UV.dayDateStr(d, k);

    var entries = [];
    for (var i = 0; i < times.length; i++) {
      if (times[i].slice(0, 10) !== dayStr) continue;
      if (k === 0 && i < start) continue;        /* today: from now on */
      var hh = parseInt(times[i].slice(11, 13), 10);
      var first = entries.length === 0;
      var slotDay = d.hourly.is_day ? d.hourly.is_day[i] === 1 : true;
      entries.push({
        label: (k === 0 && first)
          ? "Now"
          : (Time.is12() ? ((hh % 12 || 12) + (hh < 12 ? "a" : "p")) : pad(hh) + ":00"),
        icon: wmo(d.hourly.weather_code[i], slotDay)[1],
        /* the condition word the icon carries visually — the card's
           text alternative (A10); wmo() already returns it */
        cond: wmo(d.hourly.weather_code[i], slotDay)[0],
        t: Math.round(d.hourly.temperature_2m[i]),
        pp: d.hourly.precipitation_probability ? d.hourly.precipitation_probability[i] : 0,
        now: k === 0 && first
      });
    }

    var html = '<div class="scroll-x hr-strip"><div class="hr-row">';
    var e;
    for (e = 0; e < entries.length; e++) {
      html +=
        '<div class="hr-card' + (entries[e].now ? " now" : "") + '">' +
          '<div class="hr-time">' + entries[e].label + "</div>" +
          /* role="img" + the condition word: the glyph is aria-hidden, so
             without this the icon is the only condition carrier and AT
             hears "3p, 72°, 30%" with no weather at all (A10) */
          '<div class="hr-icon" role="img" aria-label="' + esc(entries[e].cond) + '">' + entries[e].icon + "</div>" +
          '<div class="hr-temp">' + entries[e].t + "°</div>" +
          '<div class="hr-precip">' + (entries[e].pp > 0 ? svgIcon("drop", "drop-ic") + entries[e].pp + "%" : "&nbsp;") + "</div>" +
        "</div>";
    }
    html += "</div>";
    if (entries.length > 1) {
      var PITCH = 106;                      /* 96px card + 10px gap */
      var tmin = entries[0].t, tmax = entries[0].t;
      for (e = 1; e < entries.length; e++) {
        if (entries[e].t < tmin) tmin = entries[e].t;
        if (entries[e].t > tmax) tmax = entries[e].t;
      }
      var span = (tmax - tmin) || 1;
      var cw = (entries.length - 1) * PITCH + 96;
      var dPath = "", dots = "";
      for (e = 0; e < entries.length; e++) {
        var x = e * PITCH + 48;
        var y = 8 + (tmax - entries[e].t) / span * 40;
        dPath += (e ? " L" : "M") + x + "," + y.toFixed(1);
        dots += '<circle cx="' + x + '" cy="' + y.toFixed(1) + '" r="' + (e === 0 ? 4 : 2.6) + '"></circle>';
      }
      html += '<svg class="hr-curve" width="' + cw + '" height="56" viewBox="0 0 ' + cw + ' 56" aria-hidden="true">' +
        '<path d="' + dPath + '"></path>' + dots + "</svg>";
    }
    html += "</div>";
    return html;
  },

  render: function () {
    if (!this.data) return;
    var els = this.els, d = this.data;
    var s = Store.settings;
    var windUnit = s.units === "imperial" ? "mph" : "km/h";

    /* severe-weather heads-ups ride along with every render: the clock
       strip, the showcase line and the weather cards read one list */
    Alerts.list = Alerts.pick(d);
    Alerts.render();
    Alerts.maybeFetch();

    /* current conditions */
    var c = d.current;
    var w = wmo(c.weather_code, WeatherView.isDayNow());
    var hi = d.daily && d.daily.temperature_2m_max ? Math.round(d.daily.temperature_2m_max[0]) : null;
    var lo = d.daily && d.daily.temperature_2m_min ? Math.round(d.daily.temperature_2m_min[0]) : null;
    var start = this.startIndex();
    var rain = (d.hourly && d.hourly.precipitation_probability && start >= 0)
      ? d.hourly.precipitation_probability[start] : 0;

    /* week-wide min/max so each day's high/low band can be placed in context */
    var dmaxA = (d.daily && d.daily.temperature_2m_max) || [];
    var dminA = (d.daily && d.daily.temperature_2m_min) || [];
    var wMin = null, wMax = null;
    for (var q = 0; q < dmaxA.length; q++) {
      if (wMax === null || dmaxA[q] > wMax) wMax = dmaxA[q];
      if (wMin === null || dminA[q] < wMin) wMin = dminA[q];
    }
    var rangeSpan = (wMax - wMin) || 1;
    /* a chip is one glyph plus one value: the icon carries the label's
       meaning, the words stay in title/aria for anyone who asks. The
       door parameter ("temp" / "rain") makes a chip a button the way
       the UV chip is: same tile, same type — only the tap answers
       differently, handing the day's curve to the matching sheet */
    function chip(icon, label, val, door) {
      var attrs = ' title="' + label + '"';
      if (door) {
        attrs = ' data-wx' + door + ' role="button" tabindex="0"' +
          ' title="' + label + (door === "rain" ? " · tap for the day's chances" : " · tap for the day's curve") + '"' +
          ' aria-label="' + label + " " + val +
            (door === "rain" ? ". Show today's rain chances" : ". Show today's temperature curve") + '"';
      } else {
        /* role="img": the chip is one glyph + one value with the words
           living in the label — a div with no role hides aria-label from
           AT entirely, and role="img" makes the whole tile speak its
           label (the same pattern rangePair/aqPill already use) */
        attrs += ' role="img" aria-label="' + label + " " + val + '"';
      }
      return '<div class="wx-stat"' + attrs + ">" +
        '<span class="s-label">' + svgIcon(icon) + "</span>" +
        '<span class="s-val">' + val + "</span></div>";
    }
    /* the UV chip: band-tinted like the air chip, and it opens the
       day's curve on a tap — the first door, the temperature and
       rain chips copied */
    function uvChip() {
      var v = UV.dayMax(d);
      if (v === null) return chip("sun", "UV", "–");
      var b = UV.band(v), r = Math.round(v);
      return '<div class="wx-stat" data-wxuv role="button" tabindex="0"' +
        ' title="UV index — ' + b.short + " · tap for the day's curve\"" +
        " aria-label=\"UV index " + r + ", " + b.short + ". Show today's UV curve\">" +
        '<span class="s-label">' + svgIcon("sun") + "</span>" +
        '<span class="s-val" style="color:' + bandInk(b) + '">' + r + "</span></div>";
    }
    function band(k) {
      var loP = (dminA[k] - wMin) / rangeSpan * 100;
      var width = Math.max((dmaxA[k] - dminA[k]) / rangeSpan * 100, 5);
      return '<div class="day-range"><span class="dr-fill" style="left:' + loP.toFixed(1) + "%;width:" + width.toFixed(1) + '%"></span></div>';
    }
    function hm(iso) {
      var m = /T(\d{2}):(\d{2})/.exec(iso || "");
      if (!m) return "";
      var h = parseInt(m[1], 10);
      if (!Time.is12()) return pad(h) + ":" + m[2];
      return (h % 12 || 12) + ":" + m[2] + " " + (h < 12 ? "AM" : "PM");
    }

    /* hero: glass slab, gradient temperature, glowing icon, stat chips.
       The hero temperature is a door too — its tap opens the day's
       curve sheet — but the number itself never moves, resizes or
       recolours: it is the read from across the room. The feels-like,
       high and low chips answer to the same sheet; the Rain chip to
       the chances one. */
    var tb = TempSheet.band(c.temperature_2m);
    var statsHTML =
      chip("thermo", "Feels like", Math.round(c.apparent_temperature) + "°", "temp") +
      chip("up", "High", hi === null ? "–" : hi + "°", "temp") +
      chip("down", "Low", lo === null ? "–" : lo + "°", "temp") +
      chip("cloudrain", "Rain", rain + "%", "rain") +
      chip("wind", "Wind", Math.round(c.wind_speed_10m) + " " + windUnit) +
      chip("drop", "Humid", Math.round(c.relative_humidity_2m) + "%") +
      AirQuality.chipHTML() +
      uvChip() +
      chip("sunset", "Sunset", hm(d.daily && d.daily.sunset ? d.daily.sunset[0] : ""));
    els.now.innerHTML =
      '<div class="wx-top">' +
        '<div class="wx-hero-main" data-wxtemp role="button" tabindex="0"' +
          ' title="Temperature — ' + tb.short + " · tap for the day's curve\"" +
          ' aria-label="Temperature ' + Math.round(c.temperature_2m) + " degrees, " + tb.short +
          ". Show today's temperature curve\">" +
          '<div class="wx-temp">' + Math.round(c.temperature_2m) + "°</div>" +
          '<div class="wx-desc">' + w[0] + "</div></div>" +
        '<div class="wx-hero-side"><div class="wx-icon">' + w[1] + "</div></div>" +
      "</div>" +
      '<div class="wx-stats">' + statsHTML + "</div>";

    if (start < 0) { els.hourly.innerHTML = ""; els.daily.innerHTML = ""; this.syncDayNav(); return; }
    this.renderHourly();

    /* next days — each card is a door as well: tapping it pages the hour
       strip above to that day, and the selected day wears the ring */
    if (d.daily && d.daily.time) {
      var dh = "";
      for (var k = 0; k < d.daily.time.length && k < 7; k++) {
        var dw = wmo(d.daily.weather_code ? d.daily.weather_code[k] : 3, true);
        var dowLbl = k === 0 ? "Today" : DAYS_SHORT[new Date(d.daily.time[k] + "T00:00:00Z").getUTCDay()];
        var dpp = (d.daily.precipitation_probability_max && d.daily.precipitation_probability_max[k] !== undefined)
          ? d.daily.precipitation_probability_max[k] : null;
        var dayLbl = UV.dayHeadLabel(d, k);
        /* the label carries the forecast, not just the door action (A10):
           condition, high/low and rain are the card's whole content, and
           wmo()'s word + the numbers below are already in hand */
        var daySay = "Show " + esc(dayLbl) + " hour by hour — " + esc(dw[0]) +
          ", high " + Math.round(d.daily.temperature_2m_max[k]) +
          ", low " + Math.round(d.daily.temperature_2m_min[k]) +
          (dpp !== null ? ", " + dpp + " percent rain" : "");
        dh +=
          '<div class="day-card' + (k === 0 ? " today" : "") + (k === this.day ? " sel" : "") + '"' +
            ' data-k="' + k + '" role="button" tabindex="0"' +
            ' title="Hour by hour — ' + esc(dayLbl) + '"' +
            ' aria-label="' + daySay + '">' +
            '<div class="day-dow">' + dowLbl + "</div>" +
            '<div class="day-ic">' + dw[1] + "</div>" +
            '<div class="day-hi">' + Math.round(d.daily.temperature_2m_max[k]) + "°</div>" +
            '<div class="day-lo">' + Math.round(d.daily.temperature_2m_min[k]) + "°</div>" +
            band(k) +
            '<div class="day-rain">' + (dpp !== null ? svgIcon("drop", "drop-ic") + dpp + "%" : "&nbsp;") + "</div>" +
          "</div>";
      }
      els.daily.innerHTML = dh;
    }
    this.syncDayNav();
  },

  /* ---- the hour strip's day pager ---- */

  /* how many days the pager can reach — the feed's daily row defines them */
  dayCount: function () {
    var d = this.data || (Store.getCachedL("weather") || {}).d;
    return Math.max(1, UV.dayCount(d));
  },

  /* page the hour strip to another day: the title between the arrows names
     it, the week's card wears the ring, the strip redraws. scroll === true
     (a tap down on a day card) also brings the strip into view. */
  setDay: function (k, scroll) {
    k = clamp(k, 0, this.dayCount() - 1);
    this.day = k;
    this.renderHourly();
    this.syncDayNav();
    if (scroll) this.els.hourly.scrollIntoView({ behavior: "smooth", block: "nearest" });
  },

  /* redraw just the strip for this.day */
  renderHourly: function () {
    var d = this.data;
    var start = this.startIndex();
    this.els.hourly.innerHTML = (d && start >= 0) ? this.dayHTML(d, this.day, start) : "";
  },

  /* the pager's furniture: the day's name and date between the arrows,
     the arrows' own reach, and the selected card in the week's row */
  syncDayNav: function () {
    var d = this.data;
    /* a cache too old to locate "now" leaves the strip empty — the pager
       stands down rather than paging into nothing */
    var alive = !!d && this.startIndex() >= 0;
    var n = alive ? this.dayCount() : 0;
    this.day = clamp(this.day, 0, Math.max(0, n - 1));
    var k = this.day;
    var lbl = $("#wx-hr-day");
    if (lbl) lbl.textContent = alive ? UV.dayHeadLabel(d, k) : "Hour by hour";
    var prev = $("#wx-hr-prev"), next = $("#wx-hr-next");
    prev.disabled = !alive || k <= 0;
    next.disabled = !alive || k >= n - 1;
    /* the arrows name the day they would bring, so the tap is informed —
       and go quiet at the ends, where they can't */
    if (alive && k > 0) {
      prev.title = "Previous day — " + UV.dayName(d, k - 1);
      prev.setAttribute("aria-label", prev.title);
    } else {
      prev.title = "";
      prev.setAttribute("aria-label", "Previous day");
    }
    if (alive && k < n - 1) {
      next.title = "Next day — " + UV.dayName(d, k + 1);
      next.setAttribute("aria-label", next.title);
    } else {
      next.title = "";
      next.setAttribute("aria-label", "Next day");
    }
    var cards = this.els.daily.children;
    for (var i = 0; i < cards.length; i++) cards[i].classList.toggle("sel", alive && i === k);
  },

  /* is it daylight at the location right now? (sun vs. moon icon) */
  isDayNow: function () {
    var d = this.data;
    if (!d) return true;
    if (d.hourly && d.hourly.is_day && d.hourly.time) {
      var idx = this.startIndex();
      if (idx >= 0 && d.hourly.is_day[idx] !== undefined) return d.hourly.is_day[idx] === 1;
    }
    return true;
  },

  /* index of the first hourly slot >= current hour (in the location's timezone).
     The series is a uniform hourly grid, so the index is arithmetic — a scan
     (168 Date.parse calls per minute) would only be needed if the API ever
     handed us an irregular grid. */
  startIndex: function () {
    var d = this.data;
    if (!d || !d.hourly || !d.hourly.time) return -1;
    var off = (d.utc_offset_seconds || 0) * 1000;
    var locNow = new Date(Date.now() + off);
    var nowHour = Date.UTC(locNow.getUTCFullYear(), locNow.getUTCMonth(),
                           locNow.getUTCDate(), locNow.getUTCHours());
    if (d === this._siD && nowHour === this._siH) return this._si;
    var times = d.hourly.time;
    var t0 = Date.parse(times[0] + "Z");
    var i = Math.round((nowHour - t0) / 3600000);
    if (i < 0) i = 0;
    if (i >= times.length) return -1;
    if (Date.parse(times[i] + "Z") !== nowHour) i = this.scanStart(times, nowHour);
    this._siD = d; this._siH = nowHour; this._si = i;
    return i;
  },
  scanStart: function (times, nowHour) {
    for (var i = 0; i < times.length; i++) if (Date.parse(times[i] + "Z") >= nowHour) return i;
    return -1;
  }
};/* ================================================================
   ALERTS — severe-weather heads-ups.
   Open-Meteo ships no official warnings feed and the national CAP
   sources are regional (NWS is US-only), so these are derived from
   the same forecast the weather view already renders, and are
   labelled as what they are. An official feed, wired in later, slots
   its items into the front of the same list and the same render.
   ================================================================ */
var Alerts = {
  list: [],

  windHi: function () { return Store.settings.units === "imperial" ? 45 : 70; },
  windLo: function () { return Store.settings.units === "imperial" ? 30 : 50; },
  hotHi: function () { return Store.settings.units === "imperial" ? 95 : 35; },
  coldLo: function () { return Store.settings.units === "imperial" ? 5 : -15; },
  windUnit: function () { return Store.settings.units === "imperial" ? "mph" : "km/h"; },

  _fetchAt: 0,

  /* official alerts win where the NWS covers the location; the derived
     heads-ups are the fallback for everywhere else */
  pick: function (d) {
    var c = Store.getCached("alerts.nws");
    /* the stamp matters on two axes: a tablet that moved must not keep
       showing the old location's official alerts, and an outage must not
       freeze the last known list forever — past the horizon the official
       list is unconfirmed and the derived alerts (recomputed from every
       fresh forecast) take over. A severe alert that went unconfirmed
       leaves a muted note in the weather view instead of a bright red
       strip: the strips only ever show what is confirmed now. */
    var s = Store.settings;
    var samePlace = c && c.d && c.d.list && c.d.lat === s.lat && c.d.lon === s.lon;
    if (samePlace && c.d.list.length && Store.ageMs(c) <= Store.TTL.alerts) {
      /* confirmed and fresh supersedes any armed note: without this
         disarm, a successful refetch after an outage would leave the
         phantom "unconfirmed" card sitting beside the now-confirmed
         alerts forever (review finding) */
      this._stale = null;
      return c.d.list;
    }
    this._stale = (samePlace && c.d.list.length && Store.ageMs(c) > Store.TTL.alerts &&
        c.d.list.some(function (a) { return a.sev === 2; }))
      ? { t: c.t } : null;
    return this.from(d);
  },

  maybeFetch: function () {
    if (Date.now() - this._fetchAt < 10 * 60000) return;
    this._fetchAt = Date.now();
    this.fetchNws();
  },

  /* NWS active alerts for the saved point. Outside US coverage the
     point query 404s and we simply keep the derived list. */
  fetchNws: function () {
    var s = Store.settings;
    if (s.lat === null) return;
    var self = this;
    fetchT("https://api.weather.gov/alerts/active?point=" + s.lat + "," + s.lon)
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (geo) {
        var feats = (geo && geo.features) || [];
        var list = [];
        for (var i = 0; i < feats.length && list.length < 6; i++) {
          var p = feats[i].properties || {};
          list.push({
            icon: self.nwsIcon(p.event),
            sev: (p.severity === "Extreme" || p.severity === "Severe") ? 2 : 1,
            title: p.event || "Weather alert",
            detail: (p.headline || p.summary || p.areaDesc || "").slice(0, 96),
            official: true
          });
        }
        Store.cache("alerts.nws", { lat: s.lat, lon: s.lon, list: list });
        self.list = list;
        /* NWS speaks again: the confirmed list supersedes any armed
           "unconfirmed alert" note (review finding — the note would
           otherwise sit beside the confirmed cards indefinitely) */
        self._stale = null;
        self.render();
      })
      .catch(function () { /* no coverage or offline: derived list stands */ });
  },

  nwsIcon: function (ev) {
    var e = (ev || "").toLowerCase();
    if (e.indexOf("tornado") >= 0 || e.indexOf("thunder") >= 0) return "bolt";
    if (e.indexOf("wind") >= 0) return "wind";
    if (e.indexOf("snow") >= 0 || e.indexOf("ice") >= 0 || e.indexOf("freeze") >= 0 ||
        e.indexOf("blizzard") >= 0 || e.indexOf("winter") >= 0) return "snow";
    if (e.indexOf("flood") >= 0 || e.indexOf("rain") >= 0 || e.indexOf("storm") >= 0) return "drop";
    return "info";
  },

  /* scan the next 24 hours of the forecast for warning-grade conditions */
  from: function (d) {
    var out = [];
    if (!d || !d.hourly || !d.hourly.time || !d.hourly.weather_code) return out;
    var h = d.hourly;
    var i0 = WeatherView.startIndex();
    if (i0 < 0) i0 = 0;
    var end = Math.min(h.time.length, i0 + 24);
    var storm = false, ice = false, snow = false, wet = false, run = 0, gust = 0;
    for (var i = i0; i < end; i++) {
      var c = h.weather_code[i];
      if (c === 95 || c === 96 || c === 99) storm = true;
      if (c === 56 || c === 57 || c === 66 || c === 67) ice = true;
      if (c === 75 || c === 86) snow = true;
      var pp = h.precipitation_probability ? h.precipitation_probability[i] : 0;
      if (pp >= 70 && (c === 63 || c === 65 || c === 81 || c === 82)) { run++; wet = true; } else run = 0;
      var g = h.wind_gusts_10m ? h.wind_gusts_10m[i] : 0;
      if (g > gust) gust = g;
    }
    if (storm) out.push({ icon: "bolt", sev: 2, title: "Thunderstorm expected", detail: "Within the next 24 hours" });
    if (ice) out.push({ icon: "snow", sev: 2, title: "Freezing rain or ice", detail: "Within the next 24 hours" });
    if (snow) out.push({ icon: "snow", sev: 1, title: "Heavy snow expected", detail: "Within the next 24 hours" });
    if (wet) out.push({ icon: "drop", sev: 1, title: "Heavy rain expected", detail: "Sustained high rain probability" });
    if (gust >= this.windHi()) out.push({ icon: "wind", sev: 2, title: "Storm-force gusts", detail: "Up to " + Math.round(gust) + " " + this.windUnit() });
    else if (gust >= this.windLo()) out.push({ icon: "wind", sev: 1, title: "Strong wind expected", detail: "Gusts up to " + Math.round(gust) + " " + this.windUnit() });
    if (d.daily && d.daily.temperature_2m_max && d.daily.temperature_2m_min) {
      if (d.daily.temperature_2m_max[0] >= this.hotHi())
        out.push({ icon: "thermo", sev: 1, title: "Extreme heat today", detail: "High " + Math.round(d.daily.temperature_2m_max[0]) + "°" });
      else if (d.daily.temperature_2m_min[0] <= this.coldLo())
        out.push({ icon: "thermo", sev: 1, title: "Extreme cold today", detail: "Low " + Math.round(d.daily.temperature_2m_min[0]) + "°" });
    }
    return out;
  },

  /* the weather-view cards */
  cards: function (list) {
    var html = "";
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      /* the severity word rides the title: the cards have room for it,
         and it keeps the tint from being the only severity signal */
      html += '<div class="alert-card sev' + a.sev + '">' + svgIcon(a.icon) +
        '<div><div class="al-title"><span class="al-sev">' +
        (a.sev === 2 ? "Severe" : "Heads-up") + "</span>" +
        esc(a.title) +
        (a.official ? ' <span class="al-src">NWS</span>' : "") + "</div>" +
        '<div class="al-detail">' + esc(a.detail) + "</div></div></div>";
    }
    return html;
  },

  /* the glance strips (clock + showcase card): the worst alert's glyph in
     its severity colour, plus the count when there is more than one. No
     words — the glyph says what kind, the number says how many, the ring
     (CSS, sev2 only) says severe without leaning on hue, and the small
     chevron says "this is a door"; the titles live in the aria-label —
     and the tooltip — and in the weather view's cards, one tap away. */
  strip: function (list) {
    if (!list.length) return "";
    return svgIcon(list[0].icon) +
      (list.length > 1 ? '<span class="al-n">' + list.length + "</span>" : "") +
      '<span class="al-chev" aria-hidden="true">' + svgIcon("chevR") + "</span>";
  },

  /* push the list onto every surface at once */
  render: function () {
    var l = this.list;
    /* severity first: the strips paint list[0]'s glyph and tint, but
       Alerts.from() pushes in a fixed kind order and the NWS path keeps
       the server's — a sev-1 snow line ahead of sev-2 gusts would paint
       the strip amber while a severe alert sat in the list. Sort desc
       (stable: equal severities keep their onset order) before anything
       picks, labels or paints. */
    l.sort(function (a, b) { return b.sev - a.sev; });
    var sev2 = !!(l.length && l[0].sev === 2);
    /* the strips show no words, so the words go here: one label naming
       the severity grade, every alert and the view the strip opens; the
       tooltip carries the same sentence for mouse users */
    var label = l.length
      ? l.length + " " + (sev2
          ? (l.length > 1 ? "severe weather alerts" : "severe weather alert")
          : (l.length > 1 ? "weather heads-ups" : "weather heads-up")) + " — " +
        l.map(function (a) { return esc(a.title); }).join("; ") +
        ". Opens the weather view."
      : "";
    var box = $("#wx-alerts");
    if (box) {
      /* an unconfirmed severe alert keeps a muted card here — present,
         honest about its age, and never on the strips (pick's _stale) */
      var stale = this._stale
        ? '<div class="alert-card stale"><div><div class="al-title">Unconfirmed alert</div>' +
          '<div class="al-detail">A severe weather alert was last seen ' + timeAgo(this._stale.t / 1000) +
          " ago and could not be confirmed since. It is not shown on the alert strips.</div></div></div>"
        : "";
      box.hidden = !l.length && !stale;
      box.innerHTML = (l.length ? this.cards(l) : "") + stale;
    }
    var ck = $("#ck-alerts");
    if (ck) {
      ck.hidden = !l.length;
      ck.className = "ck-alerts" + (sev2 ? " sev2" : "");
      ck.innerHTML = l.length ? this.strip(l) : "";
      ck.title = label;
      if (l.length) ck.setAttribute("aria-label", label);
      else ck.removeAttribute("aria-label");
    }
    var sp = $("#sp-alert");
    if (sp) {
      sp.hidden = !l.length;
      sp.className = "wxh-alert" + (sev2 ? " sev2" : "");
      sp.innerHTML = l.length ? this.strip(l) : "";
      sp.title = label;
      if (l.length) sp.setAttribute("aria-label", label);
      else sp.removeAttribute("aria-label");
    }
  }
};

/* ================================================================
   AIR QUALITY — US AQI from Open-Meteo's air-quality API (the CAMS
   global model): free, keyless, the same vendor as the forecast.
   House rules apply — throttled fetch, last-good cache — and the chip
   degrades to silence: no coverage or a dead feed simply means no
   chip, never an error card for something nobody asked for.
   ================================================================ */
/* EPA bands, muted to sit with the weather glyph palette; short = the
   showcase line, long = the chip's title/aria. col is the night ink,
   colDay the day ink (see bandInk above): every band keeps its hue and
   drops to the same legibility floor on the day palette's glass. */
var AQI_BANDS = [
  { max: 50,       short: "Good",           long: "Good",                           col: "#6cc476", colDay: "#2e6b35" },
  { max: 100,      short: "Moderate",       long: "Moderate",                       col: "#e3c04b", colDay: "#7a5c00" },
  { max: 150,      short: "Sensitive",      long: "Unhealthy for sensitive groups", col: "#eda35c", colDay: "#8a4d1f" },
  { max: 200,      short: "Unhealthy",      long: "Unhealthy",                      col: "#e77b72", colDay: "#a63a2e" },
  { max: 300,      short: "Very unhealthy", long: "Very unhealthy",                 col: "#b98ddb", colDay: "#6d4a86" },
  { max: Infinity, short: "Hazardous",      long: "Hazardous",                      col: "#bb6f85", colDay: "#8a3d52" }
];

var AirQuality = {
  data: null, lastFetch: 0, fetching: false, gen: 0,
  lastOk: 0, errs: 0,

  url: function () {
    var s = Store.settings;
    return "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=" + s.lat + "&longitude=" + s.lon +
      "&current=us_aqi,pm2_5,pm10&timezone=auto";
  },

  band: function (aqi) {
    for (var i = 0; i < AQI_BANDS.length; i++) if (aqi <= AQI_BANDS[i].max) return AQI_BANDS[i];
    return AQI_BANDS[AQI_BANDS.length - 1];
  },

  /* the number every surface reads, or null when there is nothing */
  value: function () {
    var d = this.data;
    if (!d || d.us_aqi === undefined || d.us_aqi === null) return null;
    return Math.round(d.us_aqi);
  },

  refresh: function (force) {
    if (this.fetching) return;
    if (!force && Date.now() - this.lastFetch < 30 * 60000) return;
    if (Store.settings.lat === null) return;
    var self = this;
    var gen = this.gen;               /* a location change mid-flight invalidates this fetch */
    this.fetching = true;
    this.lastFetch = Date.now();      /* the attempt, so a dead feed isn't retried per card */
    fetchT(this.url())
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) {
        if (gen !== self.gen) return; /* stale: the place moved under this fetch */
        if (!d || !d.current || d.current.us_aqi === undefined || d.current.us_aqi === null)
          throw new Error("no AQI data");
        self.data = d.current;
        self.lastOk = Math.floor(Date.now() / 1000);
        self.errs = 0;
        Store.cacheL("aq", d.current);
        if (self.onData) self.onData();
      })
      .catch(function () {
        self.errs++;
        /* last-good copy stands in for a dead feed — while it is still
           inside the horizon: a day-old AQI chip is a lie dressed as
           data, and the chip is decoration anyway (nothing errors on
           its absence), so past the TTL it simply doesn't stand in */
        if (gen !== self.gen) return; /* stale: the place moved under this fetch */
        if (!self.data) {
          var c = Store.getCachedL("aq");
          if (c && c.d && c.d.us_aqi !== undefined && c.d.us_aqi !== null &&
              Store.ageMs(c) <= Store.TTL.aq) {
            self.data = c.d;
            if (self.onData) self.onData();
          }
        }
      })
      .then(function () { self.fetching = false; });
  },

  /* the weather-view chip: the shape of every other stat chip, but the
     value carries the band colour and the words live in title/aria */
  chipHTML: function () {
    var v = this.value();
    if (v === null) return "";
    var b = this.band(v);
    return '<div class="wx-stat" role="img" title="Air quality — ' + b.long + '" aria-label="Air quality ' + v + ", " + b.long + '">' +
      '<span class="s-label">' + svgIcon("air") + "</span>" +
      '<span class="s-val" style="color:' + bandInk(b) + '">' + v + "</span></div>";
  }
};

/* ================================================================
   UV INDEX — the WHO/EU scale every UV surface tints by, plus the
   two reads the sheets and chips need: today's peak off the daily
   row, and today's hour-by-hour curve off the hourly one. The data
   rides the weather fetch itself (uv_index_max + uv_index) — this
   module only reads what the feed already delivered.
   ================================================================ */
/* the WHO/EU bands, muted to sit with the weather glyph palette the
   way AQI_BANDS does; advice is the sheet's sun-protection line,
   colDay the day ink like every other table */
var UV_BANDS = [
  { max: 2,        short: "Low",       col: "#6cc476", colDay: "#2e6b35", advice: "Low — no protection needed, safe to be outside." },
  { max: 5,        short: "Moderate",  col: "#e3c04b", colDay: "#7a5c00", advice: "Moderate — shade at midday; sunscreen if you'll be out a while." },
  { max: 7,        short: "High",      col: "#eda35c", colDay: "#8a4d1f", advice: "High — sun protection essential: shade, sunscreen, a hat." },
  { max: 10,       short: "Very high", col: "#e77b72", colDay: "#a63a2e", advice: "Very high — extra protection: out of the sun around midday." },
  { max: Infinity, short: "Extreme",   col: "#b98ddb", colDay: "#6d4a86", advice: "Extreme — stay indoors if you can; cover up completely." }
];

var UV = {
  /* the WHO bands are integer steps and every surface displays the rounded
     number, so the band is taken off the rounded value too — a 7.4 peak has
     to read "7 · High" everywhere, never "7 · Very high" */
  band: function (uv) {
    var u = Math.round(uv);
    for (var i = 0; i < UV_BANDS.length; i++) if (u <= UV_BANDS[i].max) return UV_BANDS[i];
    return UV_BANDS[UV_BANDS.length - 1];
  },

  /* today's peak, straight off the daily row — the number every UV
     surface shows; null when the feed carries no UV at all. Pass a day
     index to ask about a later day of the same forecast. */
  dayMax: function (d, k) {
    k = k || 0;
    if (!d || !d.daily || !d.daily.uv_index_max || d.daily.uv_index_max[k] === undefined
        || d.daily.uv_index_max[k] === null) return null;
    return d.daily.uv_index_max[k];
  },

  /* the location-local date (YYYY-MM-DD) of day k. The daily row is the
     source of truth for the days ahead — it is the feed's own naming of
     them. Day 0 is the exception: "today" follows the clock, not the
     cache — a cache written before midnight still names yesterday in its
     daily row while the hourly grid has already turned over, and the
     pager's Today must show the day the clock is on. The fallback walks
     calendar days from "today" at the location for a cache written
     before the daily array existed. */
  dayDateStr: function (d, k) {
    k = k || 0;
    if (!k) return UV.locTodayStr(d);
    if (d && d.daily && d.daily.time && d.daily.time[k]) return d.daily.time[k].slice(0, 10);
    var t = new Date(Date.now() + ((d && d.utc_offset_seconds) || 0) * 1000);
    t.setUTCDate(t.getUTCDate() + k);
    return t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1) + "-" + pad(t.getUTCDate());
  },

  /* the location-local date right now (YYYY-MM-DD) — the clock's answer
     to "what day is it", whatever day the cache was written on */
  locTodayStr: function (d) {
    var t = new Date(Date.now() + ((d && d.utc_offset_seconds) || 0) * 1000);
    return t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1) + "-" + pad(t.getUTCDate());
  },

  /* how many days the forecast carries — the daily row defines them,
     seven being what the feed URL asks for */
  dayCount: function (d) {
    if (!d || !d.hourly || !d.hourly.time) return 0;
    var n = (d.daily && d.daily.time) ? d.daily.time.length : 7;
    return Math.min(n, 7);
  },

  /* the names a day goes by, and the date under them: "Today" / "Tomorrow"
     / the short weekday, the full weekday for the sheet's title, and the
     "Wed, Dec 17" line both pagers date themselves with */
  dayName: function (d, k) {
    if (k === 0) return "Today";
    if (k === 1) return "Tomorrow";
    return DAYS_SHORT[new Date(UV.dayDateStr(d, k) + "T00:00:00Z").getUTCDay()];
  },
  dayNameLong: function (d, k) {
    if (k === 0) return "Today";
    if (k === 1) return "Tomorrow";
    return DAYS[new Date(UV.dayDateStr(d, k) + "T00:00:00Z").getUTCDay()];
  },
  dayDateLabel: function (d, k) {
    var dt = new Date(UV.dayDateStr(d, k) + "T00:00:00Z");
    return DAYS_SHORT[dt.getUTCDay()] + ", " + MONTHS_SHORT[dt.getUTCMonth()] + " " + dt.getUTCDate();
  },
  /* the pager headers' one-liner: "Today · Dec 17", "Fri · Dec 19" */
  dayHeadLabel: function (d, k) {
    var dt = new Date(UV.dayDateStr(d, k) + "T00:00:00Z");
    return UV.dayName(d, k) + " · " + MONTHS_SHORT[dt.getUTCMonth()] + " " + dt.getUTCDate();
  },

  /* one day's hourly curve in location-local order: [{ h, uv }] for the
     slots of daily row k's date. Null when the feed handed us no hourly
     uv_index — a cache written before the column existed — so the sheet
     can say so instead of drawing an empty chart. */
  daySeries: function (d, k) {
    if (!d || !d.hourly || !d.hourly.time || !d.hourly.uv_index) return null;
    var dayStr = UV.dayDateStr(d, k || 0);
    var out = [];
    for (var i = 0; i < d.hourly.time.length; i++) {
      if (d.hourly.time[i].slice(0, 10) !== dayStr) continue;
      var uv = d.hourly.uv_index[i];
      if (uv === undefined || uv === null) continue;
      out.push({ h: parseInt(d.hourly.time[i].slice(11, 13), 10), uv: uv });
    }
    return out.length ? out : null;
  },

  /* index of the tallest bar, or -1 on an empty series */
  peakIndex: function (series) {
    var bi = -1, bv = -1;
    for (var i = 0; i < series.length; i++) if (series[i].uv > bv) { bv = series[i].uv; bi = i; }
    return bi;
  },

  /* an hour the way the chart axis writes it: "1p" / "13" */
  fmtHour: function (h) {
    if (!Time.is12()) return pad(h);
    return (h % 12 || 12) + (h < 12 ? "a" : "p");
  }
};

/* ================================================================
   TEMPERATURE & RAIN — the two reads a day out turns on: what it
   will feel like, and whether to carry an umbrella. The sheets and
   the card's rain line band the day the way the UV surface does,
   and the data rides the same weather fetch the UV curve does
   (hourly temperature_2m + precipitation_probability, daily
   precipitation_probability_max) — no extra call. The UV module
   predates these and keeps its own reads; HourToday below is the
   shared shape the two new sheets were written against.
   ================================================================ */
/* comfort bands on the metric scale, muted to sit with the weather
   glyph palette the way UV_BANDS does. The feed hands us the display
   unit, so TempSheet.band() converts to °C before the lookup — a
   75°F day bands as the 24°C it is. Advice is the sheet's
   what-to-wear line. */
var TEMP_BANDS = [
  { max: 0,        short: "Freezing", col: "#a5d8ff", colDay: "#1f6478", advice: "Freezing — bundle up: coat, gloves and a hat, and watch for ice." },
  { max: 8,        short: "Cold",     col: "#7fb2f0", colDay: "#2a5a9c", advice: "Cold — warm layers; the coat stays on all day." },
  { max: 15,       short: "Cool",     col: "#74c7b8", colDay: "#276356", advice: "Cool — a light jacket covers most of the day." },
  { max: 23,       short: "Mild",     col: "#6cc476", colDay: "#2e6b35", advice: "Mild — comfortable out; wear layers you can shed." },
  { max: 29,       short: "Warm",     col: "#eda35c", colDay: "#8a4d1f", advice: "Warm — dress light; water and shade if you're out long." },
  { max: Infinity, short: "Hot",      col: "#e77b72", colDay: "#a63a2e", advice: "Hot — plan around the heat: early or late, shade and water." }
];
/* the chance bands: how wet the day gets, Dry → Wet. The advice is the
   sheet's umbrella line. One severity lane, like every other scale: the
   ramp climbs green → yellow → orange and terminates in the system's
   alarm vocabulary (violet — the Extreme/Wet terminal of AQI and UV).
   Blue is not a severity colour here: it belongs to the mood and icon
   lane (wxm-rain, the rain glyph), and a blue "Wet" pill read calmer
   than the orange "Likely" beneath it — inverted severity in a strip
   whose whole job is hue order. */
var RAIN_BANDS = [
  { max: 19,  short: "Dry",    col: "#6cc476", colDay: "#2e6b35", advice: "Barely a chance of rain — leave the umbrella at home." },
  { max: 39,  short: "Chance", col: "#e3c04b", colDay: "#7a5c00", advice: "Chances of a shower — carry an umbrella just in case." },
  { max: 69,  short: "Likely", col: "#eda35c", colDay: "#8a4d1f", advice: "Rain is likely — umbrella or hood, and shoes that can get wet." },
  { max: 100, short: "Wet",    col: "#b98ddb", colDay: "#6d4a86", advice: "Wet out there — waterproofs, and leave time to spare." }
];

/* today's hourly values for the location, in local order: [{ h, v }]
   for the slots of the day the location is in — the read both new
   sheets share. Null when the feed carried no such hourly column (a
   cache written before it existed) so a sheet can say so instead of
   drawing an empty chart. */
var HourToday = {
  series: function (d, key) {
    if (!d || !d.hourly || !d.hourly.time || !d.hourly[key]) return null;
    var off = (d.utc_offset_seconds || 0) * 1000;
    var locNow = new Date(Date.now() + off);
    var todayStr = locNow.getUTCFullYear() + "-" + pad(locNow.getUTCMonth() + 1) + "-" + pad(locNow.getUTCDate());
    var col = d.hourly[key];
    var out = [];
    for (var i = 0; i < d.hourly.time.length; i++) {
      if (d.hourly.time[i].slice(0, 10) !== todayStr) continue;
      if (col[i] === undefined || col[i] === null) continue;
      out.push({ h: parseInt(d.hourly.time[i].slice(11, 13), 10), v: col[i] });
    }
    return out.length ? out : null;
  },

  /* the location's local hour now — the tick the charts draw */
  nowHour: function (d) {
    return new Date(Date.now() + (d.utc_offset_seconds || 0) * 1000).getUTCHours();
  },

  /* an hour the way the chart axis writes it: "1p" / "13" */
  fmtHour: function (h) {
    if (!Time.is12()) return pad(h);
    return (h % 12 || 12) + (h < 12 ? "a" : "p");
  }
};

/* ================================================================
   CALENDAR — an opt-in ICS feed on the clock. The URL is the user's
   own and rides the allorigins CORS proxy like the RSS feeds, so the
   Settings row says so plainly. Parsing is deliberately minimal:
   VEVENT unfolding, DTSTART/SUMMARY/LOCATION, DATE values and
   Z-vs-floating times — enough for the feeds a wall calendar actually
   uses, none of the RFC's edge cabinets. Recurrence (RRULE) is not
   expanded: a repeating event shows only while its listed start is
   still upcoming. Off until a URL is set.
   ================================================================ */
var Calendar = {
  data: null, lastFetch: 0, fetching: false,
  /* the health pair every other feed carries (Settings ▸ feed health),
     plus a one-shot announce flag: the save that changes the URL probes
     the new one and toasts the outcome, because a typo'd URL used to
     save "Settings saved" and then show no events forever — silently
     indistinguishable from a genuinely quiet calendar */
  lastOk: 0, errs: 0, announce: false,

  refresh: function (force) {
    var url = Store.settings.calendarUrl;
    /* no feed configured: drop any stale events and hide the block now,
       rather than leaving the last URL's events on the clock (and the
       save-time announce must not stay armed for the next URL's fetch) */
    if (!url) { this.data = null; this.announce = false; this.render(); return; }
    if (this.fetching) return;
    if (!force && Date.now() - this.lastFetch < 30 * 60000) return;
    var self = this;
    this.fetching = true;
    this.lastFetch = Date.now();
    /* the free proxy can take its time; give it room before calling it dead */
    fetchT(NEWS_PROXY + encodeURIComponent(url), 30000)
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
      .then(function (txt) {
        /* the URL changed while this was in flight: the result belongs
           to the superseded feed — don't cache it under the dropped
           key, don't show its events under the new setting, and don't
           answer the new URL's probe toast with its verdict */
        if (url !== Store.settings.calendarUrl) return;
        self.data = self.parse(txt);
        self.lastOk = Math.floor(Date.now() / 1000);
        self.errs = 0;
        Store.cache("calendar:" + url, self.data);
        self.render();
        if (self.announce) {
          self.announce = false;
          toast("Calendar feed: " + self.data.length + " events");
        }
      })
      .catch(function () {
        if (url !== Store.settings.calendarUrl) return;   /* superseded feed */
        self.errs++;
        /* the save-time probe answers honestly too: saved anyway (the
           URL is the owner's, not ours to judge), retrying every 30
           minutes, and the health line will show the ✗n */
        if (self.announce) {
          self.announce = false;
          toast("Couldn't reach that calendar URL — saved anyway; the clock will keep retrying", 6000);
        }
        /* last-good copy of THIS feed stands in; with nothing cached the
           clock simply shows no events. The cache round-trips through
           JSON, so the Dates come back as strings — revive them here or
           upcoming()'s getTime() throws on exactly the fallback path
           this exists for (kiosk reboot into a dead feed). */
        if (!self.data) {
          var c = Store.getCached("calendar:" + url);
          if (c && c.d) {
            self.data = c.d.map(function (e) {
              e.start = new Date(e.start);
              return e;
            });
            self.render();
          }
        }
      })
      /* both settle paths clear the latch: a throw inside the catch above
         must not pin fetching=true and silence the feed for the session */
      .then(function () { self.fetching = false; }, function () { self.fetching = false; });
  },

  /* RFC 5545 unescaping in one left-to-right pass: \n or \N is a space,
     any other \<char> is the char itself. Chained replaces get the legal
     sequence \\n wrong, because the backslash half is decoded last. */
  unesc: function (s) {
    return s.replace(/\\(.)/g, function (_, c) { return (c === "n" || c === "N") ? " " : c; });
  },

  /* one DTSTART value -> Date, or null. DATE values anchor at
     midnight; Z means UTC, anything else floats on the device clock —
     the pragmatic reading for feeds without TZID. */
  when: function (v) {
    var m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v || "");
    if (!m) return null;
    var y = +m[1], mo = +m[2] - 1, d = +m[3];
    if (!m[4]) return new Date(y, mo, d);
    if (m[7]) return new Date(Date.UTC(y, mo, d, +m[4], +m[5], +(m[6] || 0)));
    return new Date(y, mo, d, +m[4], +m[5], +(m[6] || 0));
  },

  parse: function (txt) {
    /* unfold: a line starting with space or tab continues the previous */
    var lines = String(txt).replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    var flat = [], i;
    for (i = 0; i < lines.length; i++) {
      if (/^[ \t]/.test(lines[i]) && flat.length) flat[flat.length - 1] += lines[i].slice(1);
      else flat.push(lines[i]);
    }
    var events = [], cur = null;
    for (i = 0; i < flat.length; i++) {
      var line = flat[i];
      if (/^BEGIN:VEVENT/i.test(line)) { cur = {}; continue; }
      if (/^END:VEVENT/i.test(line)) { if (cur && cur.start) events.push(cur); cur = null; continue; }
      if (!cur) continue;
      var ci = line.indexOf(":");
      if (ci < 0) continue;
      var key = line.slice(0, ci).split(";")[0].toUpperCase();
      var val = line.slice(ci + 1);
      if (key === "DTSTART") { cur.start = this.when(val.trim()); cur.allDay = val.indexOf("T") < 0; }
      else if (key === "SUMMARY") cur.title = this.unesc(val);
      else if (key === "LOCATION") cur.where = this.unesc(val);
    }
    return events;
  },

  /* the next few events, soonest first; an hour of grace so an event
     starting right now still reads as upcoming */
  upcoming: function (n) {
    var now = Date.now(), out = [], i, e;
    var list = (this.data || []).slice();
    for (i = 0; i < list.length; i++) {
      e = list[i];
      if (e.start && e.start.getTime() >= now - 3600000) out.push(e);
    }
    out.sort(function (a, b) { return a.start.getTime() - b.start.getTime(); });
    return out.slice(0, n || 3);
  },

  render: function () {
    var el = $("#ck-events");
    if (!el) return;
    var up = this.upcoming(3);
    if (!Store.settings.calendarUrl || !up.length) { el.hidden = true; el.innerHTML = ""; return; }
    var now = new Date(), html = "", i;
    var day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    for (i = 0; i < up.length; i++) {
      var e = up[i], s = e.start;
      var diffDays = Math.round((new Date(s.getFullYear(), s.getMonth(), s.getDate()) - day0) / 86400000);
      var when;
      if (e.allDay) when = diffDays === 0 ? "Today" : diffDays === 1 ? "Tomorrow"
        : diffDays > 7 ? MONTHS[s.getMonth()] + " " + s.getDate() : DAYS_SHORT[s.getDay()];
      else when = (diffDays === 0 ? "" : DAYS_SHORT[s.getDay()] + " ") + Time.short(s);
      html += '<div class="ck-ev" title="' + esc(e.where || e.title || "") + '">' +
        '<span class="ck-ev-when">' + esc(when) + "</span>" +
        '<span class="ck-ev-title">' + esc(e.title || "(event)") + "</span></div>";
    }
    el.hidden = false;
    el.innerHTML = html;
  }
};

/* ================================================================
   VIEW: RADAR  (RainViewer public API — no key needed)
   Dependency-free slippy-map renderer: every frame the service
   publishes crossfades in a loop the popup opens into; drag pans,
   a still tap glides the view to the tapped point, pinch / wheel /
   buttons zoom, double-tap zooms in. The timeline and the play +
   zoom + close controls share one bottom deck so nothing floats on
   the map. The map's home is the full-screen popup below (RadarPopup)
   — the inline slot it replaced was too small to read a front by.
   ================================================================ */
var RadarView = {
  els: {}, frames: [], nowcastStart: 0, idx: 0, layers: [],
  lastOk: 0, errs: 0,
  playing: false, timer: null, refreshTimer: null, playMs: 450,
  autoArm: false, _glide: 0, _pinchStep: 0, _layoutQ: false,
  _fetching: false, userPaused: false,
  _covBad: 0,               /* consecutive suspicious coverage sweeps (U14) */
  z: 8, lat: null, lon: null,
  TILE_HOST: "https://tilecache.rainviewer.com",
  TILE_COLOR: "2",      // colour scheme — verified against live API
  TILE_OPTS: "1_1",     // smoothing options

  init: function () {
    this.els = {
      map: $("#radar-map"), title: $("#rd-title"), frame: $("#rd-frame"),
      note: $("#rd-note"), z: $("#rd-z"), play: $("#rd-play"),
      scrub: $("#rd-scrub")
    };
    /* Basemap: RainViewer tiles are the precipitation overlay only — on
       their own they read as clouds adrift in nothing. One OpenStreetMap
       layer underneath gives the map its geography. It is a single tile
       holder shared by every radar frame, at 256px. */
    var base = document.createElement("div");
    base.className = "radar-base";
    this.els.map.appendChild(base);
    this.base = { el: base, _tiles: {} };
    this.z = clamp(Store.settings.radarZoom || 6, 3, 7);
    this.els.z.textContent = this.z;
    var self = this;
    $("#rd-in").onclick = function () { self.setZoom(self.z + 1); };
    $("#rd-out").onclick = function () { self.setZoom(self.z - 1); };
    this.els.play.onclick = function () {
      /* a pause the visitor asked for is remembered across view switches
         and the ten-minute refresh; an explicit play — or closing the
         slot, which is a fresh intent — clears it */
      if (self.playing) { self.userPaused = true; self.stopPlay(); }
      else { self.userPaused = false; self.startPlay(); }
    };
    this.bindGestures();
    this.bindScrub();
    /* onScreen() gates layout() while the tab is hidden, so a ten-minute
       refresh that lands while hidden mints layers nobody positioned —
       re-layout the moment the document is visible again. The gate makes
       it a no-op when the map is closed or its view is not active. */
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) self.layout();
    });
  },

  show: function () {
    if (Store.settings.lat === null) {
      /* clear the frame layers but keep the basemap holder attached:
         innerHTML="" would detach it for the rest of the session, and a
         location set later would then render tiles over nothing */
      var oldLayers = this.els.map.querySelectorAll(".radar-layer");
      for (var i = 0; i < oldLayers.length; i++) oldLayers[i].remove();
      this.els.frame.textContent = "";
      this.els.scrub.hidden = true;
      this.els.note.textContent = "Set your location in Settings to see radar.";
      return;
    }
    this.lat = Store.settings.lat;
    this.lon = Store.settings.lon;
    this.els.title.textContent = "Radar" + (Store.settings.label ? " · " + Store.settings.label : "");
    this.els.note.textContent = this.frames.length ? "" : "Loading radar…";
    this.autoArm = true;
    if (!this.frames.length) this.fetchFrames();
    else {
      this.autoArm = false;   /* nothing left to fetch: play now, and do
                                 not re-arm the autoplay behind a paused map */
      this.layout();
      this.setFrame(this.idx);
      /* …unless the visitor paused this map: coming back from another
         view hands it back in the state it was left in */
      if (this.frames.length > 1 && !this.playing && !this.userPaused) this.startPlay();
    }
    var self = this;
    requestAnimationFrame(function () { self.layout(); });
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(function () {
      /* refetch into place without emptying frames first: the loop keeps
         sweeping the current list until the new one lands (and keeps
         sweeping it if the refetch fails), so the map never blanks or
         divides by a zero-length frame list mid-refresh */
      RadarView.fetchFrames();
    }, 10 * 60000);
  },

  hide: function () {
    this.stopPlay();
    this.cancelGlide();
    this.autoArm = false;
    clearTimeout(this.refreshTimer);
  },

  /* the map is on screen only while the popup is up and the document is
     not hidden. The popup is display:none when shut and a view change
     takes it down (App.show), so "open" is the only state worth asking
     about — the old slot/view walk went with the inline panel */
  onScreen: function () {
    var pop = $("#rd-popup");
    return !document.hidden && !!pop && pop.classList.contains("show");
  },

  fetchFrames: function () {
    /* one fetch at a time: a settings save can reach show() twice in the
       same tick, and two parallel metadata fetches race to buildLayers */
    if (this._fetching) return;
    this._fetching = true;
    var self = this;
    /* fetchT already hands a synchronous throw back as a rejection, so
       the latch's sync-throw concern is covered and the 15s deadline
       applies here too */
    fetchT("https://api.rainviewer.com/public/weather-maps.json")
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (m) {
        var past = (m.radar && m.radar.past) || [];
        var nowc = (m.radar && m.radar.nowcast) || [];
        /* Every frame RainViewer publishes, past and nowcast alike: the
           past runs to about two hours now, and a loop that kept a couple
           of them read as two stills blinking at each other. Memory is
           bounded regardless — pruneTiles keeps three layers of tiles
           live at any moment, and the frames array is only {time, path}.
           Lite walks the same loop, just slower. */
        self.frames = past.concat(nowc);
        /* the past/nowcast boundary is where the past frames end —
           the scrubber tints against it, the frame label reads from it */
        self.nowcastStart = past.length;
        self.playMs = Store.settings.lite
          ? clamp(Math.round(14000 / Math.max(1, self.frames.length)), 380, 900)
          : clamp(Math.round(9000 / Math.max(1, self.frames.length)), 240, 600);
        if (!self.frames.length) {
          self.els.note.textContent = "No radar frames available right now.";
          return;
        }
        self.idx = self.frames.length - 1;
        self.lastOk = Math.floor(Date.now() / 1000);
        self.errs = 0;
        self.buildLayers();
        self.buildScrub();
        self.layout();
        self.setFrame(self.idx);
        self.els.note.textContent = "";
        /* the loop is the point of the panel, so opening it runs the
           loop — but a ten-minute refresh while the map is open must not
           yank a map the visitor paused back into playback, hence the
           arm-and-consume flag */
        if (self.autoArm) {
          self.autoArm = false;
          /* …and a settings change that cleared frames and re-armed this
             flag must not yank a paused map back into playback either */
          if (self.frames.length > 1 && !self.playing && !self.userPaused) self.startPlay();
        }
        self.checkCoverage();
      })
      .catch(function (e) {
        self.errs++;
        /* a failed ten-minute refresh with frames still on screen is not
           "unavailable" — the loop keeps sweeping the last good list;
           only say so when there is nothing left to show */
        if (!self.frames.length) {
          /* a passive line made the visitor hunt for the retry on their
             own (closing and reopening was the only way back); the note
             now carries the weather view's own "Try again" button, wired
             to the fetch itself */
          self.els.note.innerHTML = "Radar unavailable — " + esc(e.message || "network error") +
            ' <button class="btn mini" id="rd-retry">Try again</button>';
          var rb = document.getElementById("rd-retry");
          if (rb) rb.onclick = function () { RadarView.fetchFrames(); };
        }
      })
      /* both arms release the latch: even a throw inside the catch handler
         (which would otherwise skip a plain onFulfilled) must not pin it */
      .then(function () { self._fetching = false; },
            function () { self._fetching = false; });
  },

  buildLayers: function () {
    var map = this.els.map;
    /* remove the old frame layers by class — never innerHTML="" — so the
       basemap div survives, and so layers orphaned by a settings save
       (which resets this.layers without touching the DOM) are cleaned too */
    var olds = map.querySelectorAll(".radar-layer");
    for (var i = 0; i < olds.length; i++) olds[i].remove();
    this.layers = [];
    for (var j = 0; j < this.frames.length; j++) {
      var d = document.createElement("div");
      d.className = "radar-layer";
      d.style.opacity = (j === this.frames.length - 1) ? "1" : "0";
      d._tiles = {};
      d._frame = this.frames[j];
      map.appendChild(d);
      this.layers.push(d);
    }
    this.syncFade();
    this.pruneTiles();
  },

  /* the crossfade is half the playback step: long enough for one frame
     to melt into the next, short enough that the loop never lags the
     timeline. Set inline so a lite-mode slowdown carries the fade with it. */
  syncFade: function () {
    var ms = Math.max(120, Math.round(this.playMs * 0.5));
    for (var j = 0; j < this.layers.length; j++) {
      this.layers[j].style.transition = "opacity " + ms + "ms linear";
    }
  },

  /* ---- tap to pan ----
     A still, short press is not a drag: glide the centre to the
     geographic point under the finger, eased, so a tap feels like the
     map settling under it instead of doing nothing. */
  tapPan: function (e) {
    var map = this.els.map, rect = map.getBoundingClientRect();
    if (!rect.width || !rect.height || this.lat === null) return;
    var c = this.project(this.lat, this.lon, this.z);
    var n = Math.pow(2, this.z);
    var wx = clamp(c.x * 256 - rect.width / 2 + (e.clientX - rect.left), 0, n * 256);
    var wy = clamp(c.y * 256 - rect.height / 2 + (e.clientY - rect.top), 0, n * 256);
    var p = this.unproject(wx / 256, wy / 256, this.z);
    this.glideTo(clamp(p.lat, -85, 85), p.lon);
  },

  glideTo: function (tla, tlo) {
    var self = this;
    this.cancelGlide();
    var fla = this.lat, flo = this.lon;
    var dlo = ((tlo - flo + 540) % 360) - 180;   /* shortest way round */
    var t0 = Date.now(), D = 340;
    var step = function () {
      var k = clamp((Date.now() - t0) / D, 0, 1);
      var e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      self.lat = clamp(fla + (tla - fla) * e, -85, 85);
      self.lon = ((flo + dlo * e + 180) % 360 + 360) % 360 - 180;
      self.queueLayout();
      self._glide = k < 1 ? requestAnimationFrame(step) : 0;
    };
    this._glide = requestAnimationFrame(step);
  },

  cancelGlide: function () {
    if (this._glide) { cancelAnimationFrame(this._glide); this._glide = 0; }
  },

  /* ---- web-mercator projection ---- */
  project: function (lat, lon, z) {
    var n = Math.pow(2, z);
    var x = (lon + 180) / 360 * n;
    var s = clamp(Math.sin(lat * RAD), -0.9999, 0.9999);
    var y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
    return { x: x, y: y };
  },
  unproject: function (x, y, z) {
    var n = Math.pow(2, z);
    var lon = x / n * 360 - 180;
    var q = Math.PI * (1 - 2 * y / n);
    var lat = Math.atan(0.5 * (Math.exp(q) - Math.exp(-q))) / RAD;
    return { lat: lat, lon: lon };
  },

  /* v2 tile cache wants the tile-size segment BEFORE the zoom:
     {host}{path}/{size}/{z}/{x}/{y}/{color}/{smooth}.png
     (size 256, or 512 on retina displays). Zooms above MAX_Z return a
     "Zoom Level Not Supported" placeholder, so the app clamps to it. */
  MAX_Z: 7,
  tileUrl: function (frame, z, tx, ty) {
    var n = Math.pow(2, z);
    var wx = ((tx % n) + n) % n;
    /* always 256px. 512px tiles on a retina tablet quadruple the decoded
       memory per tile, and radar is context, not a photo viewer — the
       difference between a map that pans smoothly and one that stalls
       the whole page on older hardware. */
    return this.TILE_HOST + frame.path + "/256/" + z + "/" + wx + "/" + ty + "/" + this.TILE_COLOR + "/" + this.TILE_OPTS + ".png";
  },

  /* OpenStreetMap basemap tile: free and keyless. (CARTO's anonymous
     tiles now answer with "API KEY REQUIRED" placeholders, and every
     other dark-style basemap wants a key — this project takes none.)
     Attribution lives in #rd-attr, as OSM's tile policy requires. */
  baseTileUrl: function (tx, ty) {
    var n = Math.pow(2, this.z);
    var wx = ((tx % n) + n) % n;
    return "https://tile.openstreetmap.org/" + this.z + "/" + wx + "/" + ty + ".png";
  },

  layout: function () {
    /* no pass while the map is hidden: positions are cheap, but fillTiles
       would mint tile requests nobody can see — and the ten-minute
       refresh can land at any moment, including behind another view or
       with the screen off. Re-entry always re-layouts (show()). */
    if (!this.onScreen()) return;
    var map = this.els.map;
    var w = map.clientWidth, h = map.clientHeight;
    if (!w || !h || this.lat === null) return;
    var c = this.project(this.lat, this.lon, this.z);
    var cx = c.x * 256, cy = c.y * 256;
    var n = Math.pow(2, this.z);
    var x0 = Math.floor((cx - w / 2) / 256), x1 = Math.floor((cx + w / 2) / 256) + 1;
    var y0 = Math.floor((cy - h / 2) / 256), y1 = Math.floor((cy + h / 2) / 256) + 1;

    /* basemap first: the geography is there the moment the panel opens,
       with or without radar frames on the way */
    this.fillTiles(this.base, x0, x1, y0, y1, n, cx, cy, w, h, null);
    if (!this.frames.length) return;
    for (var li = 0; li < this.layers.length; li++) {
      /* only the window pruneTiles keeps — filling every frame's tiles
         is what made the map heavy in the first place */
      var d = Math.abs(li - this.idx);
      if (Math.min(d, this.frames.length - d) > 1) continue;
      this.fillTiles(this.layers[li], x0, x1, y0, y1, n, cx, cy, w, h, this.layers[li]._frame);
    }
  },

  /* pointermove fires at touch input rate and a full layout pass rewrites
     style.left/top for every tile of three holders — so drags and playback
     coalesce to one pass per frame instead of one per event. The call
     sites that must be exact now (open, zoom, resize) keep layout(). */
  queueLayout: function () {
    if (this._layoutQ) return;
    this._layoutQ = true;
    var self = this;
    requestAnimationFrame(function () { self._layoutQ = false; self.layout(); });
  },

  /* one tile holder's worth of tiles: position what is in view, load
     what is missing, drop what scrolled away. Shared by the basemap
     (a {el,_tiles} wrapper, frame === null) and each radar layer (the
     div itself, which carries its own _tiles). */
  fillTiles: function (holder, x0, x1, y0, y1, n, cx, cy, w, h, frame) {
    var host = holder.el || holder;   /* wrapper or the layer div itself */
    var need = {};
    for (var tx = x0; tx <= x1; tx++) {
      for (var ty = y0; ty <= y1; ty++) {
        if (ty < 0 || ty >= n) continue;
        /* the zoom is part of the key: a tile coordinate means a
           different place at every zoom level. Without it, a zoom
           change reuses the old-zoom <img> at the new position and
           paints the wrong geography — guaranteed at z3–z4, where the
           whole world is 8–16 tiles wide and every coordinate overlaps. */
        need[this.z + ":" + tx + "," + ty] = [tx, ty];
      }
    }
    var k;
    for (k in holder._tiles) {
      if (!need[k]) { holder._tiles[k].remove(); delete holder._tiles[k]; }
    }
    for (var key in need) {
      var pos = need[key];
      var img = holder._tiles[key];
      if (!img) {
        img = document.createElement("img");
        img.className = "radar-tile";
        img.decoding = "async";
        img.onerror = function () { this.style.display = "none"; };
        img.src = frame ? this.tileUrl(frame, this.z, pos[0], pos[1])
                        : this.baseTileUrl(pos[0], pos[1]);
        host.appendChild(img);
        holder._tiles[key] = img;
      }
      img.style.left = (pos[0] * 256 - cx + w / 2) + "px";
      img.style.top = (pos[1] * 256 - cy + h / 2) + "px";
    }
  },

  /* keep at most the frame on screen plus one either side. The old code
     loaded and kept every frame's tiles (up to 8 layers × ~30 tiles at
     512px on retina) — hundreds of MB of decoded bitmaps parked in the
     DOM, which is what made the map lag and, on a tablet already tight
     on memory, what likely took the tab down after a day or more. */
  pruneTiles: function () {
    var n = this.frames.length;
    if (!n) return;
    for (var j = 0; j < this.layers.length; j++) {
      var d = Math.abs(j - this.idx);
      if (Math.min(d, n - d) <= 1) continue;
      var tiles = this.layers[j]._tiles;
      for (var k in tiles) { tiles[k].remove(); delete tiles[k]; }
    }
  },

  /* if nearly all tiles 404, RainViewer has no coverage here — but one
     sweep is a heuristic, not a verdict: a captive portal or a slow tile
     CDN once read as "no coverage" and stuck, because the next success
     silently overwrote the word only after it had already been believed.
     The first suspicious sweep says "checking…"; the verdict only firms
     up when the next check agrees (U14), and a clean sweep clears the
     question without touching any other note. */
  checkCoverage: function () {
    var self = this;
    setTimeout(function () {
      if (self.idx !== self.frames.length - 1) return;
      var layer = self.layers[self.idx];
      if (!layer) return;
      var imgs = layer.querySelectorAll("img");
      if (!imgs.length) return;
      var broken = 0;
      for (var i = 0; i < imgs.length; i++) if (imgs[i].style.display === "none") broken++;
      var suspicious = broken >= imgs.length * 0.8;
      if (suspicious && self._covBad === 0) {
        self._covBad = 1;
        self.els.note.textContent = "No radar signal here yet — checking…";
      } else if (suspicious) {
        self._covBad++;
        if (self._covBad >= 2)
          self.els.note.textContent = "Looks like there's no radar coverage for this area.";
      } else {
        self._covBad = 0;
        if (self.els.note.textContent === "No radar signal here yet — checking…")
          self.els.note.textContent = "";
      }
    }, 2500);
  },

  setZoom: function (nz, evt) {
    nz = clamp(Math.round(nz), 3, 7);
    if (nz === this.z) return;
    this.cancelGlide();
    var map = this.els.map;
    var rect = map.getBoundingClientRect();
    var w = rect.width, h = rect.height;
    var px = w / 2, py = h / 2;
    if (evt && typeof evt.clientX === "number") {
      px = evt.clientX - rect.left;
      py = evt.clientY - rect.top;
    }
    var c = this.project(this.lat, this.lon, this.z);
    var ratio = Math.pow(2, nz - this.z);
    var wpx = (c.x * 256 - w / 2 + px) * ratio;
    var wpy = (c.y * 256 - h / 2 + py) * ratio;
    this.z = nz;
    var n = Math.pow(2, nz);
    var p = this.unproject(
      clamp(wpx - (px - w / 2), 0, n * 256) / 256,
      clamp(wpy - (py - h / 2), 0, n * 256) / 256,
      nz
    );
    this.lat = clamp(p.lat, -85, 85);
    this.lon = ((p.lon + 180) % 360 + 360) % 360 - 180;
    Store.settings.radarZoom = this.z;
    Store.save();
    this.els.z.textContent = this.z;
    this.layout();
  },

  /* ---- map gestures ----
     Pointer bookkeeping for all of it: one pointer pans (and a still,
     short tap glides the view to the tapped point), two pinch-zoom. The
     pinch steps whole zoom levels anchored on the finger midpoint — the
     same maths the wheel and the +/− buttons already use — because the
     tile source only publishes integer zooms and a fractional zoom would
     mean scaling half-decoded tiles on the oldest tablets this runs on.
     Every listener is on the map itself: the deck, the pills and the
     timeline are siblings above it and keep their own gestures. */
  bindGestures: function () {
    var map = this.els.map, self = this;
    var ptrs = {}, pinch = null, drag = null;
    var count = function () { var k = 0, id; for (id in ptrs) k++; return k; };
    var mid = function () {
      var sx = 0, sy = 0, k = 0, id;
      for (id in ptrs) { sx += ptrs[id].x; sy += ptrs[id].y; k++; }
      return k ? { clientX: sx / k, clientY: sy / k } : null;
    };
    var spread = function () {
      var ids = [], id;
      for (id in ptrs) ids.push(id);
      if (ids.length < 2) return 0;
      var a = ptrs[ids[0]], b = ptrs[ids[1]];
      return Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
    };
    map.addEventListener("pointerdown", function (e) {
      self.cancelGlide();
      ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { map.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
      if (count() === 2) {
        drag = null;
        pinch = { d0: spread() || 1, z0: self.z };
      } else {
        drag = { x: e.clientX, y: e.clientY, lat: self.lat, lon: self.lon, moved: 0, t: Date.now() };
      }
    });
    map.addEventListener("pointermove", function (e) {
      if (!ptrs[e.pointerId]) return;
      ptrs[e.pointerId].x = e.clientX;
      ptrs[e.pointerId].y = e.clientY;
      if (pinch && count() >= 2) {
        /* one zoom step per 180ms at most: a fast pinch then reads as a
           smooth stepped zoom instead of a blur of jumps, and the tile
           CDNs are not asked for a whole map's worth of tiles per frame */
        if (Date.now() - (self._pinchStep || 0) < 180) return;
        var zt = pinch.z0 + Math.log(spread() / pinch.d0) / Math.LN2;
        var nz = clamp(Math.round(zt), 3, self.MAX_Z);
        if (nz !== self.z) {
          self._pinchStep = Date.now();
          self.setZoom(nz, mid());
        }
        return;
      }
      if (!drag) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
      var c = self.project(drag.lat, drag.lon, self.z);
      var n = Math.pow(2, self.z);
      var nx = c.x - dx / 256;
      var ny = clamp(c.y - dy / 256, 0, n);
      var p = self.unproject(nx, ny, self.z);
      self.lat = clamp(p.lat, -85, 85);
      self.lon = p.lon;
      self.queueLayout();
    });
    var lift = function (e) {
      /* a lift that leaves the map with a single, still, short pointer
         down is a tap: glide to the point under it */
      var tap = drag && count() === 1 && drag.moved < 10 && Date.now() - drag.t < 400;
      delete ptrs[e.pointerId];
      if (count() < 2) pinch = null;
      if (count() === 0) {
        if (tap) self.tapPan(e);
        drag = null;
      } else if (count() === 1) {
        /* one finger left after a pinch: re-anchor the pan where it is
           now so the map does not jump under the finger */
        var id;
        for (id in ptrs) break;
        drag = { x: ptrs[id].x, y: ptrs[id].y, lat: self.lat, lon: self.lon, moved: 99, t: 0 };
      }
    };
    map.addEventListener("pointerup", lift);
    map.addEventListener("pointercancel", function (e) {
      delete ptrs[e.pointerId];
      if (count() < 2) pinch = null;
      drag = null;
    });
    map.addEventListener("wheel", function (e) {
      e.preventDefault();
      self.setZoom(self.z + (e.deltaY < 0 ? 1 : -1), e);
    }, { passive: false });
    map.addEventListener("dblclick", function (e) { self.setZoom(self.z + 1, e); });
    /* the keyboard pan (2.1.1): with the map focused, an arrow press is
       the drag — the view steps a short way each press. (Zoom already
       has its own +/− buttons.) */
    map.addEventListener("keydown", function (e) {
      var s = 100, dx = 0, dy = 0;   /* s: pixels the view steps per press */
      if (e.key === "ArrowLeft") dx = -s;
      else if (e.key === "ArrowRight") dx = s;
      else if (e.key === "ArrowUp") dy = -s;
      else if (e.key === "ArrowDown") dy = s;
      else return;
      e.preventDefault();
      self.cancelGlide();
      var c = self.project(self.lat, self.lon, self.z);
      var n = Math.pow(2, self.z);
      var p = self.unproject(clamp(c.x + dx / 256, 0, n), clamp(c.y + dy / 256, 0, n), self.z);
      self.lat = clamp(p.lat, -85, 85);
      self.lon = ((p.lon + 180) % 360 + 360) % 360 - 180;
      self.queueLayout();
    });
    window.addEventListener("resize", function () { if (self.onScreen()) self.layout(); });
  },

  /* ---- frame timeline ----
     One segment per frame; press or drag anywhere on the track to jump.
     A grab pauses the loop so scrubbing and playback never fight. */
  bindScrub: function () {
    var track = this.els.scrub, self = this, scrubbing = false;
    var pickFrame = function (clientX) {
      var r = track.getBoundingClientRect();
      if (!r.width || !self.frames.length) return;
      var i = Math.floor(clamp((clientX - r.left) / r.width, 0, 0.9999) * self.frames.length);
      if (i !== self.idx) {
        if (self.playing) self.stopPlay();
        /* setFrame reads this.idx (prune, layout and the scrub marker all
           do) — the caller moves it first, exactly like the play loop */
        self.idx = i;
        self.setFrame(i);
      }
    };
    track.addEventListener("pointerdown", function (e) {
      scrubbing = true;
      try { track.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
      pickFrame(e.clientX);
    });
    track.addEventListener("pointermove", function (e) {
      if (scrubbing) { e.preventDefault(); pickFrame(e.clientX); }
    });
    track.addEventListener("pointerup", function () { scrubbing = false; });
    track.addEventListener("pointercancel", function () { scrubbing = false; });
    /* the keyboard path (2.1.1): the track is a slider — arrows step the
       timeline frame by frame, Page keys take bigger strides, Home/End
       reach the ends. Stepping pauses the loop, exactly like a grab. */
    track.addEventListener("keydown", function (e) {
      var n = self.frames.length, i = self.idx;
      if (!n) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") i -= 1;
      else if (e.key === "ArrowRight" || e.key === "ArrowUp") i += 1;
      else if (e.key === "PageDown") i -= 5;
      else if (e.key === "PageUp") i += 5;
      else if (e.key === "Home") i = 0;
      else if (e.key === "End") i = n - 1;
      else return;
      e.preventDefault();
      i = clamp(i, 0, n - 1);
      if (i !== self.idx) {
        if (self.playing) self.stopPlay();
        self.idx = i;
        self.setFrame(i);
      }
    });
  },

  /* one segment per frame: past and nowcast tinted apart, the frame in
     view marked. Rebuilt whenever the frame list changes. */
  buildScrub: function () {
    var track = this.els.scrub;
    if (!track) return;
    var n = this.frames.length;
    if (n < 2) { track.hidden = true; track.innerHTML = ""; return; }
    var html = "";
    for (var i = 0; i < n; i++) {
      html += '<div class="rs-seg' + (i >= this.nowcastStart ? " fc" : "") +
        (i === this.idx ? " on" : "") + '"></div>';
    }
    track.innerHTML = html;
    track.hidden = false;
    /* the slider's range: one value per frame, indices only */
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", String(n - 1));
  },

  syncScrub: function () {
    var track = this.els.scrub;
    if (!track || track.hidden) return;
    var segs = track.children;
    for (var i = 0; i < segs.length; i++) segs[i].classList.toggle("on", i === this.idx);
    /* the slider's spoken value (4.1.2): the frame's time, flagged as a
       forecast when the playhead is inside the nowcast run — the words
       the frame HUD already shows, so a drag and an arrow-step read the
       same */
    var f = this.frames[this.idx];
    track.setAttribute("aria-valuenow", String(this.idx));
    if (f) {
      var t = Time.short(new Date(f.time * 1000));
      if (this.idx >= this.nowcastStart) t += ", forecast";
      track.setAttribute("aria-valuetext", t);
    }
  },

  /* ---- frame animation ----
     The loop step comes from playMs (fetchFrames): the whole published
     frame list in roughly nine seconds, slower in lite mode, so the
     animation reads as one continuous sweep whatever the frame count. */
  startPlay: function () {
    if (this.frames.length < 2) return;
    this.playing = true;
    this.els.play.innerHTML = svgIcon("pause");
    /* the button's name and state ride the icon: a screen that swapped
       the glyph but kept saying "Animate frames" desyncs state from name */
    this.els.play.title = "Pause frames";
    this.els.play.setAttribute("aria-label", "Pause frames");
    this.els.play.setAttribute("aria-pressed", "true");
    var self = this;
    this.timer = setInterval(function () {
      /* an off-screen map burns no frames: switching views parks the
         sweep in place (the tiles hold, no new loads queue) and coming
         back resumes from the same frame — the playback state stays,
         only the work stops. The length guard keeps the modulo honest
         if a refresh ever lands an empty frame list. */
      if (!self.onScreen() || !self.frames.length) return;
      self.idx = (self.idx + 1) % self.frames.length;
      self.setFrame(self.idx);
    }, this.playMs);
  },
  stopPlay: function () {
    this.playing = false;
    if (this.els.play) {
      this.els.play.innerHTML = svgIcon("play");
      this.els.play.title = "Animate frames";
      this.els.play.setAttribute("aria-label", "Animate frames");
      this.els.play.setAttribute("aria-pressed", "false");
    }
    clearInterval(this.timer);
  },
  setFrame: function (i) {
    for (var j = 0; j < this.layers.length; j++) {
      this.layers[j].style.opacity = (j === i) ? "1" : "0";
    }
    /* the frame we just moved to may have been pruned-adjacent: one cheap
       pass loads it (and preloads the next, so playback stays smooth) */
    this.pruneTiles();
    this.queueLayout();
    this.syncScrub();
    var f = this.frames[i];
    if (!f) return;
    /* the frame stamp reads the LOCATION's clock — the same one the hour
       strip reads — not the device's: a tablet with a stale clock (the
       tz warning exists precisely because that happens) used to show
       radar frames in home time beside the location's own hours */
    var wdata = WeatherView.data || (Store.getCachedL("weather") || {}).d || null;
    var off = ((wdata && wdata.utc_offset_seconds) || 0) * 1000;
    var fd = new Date(f.time * 1000 + off);
    /* …and a stamp that isn't today carries its date: the loop's tail
       reaches into tomorrow's nowcast, and "12:30 AM" alone can't tell
       tonight from next tonight (U16). "Today" is the LOCATION's today —
       the same shifted clock the stamp reads. */
    var nowL = new Date(Date.now() + off);
    var sameDay = fd.getUTCFullYear() === nowL.getUTCFullYear() &&
      fd.getUTCMonth() === nowL.getUTCMonth() && fd.getUTCDate() === nowL.getUTCDate();
    var label = (sameDay ? "" : MONTHS_SHORT[fd.getUTCMonth()] + " " + fd.getUTCDate() + ", ") +
      Time.short(new Date(fd.getUTCFullYear(), fd.getUTCMonth(), fd.getUTCDate(),
        fd.getUTCHours(), fd.getUTCMinutes()));
    if (i >= this.nowcastStart && this.frames.length) {
      var base = this.frames[Math.max(0, this.nowcastStart - 1)];
      var diff = Math.round((f.time - base.time) / 60);
      label += "  (+" + diff + "m forecast)";
    }
    this.els.frame.textContent = label;
  }
};

/* ================================================================
   RADAR POPUP — the map's whole screen. The radar used to unfold in
   a slot under the weather view (and, smaller still, under the
   showcase card); both were too small to read a front by. One
   popup, opened from either door, owns the viewport: the sheets'
   own rails — backdrop, glass surface, Escape — scaled to the map's
   size. A view change underneath it is a fresh intent and takes the
   popup down with it (App.show); closing it is a fresh intent too,
   so a pause asked for before the close never freezes the next open.
   ================================================================ */
var RadarPopup = {
  els: null,

  init: function () {
    this.els = { back: $("#rd-backdrop"), pop: $("#rd-popup"), close: $("#rd-close") };
    if (!this.els.pop) return;
    this.els.back.onclick = function () { RadarPopup.close(); };
    this.els.close.onclick = function () { RadarPopup.close(); };
    /* Capture phase, and that is the whole trick: this listener then
       runs BEFORE the sheets' own Escape handlers (registered later in
       boot, bubbling), so while the go confirmation sits on top the
       backdrop is still up and the map yields — and the keypress that
       closes the go sheet can never ALSO close the radar underneath,
       at any press speed. */
    document.addEventListener("keydown", function (e) {
      /* the go confirmation can sit on top of the popup (the source
         link); while it's up, Escape belongs to it — not to the map
         underneath */
      if (e.key === "Escape" && RadarPopup.isOpen() &&
          !$("#go-backdrop").classList.contains("show")) RadarPopup.close();
    }, true);
  },

  isOpen: function () {
    return !!this.els && this.els.pop.classList.contains("show");
  },

  open: function () {
    if (!this.els || !this.els.pop) return;
    /* a true modal, same rails as Settings (A11): focus moves in, the
       dashboard behind goes inert, and the opener gets focus back on
       close. Close is the first stop — the way out, then the map. */
    this._return = document.activeElement;
    this.els.back.classList.add("show");
    this.els.pop.classList.add("show");
    setModalInert(true);
    var closer = this.els.close;
    requestAnimationFrame(function () {
      if (!RadarPopup.isOpen()) return;
      try { closer.focus(); } catch (err) {}
    });
    /* the popup's box is the map's new size the instant .show lands —
       show() schedules a layout of its own, and this one fills the
       tiles before the scale-in has even started */
    RadarView.show();
    RadarView.layout();
  },

  close: function () {
    /* guarded on isOpen: a close call that lands while the popup is
       already down must not release another modal's inert (Settings can
       be up when App.show drags the radar down) */
    if (!this.els || !this.els.pop || !this.els.pop.classList.contains("show")) return;
    this.els.back.classList.remove("show");
    this.els.pop.classList.remove("show");
    setModalInert(false);
    if (this._return && this._return.focus) {
      try { this._return.focus(); } catch (err) {}
    }
    this._return = null;
    RadarView.userPaused = false;   /* closing the popup is a fresh intent */
    RadarView.hide();
  }
};

/* ================================================================
   VIEW: NEWS  (Hacker News official Firebase API — no key)
   ================================================================ */
/* ================================================================
   VIEW: NEWS — multi-source tech feed
   Hacker News (Firebase), Dev.to (public JSON API), GitHub
   Trending (search API), Ars Technica + TechCrunch (RSS through
   the allorigins CORS proxy). Every source is toggleable in
   Settings; items are normalized to one shape, gated to the past
   two days, cached per source and merged round-robin so the list
   alternates between feeds.
   ================================================================ */
var NEWS_PROXY = "https://api.allorigins.win/raw?url=";

/* The feed is news, not a museum: an item makes the page only if it was
   published within the past two days. The window is measured against the
   item's own publish time (seconds); an item with no usable one — a
   missing or unparseable pubDate — can't prove freshness and goes too. */
var NEWS_FRESH_SECS = 2 * 86400;
function newsFresh(it) {
  return !!it.t && (Date.now() / 1000 - it.t) <= NEWS_FRESH_SECS;
}

function fetchHN(limit) {
  return fetchT("https://hacker-news.firebaseio.com/v0/topstories.json")
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (ids) {
      return allSettled(ids.slice(0, limit).map(function (id) {
        return fetchT("https://hacker-news.firebaseio.com/v0/item/" + id + ".json")
          .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
      }));
    })
    .then(function (res) {
      var out = [];
      res.forEach(function (r) {
        if (r.status === "fulfilled" && r.value && r.value.title) {
          var it = r.value;
          out.push({
            title: it.title,
            url: it.url || ("https://news.ycombinator.com/item?id=" + it.id),
            score: Number(it.score) || 0, author: it.by || "", t: it.time || 0,
            commentsUrl: "https://news.ycombinator.com/item?id=" + it.id
          });
        }
      });
      if (!out.length) throw new Error("no stories");
      return out;
    });
}

function fetchDevTo(limit) {
  return fetchT("https://dev.to/api/articles?top=14&per_page=" + limit)
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (arts) {
      if (!arts || !arts.length) throw new Error("no articles");
      return arts.slice(0, limit).map(function (a) {
        return {
          title: a.title, url: a.url || ("https://dev.to" + (a.path || "")),
          score: Number(a.public_reactions_count) || 0,
          author: (a.user && a.user.name) || "",
          t: a.published_timestamp ? Math.floor(Date.parse(a.published_timestamp) / 1000) : 0,
          comments: Number(a.comments_count) || 0,
          commentsUrl: a.url || null,
          img: a.cover_image || a.page_front_image || null
        };
      });
    });
}

function fetchGitHub(limit) {
  /* the search window matches the freshness gate — a week-old repo would
     only be fetched to be dropped at the door (the gate still enforces
     the exact 48h; GitHub's created: is day-granular) */
  var since = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  return fetchT("https://api.github.com/search/repositories?q=created:>" + since +
      "&sort=stars&order=desc&per_page=" + limit)
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (d) {
      if (!d.items || !d.items.length) throw new Error("no repos");
      return d.items.slice(0, limit).map(function (repo) {
        return {
          title: repo.full_name, url: repo.html_url,
          score: Number(repo.stargazers_count) || 0, author: "",
          t: repo.created_at ? Math.floor(Date.parse(repo.created_at) / 1000) : 0,
          desc: (repo.description || "").slice(0, 80),
          commentsUrl: null
        };
      });
    });
}

/* best-effort thumbnail for an RSS item: media:* first, then enclosure,
   then an <img> smuggled into the description HTML */
function rssImage(el) {
  var i, n, url;
  var mc = el.getElementsByTagName("media:content");
  for (i = 0; i < mc.length; i++) {
    url = mc[i].getAttribute("url");
    if (url && (mc[i].getAttribute("medium") || "image") === "image") return url;
  }
  var mt = el.getElementsByTagName("media:thumbnail");
  if (mt.length) {
    url = mt[0].getAttribute("url");
    if (url) return url;
  }
  var en = el.getElementsByTagName("enclosure");
  for (i = 0; i < en.length; i++) {
    url = en[i].getAttribute("url");
    if (url && (en[i].getAttribute("type") || "").indexOf("image") === 0) return url;
  }
  var de = el.getElementsByTagName("description")[0] || el.getElementsByTagName("content:encoded")[0];
  if (de && de.textContent) {
    var m = /<img[^>]+src=["']([^"']+)["']/i.exec(de.textContent);
    if (m) return m[1];
  }
  return null;
}

function fetchRSS(feedUrl, limit) {
  /* the free proxy can take its time; give it room before calling it dead */
  return fetchT(NEWS_PROXY + encodeURIComponent(feedUrl), 30000)
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
    .then(function (txt) {
      var doc = new DOMParser().parseFromString(txt, "application/xml");
      var items = doc.getElementsByTagName("item");
      var out = [];
      for (var i = 0; i < items.length && out.length < limit; i++) {
        var el = items[i];
        var ti = el.getElementsByTagName("title")[0];
        var li = el.getElementsByTagName("link")[0];
        var pu = el.getElementsByTagName("pubDate")[0];
        var title = ti && ti.textContent, link = li && li.textContent;
        if (!title || !link) continue;
        out.push({
          title: title.trim(), url: link.trim(),
          score: 0, author: "",
          t: pu && pu.textContent ? Math.floor(Date.parse(pu.textContent) / 1000) : 0,
          commentsUrl: null,
          img: rssImage(el)
        });
      }
      if (!out.length) throw new Error("no items");
      return out;
    });
}

var NEWS_SOURCES = {
  hn:    { name: "Hacker News",     fetch: fetchHN },
  devto: { name: "Dev.to",          fetch: fetchDevTo },
  gh:    { name: "GitHub Trending", fetch: fetchGitHub },
  ars:   { name: "Ars Technica",    fetch: function (n) { return fetchRSS("https://feeds.arstechnica.com/arstechnica/index", n); } },
  tc:    { name: "TechCrunch",      fetch: function (n) { return fetchRSS("https://techcrunch.com/feed/", n); } },
  bbc:   { name: "BBC World",       fetch: function (n) { return fetchRSS("https://feeds.bbci.co.uk/news/world/rss.xml", n); } },
  npr:   { name: "NPR",             fetch: function (n) { return fetchRSS("https://feeds.npr.org/1001/rss.xml", n); } },
  guardian: { name: "The Guardian", fetch: function (n) { return fetchRSS("https://www.theguardian.com/world/rss", n); } },
  aj:    { name: "Al Jazeera",      fetch: function (n) { return fetchRSS("https://www.aljazeera.com/xml/rss/all.xml", n); } },
  scidaily: { name: "Science Daily", fetch: function (n) { return fetchRSS("https://www.sciencedaily.com/rss/top/science.xml", n); } }
};
var NEWS_ORDER = ["hn", "devto", "gh", "ars", "tc", "bbc", "npr", "guardian", "aj", "scidaily"];
var NEWS_CAPS = { hn: 8, devto: 6, gh: 6, ars: 5, tc: 5, bbc: 5, npr: 5, guardian: 5, aj: 5, scidaily: 5 };

var NewsView = {
  els: {}, items: null, lastFetch: 0, fetching: false,
  srcOk: {}, srcErr: {},

  init: function () {
    this.els = { list: $("#hn-list"), refresh: $("#hn-refresh") };
    this.els.refresh.onclick = function () { NewsView.refresh(true); };
  },

  enabled: function () {
    var ns = Store.settings.newsSources || {};
    var out = [];
    for (var i = 0; i < NEWS_ORDER.length; i++) {
      if (ns[NEWS_ORDER[i]] !== false) out.push(NEWS_ORDER[i]);
    }
    return out;
  },

  /* round-robin interleave so the merged list alternates sources */
  merge: function (lists) {
    var out = [], more = true;
    while (more && out.length < 24) {
      more = false;
      for (var i = 0; i < lists.length; i++) {
        if (lists[i].length) { out.push(lists[i].shift()); more = true; }
      }
    }
    return out;
  },

  loadFromCache: function () {
    var on = this.enabled(), lists = [];
    for (var i = 0; i < NEWS_ORDER.length; i++) {
      var id = NEWS_ORDER[i];
      if (on.indexOf(id) < 0) continue;
      var c = Store.getCached("news-" + id);
      if (!c || !c.d || !c.d.length) continue;
      /* the cache predates the gate's rollout, or the tablet was offline
         past the window: stale rows never reach the page */
      var fresh = c.d.filter(newsFresh);
      if (fresh.length) lists.push(fresh);
    }
    if (lists.length) { this.items = this.merge(lists); this.render(); }
  },

  show: function () {
    if (!this.items) this.loadFromCache();
    this.refresh(false);
  },

  refresh: function (force) {
    if (this.fetching) return;
    if (!force && Date.now() - this.lastFetch < 10 * 60000) return;
    var self = this;
    var ids = this.enabled();
    if (!ids.length) { this.items = []; this.render(); return; }
    /* the attempt is what gets stamped, not the win: a feed that fails
       shouldn't be asked again every time the showcase paints a card */
    this.fetching = true;
    this.lastFetch = Date.now();
    if (!this.items) this.els.list.innerHTML = skelNewsRows();
    var jobs = ids.map(function (id) {
      return Promise.resolve()
        .then(function () { return NEWS_SOURCES[id].fetch(NEWS_CAPS[id] || 8); })
        .then(function (items) {
          items = items.filter(newsFresh);
          items.forEach(function (it) { it.src = id; });
          Store.cache("news-" + id, items);
          return items;
        });
    });
    allSettled(jobs).then(function (res) {
      var lists = [];
      res.forEach(function (r, k) {
        if (r.status === "fulfilled") {
          self.srcOk[ids[k]] = Math.floor(Date.now() / 1000);
          self.srcErr[ids[k]] = 0;
          if (r.value && r.value.length) lists.push(r.value);
        } else {
          self.srcErr[ids[k]] = (self.srcErr[ids[k]] || 0) + 1;
        }
      });
      if (!lists.length) throw new Error("no sources returned");
      self.items = self.merge(lists);
      self.render();
      if (self.onData) self.onData();
    }).catch(function (e) {
      if (!self.items) {
        self.els.list.innerHTML = '<div class="error-card"><div class="err-title">Couldn\'t load the news feeds</div>' +
          '<div class="err-detail">' + esc(e.message || "network error") + "</div>" +
          '<button class="btn retry-btn">Try again</button></div>';
        var rb = self.els.list.querySelector(".retry-btn");
        if (rb) rb.onclick = function () { NewsView.refresh(true); };
      }
    }).then(function () { self.fetching = false; });
  },

  render: function (listEl) {
    if (!this.items) return;
    listEl = listEl || this.els.list;
    /* every source switched off is a choice, not a bug: say so, and put
       the door back to Settings (U7) — a blank page is indistinguishable
       from breakage, and the chip row is an easy thing to forget */
    if (!this.items.length && !this.enabled().length) {
      listEl.innerHTML = '<div class="error-card"><div class="err-title">All news sources are off</div>' +
        '<div class="err-detail">Turn some on in Settings to bring the feed back.</div>' +
        '<button class="btn" id="hn-open-set">Open Settings</button></div>';
      var ob = listEl.querySelector("#hn-open-set");
      if (ob) ob.onclick = function () { App.openSettings(); };
      return;
    }
    var html = "";
    for (var i = 0; i < this.items.length; i++) {
      var it = this.items[i];
      var srcName = (NEWS_SOURCES[it.src] || {}).name || it.src || "";
      var icon = it.src === "gh" ? "★" : it.src === "devto" ? "♥" : "▲";
      var bits = [];
      /* the score's kicker glyph is decoration: read aloud it is "black
         up-pointing triangle 123" noise (A15) — hide the glyph, keep the
         number, and let the word carry the meaning */
      if (it.score) bits.push('<span aria-hidden="true">' + icon + "</span> " + esc(it.score));
      /* the description rides early: for a GitHub repo it is the thing
         worth reading, and at the tail of the meta line it used to be
         the first thing nobody saw */
      if (it.desc) bits.push(esc(it.desc));
      else {
        try { bits.push(esc(new URL(it.url).hostname.replace(/^www\./, ""))); } catch (e) {}
      }
      if (it.author) bits.push(esc(it.author));
      if (it.t) bits.push(timeAgo(it.t));
      var meta = "<b class=\"news-src\">" + esc(srcName) + "</b>" +
        (bits.length ? " · " + bits.join(" · ") : "");
      var commentsHref = it.commentsUrl ? safeUrl(it.commentsUrl) : null;
      if (commentsHref) {
        meta += ' · <a href="' + esc(commentsHref) + '" target="_blank" rel="noopener">' +
          (it.comments ? esc(it.comments) + " comments" : "comments") + "</a>";
      }
      var titleHref = safeUrl(it.url);
      html +=
        '<div class="news-item">' +
          '<div class="news-rank">' + (i + 1) + "</div>" +
          '<div class="news-body">' +
            (titleHref
              ? '<a class="news-title" href="' + esc(titleHref) + '" target="_blank" rel="noopener">' + esc(it.title) + "</a>"
              : '<span class="news-title">' + esc(it.title) + "</span>") +
            '<div class="news-meta">' + meta + "</div>" +
          "</div>" +
        "</div>";
    }
    listEl.innerHTML = html;
  }
};

/* ================================================================
   VIEW: FOOD  (TheMealDB random-meal API — free key "1")
   Photo cards with recipe links; the Shuffle button re-rolls; a
   search button on every card. Hardcoded suggestions if the API is
   unreachable.
   ================================================================ */
var FALLBACK_FOODS = [
  "Pizza", "Sushi", "Tacos", "Ramen", "Burger", "Paella",
  "Salad", "Pasta", "Curry", "Dumplings", "Steak", "Cake"
];

/* ================================================================
   FOOD SHEET — bottom action sheet with the recipe options.
   Tapping a meal image (grid card or split-view card) opens this
   with the same two options the visible card buttons show:
   view the recipe/article source, or search for recipes.
   ================================================================ */
var FoodSheet = {
  els: null,

  init: function () {
    this.els = {
      back: $("#fs-backdrop"), sheet: $("#fs-sheet"), name: $("#fs-name"),
      recipe: $("#fs-recipe"), search: $("#fs-search"), cancel: $("#fs-cancel")
    };
    this.els.back.onclick = function () { FoodSheet.close(); };
    this.els.cancel.onclick = function () { FoodSheet.close(); };
    /* the day sheets had Escape and focus-restore from the start; this
       sheet shipped without them (A11) — same rails as UVSheet below */
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && FoodSheet.els.sheet.classList.contains("show")) FoodSheet.close();
    });
  },

  open: function (meal) {
    if (!meal || !this.els) return;
    var search = "https://www.google.com/search?q=" + encodeURIComponent(meal.strMeal + " recipe");
    /* the sheet is deliberately outside the GoSheet intercept, so the
       scheme check is the only gate between a community-editable
       TheMealDB field and a live .href assignment */
    var recipe = safeUrl(meal.strSource) || safeUrl(meal.strYoutube) || search;
    this.els.name.textContent = meal.strMeal || "";
    this.els.recipe.href = recipe;
    this.els.search.href = search;
    this._return = document.activeElement;
    this.els.back.classList.add("show");
    this.els.sheet.classList.add("show");
    /* the keyboard lands inside the sheet, not somewhere behind it;
       the frame waits for the visibility flip to take */
    var cancel = this.els.cancel;
    requestAnimationFrame(function () {
      if (FoodSheet.els.sheet.classList.contains("show")) cancel.focus();
    });
  },

  close: function () {
    if (!this.els) return;
    this.els.back.classList.remove("show");
    this.els.sheet.classList.remove("show");
    /* hand focus back to whatever opened the sheet, if it still exists */
    var back = this._return; this._return = null;
    if (back && back !== document.body && document.contains(back)) back.focus();
  }
};

/* ================================================================
   UV SHEET — the UV index day by day, hour by hour. Opens from the
   weather view's UV chip or the showcase card's UV line: the peak
   up top, one bar per hour tinted by WHO band, a tick on the hour
   it is now, and the band's sun-protection advice underneath. The
   arrows (or the arrow keys) page the curve through the coming
   days — the forecast carries a week of them — and the title names
   the day on show. The data already rode the weather fetch
   (uv_index_max + uv_index) — this only draws it. A cache written
   before the hourly column existed gets the peak and a note
   instead of an empty chart.
   ================================================================ */
var UVSheet = {
  els: null, day: 0,

  init: function () {
    this.els = {
      back: $("#uv-backdrop"), sheet: $("#uv-sheet"), name: $("#uv-name"),
      sub: $("#uv-sub"), peak: $("#uv-peak"), chart: $("#uv-chart"),
      advice: $("#uv-advice"), prev: $("#uv-prev"), next: $("#uv-next"),
      cancel: $("#uv-cancel")
    };
    this.els.back.onclick = function () { UVSheet.close(); };
    this.els.cancel.onclick = function () { UVSheet.close(); };
    this.els.prev.onclick = function () { UVSheet.step(-1); };
    this.els.next.onclick = function () { UVSheet.step(1); };
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && UVSheet.els.sheet.classList.contains("show")) UVSheet.close();
    });
  },

  open: function () {
    if (!this.els) return;
    var d = WeatherView.data;
    var v = d ? UV.dayMax(d, 0) : null;
    if (v === null) { toast("No UV data yet — the weather feed hasn't landed"); return; }
    this.day = 0;               /* every opening starts on today */
    this.render();
    this._return = document.activeElement;
    this.els.back.classList.add("show");
    this.els.sheet.classList.add("show");
    /* the keyboard lands inside the sheet, not somewhere behind it;
       the frame waits for the visibility flip to take */
    var cancel = this.els.cancel;
    requestAnimationFrame(function () {
      if (UVSheet.els.sheet.classList.contains("show")) cancel.focus();
    });
  },

  /* how far the pager can go: the days the feed carries */
  days: function () {
    return Math.max(1, UV.dayCount(WeatherView.data));
  },

  /* the arrows: step to the neighbouring day and redraw in place */
  step: function (dir) {
    var k = clamp(this.day + dir, 0, this.days() - 1);
    if (k === this.day) return;
    this.day = k;
    this.render();
  },

  /* (re)draw everything for this.day: the day's name and date, the
     peak, the curve, the advice, and where the arrows may go */
  render: function () {
    if (!this.els) return;
    var d = WeatherView.data;
    var n = this.days(), k = this.day;

    this.els.name.textContent = "UV index — " + UV.dayNameLong(d, k);
    this.els.sub.textContent = UV.dayDateLabel(d, k) + " · " + (k + 1) + " / " + n;
    this.els.prev.disabled = k <= 0;
    this.els.next.disabled = k >= n - 1;
    /* the arrows name the day they would bring, so the tap is informed —
       and go quiet at the ends, where they can't */
    if (k > 0) {
      this.els.prev.title = "Previous day — " + UV.dayName(d, k - 1);
      this.els.prev.setAttribute("aria-label", this.els.prev.title);
    } else {
      this.els.prev.title = "";
      this.els.prev.setAttribute("aria-label", "Previous day");
    }
    if (k < n - 1) {
      this.els.next.title = "Next day — " + UV.dayName(d, k + 1);
      this.els.next.setAttribute("aria-label", this.els.next.title);
    } else {
      this.els.next.title = "";
      this.els.next.setAttribute("aria-label", "Next day");
    }

    var v = d ? UV.dayMax(d, k) : null;
    var series = d ? UV.daySeries(d, k) : null;
    if (v === null) {
      this.els.peak.innerHTML = '<span class="uv-peak-num">–</span>' +
        '<span class="uv-peak-band">No UV data</span>';
      this.els.chart.innerHTML = '<div class="uv-none">The feed carries no UV for this day.</div>';
      this.els.advice.textContent = "";
      return;
    }
    var b = UV.band(v);
    /* the peak line: the number, its band, and when it lands if the
       hourly series is around to say so */
    var when = "";
    if (series) {
      var pi = UV.peakIndex(series);
      if (pi >= 0 && series[pi].uv > 0) when = " · around " + UV.fmtHour(series[pi].h);
    }
    this.els.peak.innerHTML =
      '<span class="uv-peak-num" style="color:' + bandInk(b) + '">' + Math.round(v) + "</span>" +
      '<span class="uv-peak-band">' + b.short + when + "</span>";
    this.els.chart.innerHTML = series
      ? this.chartHTML(series, k === 0)
      : '<div class="uv-none">Hour-by-hour detail arrives with the next weather refresh.</div>';
    this.els.advice.textContent = b.advice + " · Open-Meteo";
  },

  close: function () {
    if (!this.els) return;
    this.els.back.classList.remove("show");
    this.els.sheet.classList.remove("show");
    /* hand focus back to whatever opened the sheet, if it still exists */
    var back = this._return; this._return = null;
    if (back && back !== document.body && document.contains(back)) back.focus();
  },

  /* a location or settings change closes an open sheet rather than
     leaving the old place's curve on screen until a refresh lands */
  closeIfOpen: function () {
    if (this.els && this.els.sheet.classList.contains("show")) this.close();
  },

  /* one bar per hour, band-tinted; the night zeros keep a faint stub so
     the axis reads continuous; on today's page a tick marks the hour
     it is now and the peak is called out above its bar */
  chartHTML: function (series, isToday) {
    var W = 500, TOP = 18, BASE = 132, LBL = 150, L = 16, R = 484;
    var n = series.length;
    var pitch = (R - L) / n;
    var bw = Math.min(pitch - 4, 15);
    var plotH = BASE - TOP;
    var pi = UV.peakIndex(series);
    var peak = pi >= 0 ? series[pi].uv : 0;
    var scale = Math.max(4, Math.ceil(peak) + 1);
    var off = (WeatherView.data.utc_offset_seconds || 0) * 1000;
    var nowH = new Date(Date.now() + off).getUTCHours();

    var s = '<svg class="uv-svg" viewBox="0 0 ' + W + " " + (LBL + 8) + '" aria-hidden="true">' +
      '<line class="uv-base" x1="' + L + '" y1="' + BASE + '" x2="' + R + '" y2="' + BASE + '"/>';
    for (var i = 0; i < n; i++) {
      var e = series[i];
      var h = e.uv > 0 ? Math.max(3, Math.round(e.uv / scale * plotH)) : 3;
      var x = L + i * pitch + (pitch - bw) / 2;
      var y = BASE - h;
      s += '<rect class="uv-bar' + (e.uv > 0 ? "" : " zero") + '" x="' + x.toFixed(1) + '" y="' + y +
        '" width="' + bw.toFixed(1) + '" height="' + h + '" rx="2" fill="' + bandInk(UV.band(e.uv)) + '"/>';
      if (e.h % 3 === 0) {
        s += '<text class="uv-tl" x="' + (L + i * pitch + pitch / 2).toFixed(1) + '" y="' + LBL + '">' +
          UV.fmtHour(e.h) + "</text>";
      }
      if (i === pi && peak > 0) {
        var px = clamp(L + i * pitch + pitch / 2, L + 10, R - 10);
        s += '<text class="uv-peak-lbl" x="' + px.toFixed(1) + '" y="' + (y - 5) + '">' +
          Math.round(peak) + "</text>";
      }
    }
    /* the now tick: where today currently stands on the curve — only
       today's page has a "now" */
    if (isToday) {
      for (var k = 0; k < n; k++) {
        if (series[k].h !== nowH) continue;
        var nx = (L + k * pitch + pitch / 2).toFixed(1);
        s += '<line class="uv-now" x1="' + nx + '" y1="' + (TOP - 8) + '" x2="' + nx + '" y2="' + BASE + '"/>';
        break;
      }
    }
    return s + "</svg>";
  }
};

/* ================================================================
   TEMP SHEET — today's temperature, hour by hour. Opens from the
   weather view's hero temperature (and its feels-like/high/low
   chips) or the showcase card's temperature block: the number up
   top with its comfort band, one bar per hour tinted by band, a tick
   on the hour it is now, the high called out above its bar, and the
   band's what-to-wear advice underneath. Below-freezing hours hang
   their bars under a dashed 0° line, so a frosty morning reads as
   ice at a glance. The data already rode the weather fetch (hourly
   temperature_2m) — this only draws it.
   ================================================================ */
var TempSheet = {
  els: null,

  /* the comfort band a temperature wears. The feed's temperatures are
     in the display unit, so the lookup converts to °C first — the
     bands never see the unit the tablet happens to be set to */
  band: function (t) {
    if (Store.settings.units === "imperial") t = (t - 32) * 5 / 9;
    for (var i = 0; i < TEMP_BANDS.length; i++) if (t <= TEMP_BANDS[i].max) return TEMP_BANDS[i];
    return TEMP_BANDS[TEMP_BANDS.length - 1];
  },

  init: function () {
    this.els = {
      back: $("#temp-backdrop"), sheet: $("#temp-sheet"), name: $("#temp-name"),
      peak: $("#temp-peak"), chart: $("#temp-chart"), advice: $("#temp-advice"),
      cancel: $("#temp-cancel")
    };
    this.els.back.onclick = function () { TempSheet.close(); };
    this.els.cancel.onclick = function () { TempSheet.close(); };
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && TempSheet.els.sheet.classList.contains("show")) TempSheet.close();
    });
  },

  open: function () {
    if (!this.els) return;
    var d = WeatherView.data;
    if (!d || !d.current) { toast("No weather data yet — the weather feed hasn't landed"); return; }
    var c = d.current;
    var b = this.band(c.temperature_2m);
    var series = HourToday.series(d, "temperature_2m");

    this.els.name.textContent = "Temperature — today";
    /* the number line: now, its band, and the feels-like read beside
       it — the two numbers a day out is dressed by */
    var feels = (c.apparent_temperature === undefined || c.apparent_temperature === null)
      ? "" : " · feels like " + Math.round(c.apparent_temperature) + "°";
    this.els.peak.innerHTML =
      '<span class="temp-peak-num" style="color:' + bandInk(b) + '">' + Math.round(c.temperature_2m) + "°</span>" +
      '<span class="temp-peak-band">' + b.short + feels + "</span>";
    this.els.chart.innerHTML = series
      ? this.chartHTML(series)
      : '<div class="wxchart-none">Hour-by-hour detail arrives with the next weather refresh.</div>';
    this.els.advice.textContent = b.advice + " · Open-Meteo";
    this._return = document.activeElement;
    this.els.back.classList.add("show");
    this.els.sheet.classList.add("show");
    /* the keyboard lands inside the sheet, not somewhere behind it;
       the frame waits for the visibility flip to take */
    var cancel = this.els.cancel;
    requestAnimationFrame(function () {
      if (TempSheet.els.sheet.classList.contains("show")) cancel.focus();
    });
  },

  close: function () {
    if (!this.els) return;
    this.els.back.classList.remove("show");
    this.els.sheet.classList.remove("show");
    /* hand focus back to whatever opened the sheet, if it still exists */
    var back = this._return; this._return = null;
    if (back && back !== document.body && document.contains(back)) back.focus();
  },

  /* a location, unit or settings change closes an open sheet rather than
     leaving the old place's curve on screen until a refresh lands */
  closeIfOpen: function () {
    if (this.els && this.els.sheet.classList.contains("show")) this.close();
  },

  /* one bar per hour, band-tinted; the scale always spans 0°, so a
     below-freezing hour hangs under the zero line and the high is
     called out above its bar; a tick marks the hour it is now */
  chartHTML: function (series) {
    var W = 500, TOP = 18, BASE = 132, LBL = 150, L = 16, R = 484;
    var n = series.length;
    var pitch = (R - L) / n;
    var bw = Math.min(pitch - 4, 15);
    var plotH = BASE - TOP;
    var lo = 0, hi = 0, i;
    for (i = 0; i < n; i++) {
      if (series[i].v < lo) lo = Math.floor(series[i].v);
      if (series[i].v > hi) hi = Math.ceil(series[i].v);
    }
    /* a flat day still gets bars with shape: the scale never pinches
       tighter than six degrees */
    if (hi - lo < 6) hi = lo + 6;
    var y = function (v) { return BASE - (v - lo) / (hi - lo) * plotH; };
    var bi = 0;
    for (i = 1; i < n; i++) if (series[i].v > series[bi].v) bi = i;
    var nowH = HourToday.nowHour(WeatherView.data);

    var s = '<svg class="wxchart-svg" viewBox="0 0 ' + W + " " + (LBL + 8) + '" aria-hidden="true">';
    /* the 0° line whenever the day dips below it: the floor every
       above-freezing bar stands on and the ceiling the cold ones
       hang from — frost reads as the blue it is */
    if (lo < 0) {
      s += '<line class="wxchart-zero" x1="' + L + '" y1="' + y(0).toFixed(1) + '" x2="' + R + '" y2="' + y(0).toFixed(1) + '"/>' +
        '<text class="wxchart-zero-lbl" x="' + L + '" y="' + (y(0) - 4).toFixed(1) + '">0°</text>';
    }
    for (i = 0; i < n; i++) {
      var e = series[i];
      /* the bar stands on the 0° line: above-freezing hours rise
         from it, below-freezing hours hang under it */
      var yTop = y(Math.max(e.v, 0));
      var yBot = y(Math.min(e.v, 0));
      var h = Math.max(2, yBot - yTop);
      var x = L + i * pitch + (pitch - bw) / 2;
      s += '<rect class="wxchart-bar" x="' + x.toFixed(1) + '" y="' + yTop.toFixed(1) +
        '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="2" fill="' + bandInk(this.band(e.v)) + '"/>';
      if (e.h % 3 === 0) {
        s += '<text class="wxchart-tl" x="' + (L + i * pitch + pitch / 2).toFixed(1) + '" y="' + LBL + '">' +
          HourToday.fmtHour(e.h) + "</text>";
      }
      if (i === bi) {
        var px = clamp(L + i * pitch + pitch / 2, L + 10, R - 10);
        s += '<text class="wxchart-peak" x="' + px.toFixed(1) + '" y="' + (yTop - 5).toFixed(1) + '">' +
          Math.round(e.v) + "°</text>";
      }
    }
    /* the now tick: where the day currently stands on the curve */
    for (var k = 0; k < n; k++) {
      if (series[k].h !== nowH) continue;
      var nx = (L + k * pitch + pitch / 2).toFixed(1);
      s += '<line class="wxchart-now" x1="' + nx + '" y1="' + (TOP - 8) + '" x2="' + nx + '" y2="' + BASE + '"/>';
      break;
    }
    return s + "</svg>";
  }
};

/* ================================================================
   RAIN SHEET — today's rain chances, hour by hour. Opens from the
   weather view's Rain chip or the showcase card's rain line: the
   day's peak chance up top with its band and the hour it lands, one
   bar per hour on a fixed 0–100 scale (so a 30% day never draws as
   tall as a 90% one), a tick on the hour it is now, and the band's
   umbrella advice underneath. The data already rode the weather
   fetch (daily precipitation_probability_max + hourly
   precipitation_probability) — this only draws it.
   ================================================================ */
var RainSheet = {
  els: null,

  /* today's highest chance, straight off the daily row — the number
     every rain surface shows; null when the feed carries no
     precipitation probability at all */
  dayMax: function (d) {
    if (!d || !d.daily || !d.daily.precipitation_probability_max || d.daily.precipitation_probability_max[0] === undefined
        || d.daily.precipitation_probability_max[0] === null) return null;
    return d.daily.precipitation_probability_max[0];
  },

  band: function (p) {
    for (var i = 0; i < RAIN_BANDS.length; i++) if (p <= RAIN_BANDS[i].max) return RAIN_BANDS[i];
    return RAIN_BANDS[RAIN_BANDS.length - 1];
  },

  init: function () {
    this.els = {
      back: $("#rain-backdrop"), sheet: $("#rain-sheet"), name: $("#rain-name"),
      peak: $("#rain-peak"), chart: $("#rain-chart"), advice: $("#rain-advice"),
      cancel: $("#rain-cancel")
    };
    this.els.back.onclick = function () { RainSheet.close(); };
    this.els.cancel.onclick = function () { RainSheet.close(); };
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && RainSheet.els.sheet.classList.contains("show")) RainSheet.close();
    });
  },

  open: function () {
    if (!this.els) return;
    var d = WeatherView.data;
    var v = d ? this.dayMax(d) : null;
    if (v === null) { toast("No rain data yet — the weather feed hasn't landed"); return; }
    var b = this.band(v);
    var series = HourToday.series(d, "precipitation_probability");

    this.els.name.textContent = "Rain — today";
    /* the peak line: the day's highest chance, its band, and the hour
       it lands if the hourly series is around to say so */
    var when = "";
    if (series) {
      var pi = 0;
      for (var i = 1; i < series.length; i++) if (series[i].v > series[pi].v) pi = i;
      if (series[pi].v > 0) when = " · around " + HourToday.fmtHour(series[pi].h);
    }
    this.els.peak.innerHTML =
      '<span class="rain-peak-num" style="color:' + bandInk(b) + '">' + Math.round(v) + "%</span>" +
      '<span class="rain-peak-band">' + b.short + when + "</span>";
    this.els.chart.innerHTML = series
      ? this.chartHTML(series)
      : '<div class="wxchart-none">Hour-by-hour detail arrives with the next weather refresh.</div>';
    this.els.advice.textContent = b.advice + " · Open-Meteo";
    this._return = document.activeElement;
    this.els.back.classList.add("show");
    this.els.sheet.classList.add("show");
    /* the keyboard lands inside the sheet, not somewhere behind it;
       the frame waits for the visibility flip to take */
    var cancel = this.els.cancel;
    requestAnimationFrame(function () {
      if (RainSheet.els.sheet.classList.contains("show")) cancel.focus();
    });
  },

  close: function () {
    if (!this.els) return;
    this.els.back.classList.remove("show");
    this.els.sheet.classList.remove("show");
    /* hand focus back to whatever opened the sheet, if it still exists */
    var back = this._return; this._return = null;
    if (back && back !== document.body && document.contains(back)) back.focus();
  },

  /* a location or settings change closes an open sheet rather than
     leaving the old place's curve on screen until a refresh lands */
  closeIfOpen: function () {
    if (this.els && this.els.sheet.classList.contains("show")) this.close();
  },

  /* one bar per hour on the fixed 0–100 scale, chance-tinted; the dry
     hours keep a faint stub so the axis reads continuous; a tick marks
     the hour it is now and the peak is called out above its bar */
  chartHTML: function (series) {
    var W = 500, TOP = 18, BASE = 132, LBL = 150, L = 16, R = 484;
    var n = series.length;
    var pitch = (R - L) / n;
    var bw = Math.min(pitch - 4, 15);
    var plotH = BASE - TOP;
    var pi = 0, i;
    for (i = 1; i < n; i++) if (series[i].v > series[pi].v) pi = i;
    var nowH = HourToday.nowHour(WeatherView.data);

    var s = '<svg class="wxchart-svg" viewBox="0 0 ' + W + " " + (LBL + 8) + '" aria-hidden="true">' +
      '<line class="wxchart-base" x1="' + L + '" y1="' + BASE + '" x2="' + R + '" y2="' + BASE + '"/>';
    for (i = 0; i < n; i++) {
      var e = series[i];
      var h = e.v > 0 ? Math.max(3, Math.round(e.v / 100 * plotH)) : 3;
      var x = L + i * pitch + (pitch - bw) / 2;
      var y = BASE - h;
      s += '<rect class="wxchart-bar' + (e.v > 0 ? "" : " zero") + '" x="' + x.toFixed(1) + '" y="' + y +
        '" width="' + bw.toFixed(1) + '" height="' + h + '" rx="2" fill="' + bandInk(this.band(e.v)) + '"/>';
      if (e.h % 3 === 0) {
        s += '<text class="wxchart-tl" x="' + (L + i * pitch + pitch / 2).toFixed(1) + '" y="' + LBL + '">' +
          HourToday.fmtHour(e.h) + "</text>";
      }
      if (i === pi && series[pi].v > 0) {
        var px = clamp(L + i * pitch + pitch / 2, L + 10, R - 10);
        s += '<text class="wxchart-peak" x="' + px.toFixed(1) + '" y="' + (y - 5) + '">' +
          Math.round(series[pi].v) + "</text>";
      }
    }
    /* the now tick: where the day currently stands on the curve */
    for (var k = 0; k < n; k++) {
      if (series[k].h !== nowH) continue;
      var nx = (L + k * pitch + pitch / 2).toFixed(1);
      s += '<line class="wxchart-now" x1="' + nx + '" y1="' + (TOP - 8) + '" x2="' + nx + '" y2="' + BASE + '"/>';
      break;
    }
    return s + "</svg>";
  }
};

/* the weather doors: one lookup every surface reads — the weather
   view's chips and hero, the showcase card's lines and temperature
   block — so a new door is one attribute in the markup and one line
   here, never a new branch per handler. NULL when the tap landed
   nowhere near a door (the card's own tap then means the weather
   view, as ever). */
function wxDoorSheet(el) {
  if (!el || !el.closest) return null;
  if (el.closest("[data-wxuv]")) return UVSheet;
  if (el.closest("[data-wxtemp]")) return TempSheet;
  if (el.closest("[data-wxrain]")) return RainSheet;
  return null;
}

var FoodView = {
  els: {}, meals: null, lastFetch: 0, fetching: false,
  lastOk: 0, errs: 0,

  init: function () {
    this.els = { grid: $("#fd-grid"), shuffle: $("#fd-shuffle") };
    this.els.shuffle.onclick = function () { FoodView.refresh(true); };
    /* tapping a card image opens the recipe options sheet — but a tap
       that only surfaced the chrome never does (see wokeRecently) */
    this.els.grid.addEventListener("click", function (e) {
      if (wokeRecently()) return;
      if (e.target && e.target.closest && e.target.closest(".food-actions")) return;
      var card = e.target && e.target.closest ? e.target.closest(".food-card") : null;
      if (!card || card.getAttribute("data-i") === null) return;
      var i = parseInt(card.getAttribute("data-i"), 10);
      if (FoodView.meals && FoodView.meals[i]) FoodSheet.open(FoodView.meals[i]);
    });
  },

  show: function () {
    if (!this.meals) {
      var c = Store.getCached("food");
      if (c && c.d && c.d.length) { this.meals = c.d; this.render(); }
    }
    this.refresh(false);
  },

  refresh: function (force) {
    if (this.fetching) return;
    if (!force && Date.now() - this.lastFetch < 30 * 60000) return;
    var self = this;
    this.fetching = true;
    this.lastFetch = Date.now();      /* the attempt, so a dead API isn't asked again per card */
    if (force || !this.meals) this.els.grid.innerHTML = skelFoodSlots();
    var reqs = [];
    for (var i = 0; i < 6; i++) {
      /* the one fetch chain in the file that skipped the r.ok check: a
         429/503 fulfilled "fine" and only failed later as the generic
         "no meals returned" — now the rejection carries the status,
         consistent with every other chain */
      reqs.push(fetchT("https://www.themealdb.com/api/json/v1/1/random.php")
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }));
    }
    allSettled(reqs).then(function (res) {
      var meals = [], seen = {};
      res.forEach(function (r) {
        if (r.status === "fulfilled" && r.value && r.value.meals && r.value.meals[0]) {
          var m = r.value.meals[0];
          if (!seen[m.idMeal]) { seen[m.idMeal] = 1; meals.push(m); }
        }
      });
      if (!meals.length) throw new Error("no meals returned");
      self.meals = meals;
      self.lastOk = Math.floor(Date.now() / 1000);
      self.errs = 0;
      Store.cache("food", meals);
      self.render();
      if (self.onData) self.onData();
    }).catch(function () {
      self.errs++;
      if (!self.meals) self.renderFallback();
    }).then(function () { self.fetching = false; });
  },

  render: function () {
    if (!this.meals) return;
    var html = "";
    for (var i = 0; i < this.meals.length; i++) {
      var m = this.meals[i];
      var search = "https://www.google.com/search?q=" + encodeURIComponent(m.strMeal + " recipe");
      /* strSource/strYoutube are community-submitted: scheme-check before
         they reach an href (an unsafe one just falls back to the search) */
      var recipe = safeUrl(m.strSource) || safeUrl(m.strYoutube) || search;
      html +=
        '<div class="food-card" data-i="' + i + '">' +
          '<div class="food-imgwrap">' +
            '<img class="food-img" src="' + esc(m.strMealThumb) + '" alt="' + esc(m.strMeal) + '" loading="lazy">' +
            '<div class="food-fallback">' + svgIcon("food") + "</div>" +
          "</div>" +
          '<div class="food-info">' +
            '<div class="food-name">' + esc(m.strMeal) + "</div>" +
            '<div class="food-chip">' + esc(m.strCategory || "") + (m.strArea ? " · " + esc(m.strArea) : "") + "</div>" +
          "</div>" +
          '<div class="food-actions">' +
            '<a class="btn mini" href="' + esc(recipe) + '" target="_blank" rel="noopener">Recipe ' + svgIcon("ext") + "</a>" +
            '<a class="btn mini" href="' + esc(search) + '" target="_blank" rel="noopener" title="Search for recipes">' + svgIcon("search") + "</a>" +
          "</div>" +
        "</div>";
    }
    this.els.grid.innerHTML = html;
    /* image load failure -> emoji placeholder */
    $$("#fd-grid .food-img").forEach(function (img) {
      img.addEventListener("error", function () {
        img.style.display = "none";
        img.parentNode.querySelector(".food-fallback").style.display = "flex";
      });
    });
  },

  renderFallback: function () {
    var html = "";
    for (var i = 0; i < FALLBACK_FOODS.length; i++) {
      var name = FALLBACK_FOODS[i];
      var search = "https://www.google.com/search?q=" + encodeURIComponent(name + " recipe");
      html +=
        '<div class="food-card">' +
          '<div class="food-imgwrap"><div class="food-fallback" style="display:flex">' + svgIcon("food") + "</div></div>" +
          '<div class="food-info"><div class="food-name">' + name + "</div>" +
          '<div class="food-chip">offline suggestion</div></div>' +
          '<div class="food-actions"><a class="btn mini" href="' + search + '" target="_blank" rel="noopener">Find recipe ' + svgIcon("ext") + "</a></div>" +
        "</div>";
    }
    this.els.grid.innerHTML = html;
  }
};

/* ================================================================
   GO SHEET — the confirmation gate for leaving the dashboard.
   A stray tap must never fling the kiosk at an external page: every
   outbound link (a story card, the radar source, a news list row) is
   intercepted page-wide and answered with this sheet — open it, or
   stay. Contexts that are already a deliberate choice (the food
   sheet's own buttons, the settings panel) are excluded, and a tap
   that only woke the chrome, or a swipe that only moved, is swallowed
   silently instead of being asked about.
   ================================================================ */
var GoSheet = {
  els: null,

  init: function () {
    this.els = {
      back: $("#go-backdrop"), sheet: $("#go-sheet"), name: $("#go-name"),
      open: $("#go-open"), cancel: $("#go-cancel")
    };
    this.els.back.onclick = function () { GoSheet.close(); };
    this.els.cancel.onclick = function () { GoSheet.close(); };
    /* Escape and focus-restore, the same rails the day sheets ride (A11):
       this sheet used to close on backdrop-click or Cancel only. (The
       radar's Escape listener watches in the capture phase and yields
       while this sheet is up, so one keypress closes one sheet — at any
       press speed.) */
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && GoSheet.els.sheet.classList.contains("show")) GoSheet.close();
    });
    /* one capture listener for the whole page: everything outbound
       passes through here before anything else can act on the click */
    document.addEventListener("click", function (e) {
      var t = e.target;
      if (!t.closest) return;
      if (t.closest("#go-sheet, #fs-sheet, #settings")) return;  /* deliberate */
      var a = t.closest("a[href^='http']");
      if (!a) return;
      /* the wake window is one value for the whole page (wokeRecently,
         700ms) — this capture listener used to keep its own private
         900ms copy, so the same tap could be swallowed here and acted
         on everywhere else */
      var woke = wokeRecently();
      var swiped = Date.now() - (ShowcaseView._swipedAt || 0) < 660;
      e.preventDefault();
      e.stopPropagation();
      if (woke || swiped) return;
      GoSheet.ask(a.href, goLabel(a));
    }, true);
  },

  ask: function (url, label) {
    this.els.name.textContent = label;
    this.els.open.href = url;
    /* re-asking while open keeps the original opener as the return
       target — the sheet hasn't gone anywhere in between */
    if (!this.els.sheet.classList.contains("show")) this._return = document.activeElement;
    this.els.back.classList.add("show");
    this.els.sheet.classList.add("show");
    var cancel = this.els.cancel;
    requestAnimationFrame(function () {
      if (GoSheet.els.sheet.classList.contains("show")) cancel.focus();
    });
  },

  close: function () {
    if (!this.els) return;
    this.els.back.classList.remove("show");
    this.els.sheet.classList.remove("show");
    /* hand focus back to whatever opened the sheet, if it still exists */
    var back = this._return; this._return = null;
    if (back && back !== document.body && document.contains(back)) back.focus();
  }
};
function goLabel(a) {
  var card = a.closest(".sp-card");
  var title = card ? card.querySelector(".sp-card-title") : null;
  if (title && title.textContent) return "Open “" + title.textContent.trim() + "”?";
  try { return "Open " + new URL(a.href).hostname + "?"; } catch (e) { return "Open this link?"; }
}

/* ================================================================
   VIEW: SHOWCASE — clock + a compact weather card floating over a
   two-card stage (news / food). Swipe or the labelled pills move the
   carousel; the tap arrows page through the stories or the dishes
   inside the card you're looking at. It also rotates on an interval
   chosen in settings. The radar pill opens the full-screen map.
   ================================================================ */
var ShowcaseView = {
  /* what the carousel cycles through. Weather used to be the first of
     three slides; it now sits in the top-right corner permanently. */
  SEGS: [{ id: "news", icon: "news", label: "News", noun: "story" },
         { id: "food", icon: "food", label: "Food", noun: "dish" }],
  els: {}, idx: 0, foodIdx: 0, newsIdx: 0, rotTimer: null, foodTimer: null, newsTimer: null, swipe: null,

  init: function () {
    var self = this;
    this.els = {
      time: $("#sp-time"), date: $("#sp-date"),
      sun: $("#sp-sun"), moon: $("#sp-moon"), moonwrap: $("#sp-moonwrap"),
      right: $("#sp-right"), track: $("#sp-track"), segs: $("#sp-segs"), side: $("#sp-side"),
      bar: $("#sp-bar"), prev: $("#sp-prev"), next: $("#sp-next"), count: $("#sp-count"),
      wx: $("#sp-wx"), news: $("#sp-news"), food: $("#sp-food")
    };
    this.SEGS.forEach(function (s, k) {
      var b = document.createElement("button");
      b.className = "sp-seg";
      /* the glyph says it; the words stay for tooltips and screen readers */
      b.innerHTML = svgIcon(s.icon);
      b.title = s.label;
      b.setAttribute("aria-label", "Show the " + s.label.toLowerCase() + " card");
      b.onclick = function () { self.go(k); };
      self.els.segs.appendChild(b);
    });
    /* swipe on the stage — the clock and weather cards ride along with it.
       The pager surfaces on every touch, so the news/food switcher is one
       tap away whether the chrome was hiding or not. Outbound links are
       not decided here: GoSheet's page-level intercept answers them (with
       a confirmation), and Chrome stamps wake taps for that intercept. */
    this.els.right.addEventListener("touchstart", function (e) {
      var t = e.touches[0];
      self.swipe = { x: t.clientX, y: t.clientY };
      self.showBar(2200);
    }, { passive: true });
    this.els.right.addEventListener("touchend", function (e) {
      if (!self.swipe) return;
      var t = e.changedTouches[0];
      var dx = t.clientX - self.swipe.x, dy = t.clientY - self.swipe.y;
      self.swipe = null;
      if (Math.abs(dx) >= 48) self._swipedAt = Date.now();
      if (Math.abs(dx) < 48 || Math.abs(dy) > 80) return;
      if (e.target.closest && (e.target.closest(".scroll-x") || e.target.closest("#radar-root"))) return;
      self.go(self.idx + (dx < 0 ? 1 : -1));
    }, { passive: true });
    /* the tap arrows: previous / next story or dish — always live, even
       on the tap that wakes the chrome (only outbound links are gated) */
    this.els.prev.onclick = function () { self.stepItem(-1); };
    this.els.next.onclick = function () { self.stepItem(1); };
    /* weather card: its radar pill opens the full-screen map, its doors —
       the temperature block, the rain line, the UV pill — open their
       day sheets; a tap anywhere else on the card opens the full
       weather view (a swipe never counts — the swipe guard sits above
       the pills for the same reason) */
    this.els.wx.addEventListener("click", function (e) {
      if (Date.now() - (self._swipedAt || 0) < 600) return;
      if (e.target.closest && e.target.closest("[data-wxradar]")) { RadarPopup.open(); return; }
      var sheet = wxDoorSheet(e.target);
      if (sheet) { sheet.open(); return; }
      if (wokeRecently()) return;
      App.show("weather");
    });
    this.els.wx.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      /* the doors answer for themselves: their own click would
         double-fire, so act here and keep the key from reaching the card */
      var sheet = wxDoorSheet(e.target);
      if (sheet) {
        e.preventDefault();
        if (!e.repeat) sheet.open();
        return;
      }
      e.preventDefault();
      App.show("weather");
    });
    /* the two cards are tapped the same way, because they are the same card:
       a swipe that only moved never counts as a tap, and a real tap opens
       whatever the card holds — the story natively, the dish through the
       recipe sheet the food tab uses */
    this.els.right.addEventListener("click", function (e) {
      var card = e.target.closest ? e.target.closest(".sp-card") : null;
      if (!card) return;
      if (wokeRecently() || Date.now() - (self._swipedAt || 0) < 660) { e.preventDefault(); return; }
      if (card.getAttribute("data-card") === "food") self.openFoodSheet();
    });
    /* the dish card is a button, so the keyboard gets it too */
    this.els.right.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      var card = e.target.closest ? e.target.closest(".sp-card") : null;
      if (!card || card.getAttribute("data-card") !== "food") return;
      e.preventDefault();
      self.openFoodSheet();
    });
    window.addEventListener("resize", function () { self.fitHub(); });
  },

  show: function () {
    this.applyTextSize();   /* the step may have changed while another view was up */
    this.renderClock(true);
    this.renderWeather();
    this.markSegs();
    this.showBar(2200);
    this.renderSlide();
    this.startTimers();
  },

  hide: function () {
    this.stopTimers();
  },

  /* move between the two cards. rearm === false is the rotation talking to
     itself: it must not rebuild the interval it is standing in. */
  go: function (i, rearm) {
    var n = this.SEGS.length;
    this.idx = ((i % n) + n) % n;
    this.els.track.style.transform = "translateX(" + (-this.idx * 100) + "%)";
    this.markSegs();
    /* the pager surfaces for a beat with every transition */
    this.showBar(1800);
    this.renderSlide();
    /* a card you moved to by hand gets the full interval before it moves on */
    if (rearm !== false) this.startTimers();
  },

  /* the tap arrows: step through the list the current card is showing */
  stepItem: function (dir) {
    var list = this.listFor(this.idx);
    if (!list || list.length < 2) return;
    if (this.idx === 0) { this.newsIdx += dir; this.renderNews(); }
    else { this.foodIdx += dir; this.renderFood(); }
    this.showBar(1800);
    /* re-arm the rotation so it doesn't move on a second after your tap */
    this.startTimers();
  },

  /* which feed a card shows: 0 = stories, 1 = dishes */
  listFor: function (i) { return i === 0 ? NewsView.items : FoodView.meals; },

  /* the thin progress line under the right arrow: how far into the list
     this card is. The words live in title/aria for anyone who asks. */
  setCount: function (i, n) {
    var el = this.els.count;
    if (!el) return;
    if (i >= 0 && n > 0) {
      el.innerHTML = '<span class="sp-count-fill" style="width:' +
        Math.round(((i + 1) / n) * 100) + '%"></span>';
      el.title = (i + 1) + " / " + n;
      el.setAttribute("aria-label", (i + 1) + " of " + n);
      el.classList.add("show");
    } else {
      el.innerHTML = "";
      el.removeAttribute("aria-label");
      el.title = "";
      el.classList.remove("show");
    }
  },

  /* arrows name what they page through, and stand down when there's
     nothing to page (feeds down, a single dish) */
  syncNav: function () {
    var seg = this.SEGS[this.idx];
    var list = this.idx === 0 ? NewsView.items : FoodView.meals;
    this.els.right.classList.toggle("nav-off", !list || list.length < 2);
    [[this.els.prev, "Previous"], [this.els.next, "Next"]].forEach(function (p) {
      var word = p[1] + " " + seg.noun;
      p[0].setAttribute("aria-label", word);
      p[0].title = word;
    });
  },

  /* the pager pills: the .on tint is the sighted state, aria-current the
     same state for AT — which card is showing was visual-only before */
  markSegs: function () {
    var segs = this.els.segs.children;
    for (var k = 0; k < segs.length; k++) {
      var on = k === this.idx;
      segs[k].classList.toggle("on", on);
      if (on) segs[k].setAttribute("aria-current", "true");
      else segs[k].removeAttribute("aria-current");
    }
  },

  /* the floating pager + arrows: shown for `ms` (0 = stay until told
     otherwise), then faded back out so the content keeps the whole surface */
  showBar: function (ms) {
    var self = this;
    this.els.bar.classList.add("live");
    this.els.right.classList.add("nav-live");
    clearTimeout(this.barTimer);
    if (ms) this.barTimer = setTimeout(function () {
      self.els.bar.classList.remove("live");
      self.els.right.classList.remove("nav-live");
    }, ms);
  },
  hideBar: function () {
    clearTimeout(this.barTimer);
    this.barTimer = null;
    this.els.bar.classList.remove("live");
    this.els.right.classList.remove("nav-live");
  },

  /* The clock slab and the weather card share the top strip. Measure them
     and scale the slab down from its own corner rather than let the two
     collide; the scrim depth then follows the taller of the pair. */
  fitHub: function () {
    var stage = this.els.right, clock = $(".hub-clock");
    if (!stage || !clock || !this.els.side) return;
    var GAP = 12;
    var room = this.els.side.offsetLeft - GAP - clock.offsetLeft;
    var k = clock.offsetWidth > room ? Math.max(0.55, room / clock.offsetWidth) : 1;
    var band = Math.max(clock.offsetHeight * k, this.els.wx.offsetHeight);
    var kk = k.toFixed(3);
    var top = Math.round(clamp(band, 120, stage.offsetHeight * 0.62)) + "px";
    /* --hub-k / --hub-top hang over the whole stage: writing them again with
       the same value re-styles every card for no visible reason */
    if (kk !== this._k) { stage.style.setProperty("--hub-k", this._k = kk); }
    if (top !== this._top) { stage.style.setProperty("--hub-top", this._top = top); }
  },

  /* Settings ▸ Showcase text size: the body attribute the CSS steps scale
     from, then a re-fit — the weather card and the clock slab grow with the
     type and fitHub re-measures them for the scrim and the corner room.
     Views hide with visibility, not display, so the re-fit measures true
     geometry even while another view is up. Step 0 writes the attribute and
     changes nothing: the CSS only answers to "1" and "2". */
  applyTextSize: function () {
    var v = Store.settings.textSize;
    document.body.dataset.textSize = v === 1 || v === 2 ? String(v) : "0";
    this.fitHub();
  },

  renderSlide: function () {
    if (this.idx === 0) this.renderNews();
    else this.renderFood();
  },

  /* floating clock overlay: time, date, sun/moon emblem */
  renderClock: function (force) {
    var now = new Date();
    var f = Time.fmt(now);
    this.els.time.innerHTML =
      '<span class="t-main">' + f.main + "</span>" +
      (f.mer ? '<span class="t-mer">' + f.mer + "</span>" : "");
    this.els.date.textContent = Time.dateLong(now);
    var alt = Sky.currentAlt(now);
    var sunOp = clamp((alt + 6) / 8, 0, 1);
    this.els.sun.style.opacity = sunOp.toFixed(2);
    this.els.moonwrap.style.opacity = (1 - sunOp).toFixed(2);
    var mp = Astro.moonPhase(now);
    if (1 - sunOp > 0.03 || force) {
      /* the badge is inline in the date line: draw the moon at the size the
         box actually has, whatever the date type scaled to */
      var box = this.els.moonwrap;
      var size = Math.round(clamp(box.clientWidth || 28, 18, 72));
      Astro.drawMoon(this.els.moon, mp.phase, {
        size: size,
        mirror: Store.settings.lat !== null && Store.settings.lat < 0
      });
    }
  },

  /* the corner read-out: the condition's icon and the temperature over
     one strip of glyph-and-number pills. Everything richer (hourly
     strip, 7 days, sunset, wind %) stays in the tab — this card is for
     glancing from across the room, so it carries only the big reads and
     lets the furniture speak: the condition rides the icon and the
     card's mood colour, the high/low ride plain arrows, the
     day's peak rain and UV ride tinted pills (doors — tap for the
     day's hours), the air shows only when the air is the story. The
     words live in titles and aria-labels now; the card's own label
     still says the condition aloud. Late in the day (after 5 pm local)
     today's numbers are history, so the pair flips to tomorrow's and
     its day glyph turns from the sun to the moon. */
  renderWeather: function () {
    var el = this.els.wx;
    if (!el) return;
    if (Store.settings.lat === null) {
      /* prose alone was a dead end: the toast that follows a denied
         geolocation prompt said "Set it in Settings" while every door to
         Settings hid with the chrome. The card carries its own now (U17c). */
      el.innerHTML = '<div class="wxh-load">No location set</div>' +
        '<div class="wxh-meta">Set it in Settings</div>' +
        '<div class="wxh-cta"><button class="btn mini" data-open-settings>Open Settings</button></div>';
      var ob = el.querySelector("[data-open-settings]");
      /* the card underneath is a tap target of its own — the button opens
         Settings, it must not also page the stage */
      if (ob) ob.onclick = function (ev) { ev.stopPropagation(); App.openSettings(); };
      /* no weather to read a mood from: the card wears the sky's accent */
      if (this._wxm) { el.classList.remove(this._wxm); this._wxm = null; }
      el.setAttribute("aria-label", "Current weather — open the weather view");
      this.fitHub();
      return;
    }
    var d = WeatherView.data;
    if (!d || !d.current) {
      if (!WeatherView.lastFetch) WeatherView.refresh(false);
      /* an eternal shimmer read as "still thinking" forever (U4): after
         a failed attempt with no cache to stand in, the card says so —
         the weather tab's error card has always told the truth, and the
         card on the wall does now too */
      if (WeatherView.lastFetch && !d && WeatherView.errs > 0) {
        if (this._wxm) { el.classList.remove(this._wxm); this._wxm = null; }
        el.innerHTML = this.noteCard("Weather unavailable", "retrying");
        el.setAttribute("aria-label", "Weather unavailable — retrying");
        this.fitHub();
        return;
      }
      /* shimmer where the numbers will land: the icon+temp block, then
         the strip's bar */
      el.innerHTML =
        '<div class="wxh-skel" aria-hidden="true">' +
          '<div class="r1"><span class="skel ic-b"></span><span class="skel t-b"></span></div>' +
          '<span class="skel s-b"></span>' +
        "</div>";
      /* a place just switched and the refetch is still on the way: the
         previous place's mood must not linger over the shimmer */
      if (this._wxm) { el.classList.remove(this._wxm); this._wxm = null; }
      el.setAttribute("aria-label", "Current weather — open the weather view");
      this.fitHub();
      return;
    }
    var c = d.current;
    var isDay = WeatherView.isDayNow();
    var w = wmo(c.weather_code, isDay);
    var tb = TempSheet.band(c.temperature_2m);
    /* the card wears the condition's mood: swap the wxm-* class so the wash,
       rim and icon glow take on the weather's own colour */
    var moodCls = "wxm-" + wxMood(c.weather_code, isDay);
    if (this._wxm && this._wxm !== moodCls) el.classList.remove(this._wxm);
    if (!el.classList.contains(moodCls)) el.classList.add(moodCls);
    this._wxm = moodCls;
    /* the location's local hour, the same clock the hourly strip reads */
    var off = (d.utc_offset_seconds || 0) * 1000;
    var k = new Date(Date.now() + off).getUTCHours() >= 17 ? 1 : 0;
    var hiA = (d.daily && d.daily.temperature_2m_max) || [];
    var loA = (d.daily && d.daily.temperature_2m_min) || [];
    var hi = hiA[k] !== undefined ? Math.round(hiA[k]) : null;
    var lo = loA[k] !== undefined ? Math.round(loA[k]) : null;
    /* the card speaks in glyphs and colours: the condition rides the icon
       and the mood wash, everything else lands on the strip below as a
       pill. The condition's words stay for anyone asking — in the card's
       own label, which is where they were always read aloud from. */
    el.setAttribute("aria-label", "Current weather — " + w[0] + ", " +
      Math.round(c.temperature_2m) + " degrees. Open the weather view");
    el.innerHTML =
      '<div class="wxh-top" data-wxtemp role="button" tabindex="0"' +
        ' title="Temperature — ' + tb.short + " · tap for the day's curve\"" +
        ' aria-label="Temperature ' + Math.round(c.temperature_2m) + " degrees, " + tb.short +
        ". Show today's temperature curve\">" +
        '<div class="wxh-icon">' + w[1] + "</div>" +
        '<div class="wxh-temp">' + Math.round(c.temperature_2m) + "°</div>" +
      "</div>" +
      '<div class="wxh-strip">' +
        this.rangePair(k, hi, lo) + this.rainPill() + this.uvPill() + this.aqPill() +
        '<button class="wxh-pill wxh-rad" data-wxradar title="Show the rain radar"' +
        ' aria-label="Show the rain radar">' + svgIcon("radar") + "</button>" +
      "</div>";
    this.fitHub();
  },

  /* the high/low pair: arrows say up or down and a sun-or-moon glyph says
     whose numbers these are — today's until the evening, tomorrow's after
     it. The numbers stay foreground type, not band colour: the card already
     speaks in the mood's wash and the pills' tints, and a pair of coloured
     numbers on top of them was too many hues in one glance. The band still
     speaks where it belongs — on the sheet the temperature block opens. */
  rangePair: function (k, hi, lo) {
    var day = k ? "Tomorrow" : "Today";
    return '<span class="wxh-tmp" role="img" title="' + day + " — high and low\"" +
      ' aria-label="' + day + " high " + (hi === null ? "unavailable" : hi) +
      " degrees, low " + (lo === null ? "unavailable" : lo) + ' degrees">' +
      '<span class="wxh-dayg" aria-hidden="true">' + svgIcon(k ? "moon" : "sun") + "</span>" +
      '<span class="wxh-hi">' + svgIcon("up") + (hi === null ? "–" : hi + "°") + "</span>" +
      '<span class="wxh-lo">' + svgIcon("down") + (lo === null ? "–" : lo + "°") + "</span>" +
      "</span>";
  },

  /* the air pill: only when the air is the story (AQI 100+) — the band's
     tint rides the pill, the glyph takes the band's colour, the number
     stays foreground. No door here: the weather view's chip is the read,
     and the label says the band aloud for anyone asking. */
  aqPill: function () {
    var v = AirQuality.value();
    if (v === null || v < 100) return "";
    var b = AirQuality.band(v);
    return '<div class="wxh-pill wxh-aq" role="img" style="' + pillStyle(b) + '"' +
      ' title="Air quality — ' + b.long + '"' +
      ' aria-label="Air quality ' + v + ", " + b.short + '">' +
      '<span style="color:' + bandInk(b) + '">' + svgIcon("air") + "</span>" +
      "<span>" + v + "</span>" +
      "</div>";
  },

  /* the rain pill: today's peak chance, tinted by band the same way the
     UV pill is — a button, because the tap opens the day's hour-by-hour
     chances. Gone entirely when the feed carries no precipitation
     probability at all. */
  rainPill: function () {
    var v = RainSheet.dayMax(WeatherView.data);
    if (v === null) return "";
    var b = RainSheet.band(v);
    return '<button class="wxh-pill" data-wxrain style="' + pillStyle(b) + '"' +
      ' title="Rain — ' + b.short + " · tap for the day's chances\"" +
      " aria-label=\"Rain " + Math.round(v) + " percent, " + b.short + ". Show today's rain chances\">" +
      '<span style="color:' + bandInk(b) + '">' + svgIcon("cloudrain") + "</span>" +
      "<span>" + Math.round(v) + "%</span>" +
      "</button>";
  },

  /* the UV pill: today's peak, tinted by band like the rain pill — a
     button, because the tap opens the day's hour-by-hour curve. Gone
     entirely when the feed carries no UV at all. */
  uvPill: function () {
    var v = UV.dayMax(WeatherView.data);
    if (v === null) return "";
    var b = UV.band(v);
    return '<button class="wxh-pill" data-wxuv style="' + pillStyle(b) + '"' +
      ' title="UV index — ' + b.short + " · tap for the day's curve\"" +
      " aria-label=\"UV index " + Math.round(v) + ", " + b.short + ". Show today's UV curve\">" +
      '<span style="color:' + bandInk(b) + '">' + svgIcon("sun") + "</span>" +
      "<span>" + Math.round(v) + "</span>" +
      "</button>";
  },

  /* both showcase cards are built by one function: photo over a wash, one
     headline of type, one kicker. Only the content they carry — and
     what the tap opens — is different. A feed that carries a description
     (GitHub trending repos do) gets a line of it between the two — for a
     repo the description is the story, the full_name the label. */
  card: function (o) {
    /* no href: the food card is a button (a tap opens the options sheet);
       a story whose feed URL failed the scheme check is inert — the
       headline still reads, nothing tappable happens */
    var open = o.href
      ? '<a class="sp-card" href="' + esc(o.href) + '" target="_blank" rel="noopener">'
      : (o.food && !o.inert
          ? '<div class="sp-card" role="button" tabindex="0" data-card="food">'
          : '<div class="sp-card sp-card-inert">');
    return open +
      '<div class="sp-card-wash"></div>' +
      (o.img ? '<img class="sp-card-img" src="' + esc(o.img) + '" alt="' + esc(o.alt || "") + '" loading="lazy">' : "") +
      '<div class="sp-card-grad"></div>' +
      '<div class="sp-card-body">' +
        '<div class="sp-card-title">' + esc(o.title) + "</div>" +
        (o.desc ? '<div class="sp-card-desc">' + esc(o.desc) + "</div>" : "") +
        '<div class="sp-card-kicker">' + o.kicker + "</div>" +
      "</div>" +
      (o.href ? "</a>" : "</div>");
  },

  /* shimmer stand-in for the story/dish card while the feed is on the way:
     two headline lines and a kicker line, where the real type will land */
  skelCard: function () {
    return '<div class="sp-skel" aria-hidden="true">' +
      '<span class="skel b1"></span><span class="skel b2"></span><span class="skel b3"></span>' +
      "</div>";
  },

  /* terminal feed state: after the first failed attempt with nothing to
     show, the card stops shimmering and says so — in the skeleton's own
     grammar (a wash, a headline, a kicker) and with the card's existing
     classes, so it reads as a card, not an error dialog. sp-card-inert
     keeps it a readout, not a door (U4): the wall's surfaces used to
     shimmer "still thinking" forever while the full views told the
     truth. */
  noteCard: function (title, kicker) {
    return '<div class="sp-card sp-card-inert">' +
      '<div class="sp-card-wash"></div>' +
      '<div class="sp-card-body">' +
        '<div class="sp-card-title">' + esc(title) + "</div>" +
        '<div class="sp-card-kicker">' + esc(kicker) + "</div>" +
      "</div></div>";
  },

  /* every enabled source has failed at least once and none ever landed:
     the merged list is dead, not on its way. A source that merely hasn't
     reported yet keeps the card shimmering — "unknown" is not "gone". */
  feedsDead: function () {
    var en = NewsView.enabled(), anyOk = false, i;
    for (i = 0; i < en.length; i++) {
      if (NewsView.srcOk[en[i]]) anyOk = true;
      else if (!NewsView.srcErr[en[i]]) return false;
    }
    return !anyOk;
  },

  /* a photo that fails to load just uncovers the wash already behind it */
  wireImg: function (mount) {
    var img = mount.querySelector(".sp-card-img");
    if (img) img.addEventListener("error", function () { img.style.display = "none"; });
  },

  /* index into a feed that may have arrived shorter than last time */
  slot: function (n, len) { return ((n % len) + len) % len; },

  /* one headline at a time; cycles on the rotation interval.
     The full list lives in the News tab. */
  renderNews: function () {
    var items = NewsView.items;
    if (!items || !items.length) {
      if (!NewsView.items && !NewsView.lastFetch) NewsView.refresh(false);
      /* an eternal shimmer read as "still thinking" forever while the
         news tab told the truth (U4): after the first attempt has failed
         across the enabled sources, the card says so. The minute tick
         keeps re-asking, so recovery lands without a touch. */
      else if (NewsView.lastFetch && !NewsView.items && this.feedsDead()) {
        this.els.news.innerHTML = this.noteCard("News feeds unavailable", "retrying");
      }
      else this.els.news.innerHTML = this.skelCard();
      this.setCount(-1, 0);
      this.syncNav();
      return;
    }
    var i = this.slot(this.newsIdx, items.length);
    var it = items[i];
    var srcName = (NEWS_SOURCES[it.src] || {}).name || it.src || "";
    var scoreIcon = it.src === "gh" ? "★" : it.src === "devto" ? "♥" : "▲";
    var bits = [];
    /* the kicker glyph is decoration, not speech (A15) — same treatment
       as the news view's meta line */
    if (it.score) bits.push('<span aria-hidden="true">' + scoreIcon + "</span> " + esc(it.score));
    if (it.author) bits.push(esc(it.author));
    if (it.t) bits.push(timeAgo(it.t));
    this.els.news.innerHTML = this.card({
      href: safeUrl(it.url),
      img: it.img,
      title: it.title,
      desc: it.desc || "",
      kicker: "<b>" + esc(srcName) + "</b>" + (bits.length ? " · " + bits.join(" · ") : "")
    });
    this.wireImg(this.els.news);
    this.setCount(i, items.length);
    this.syncNav();
  },

  /* one meal card at a time; cycles on the rotation interval */
  renderFood: function () {
    var meals = FoodView.meals;
    if (!meals || !meals.length) {
      if (!FoodView.meals && !FoodView.lastFetch) FoodView.refresh(false);
      /* the food tab answers a dead API with an honestly labelled
         offline-suggestion grid (U4) — the card does the same instead of
         shimmering forever: a real dish, labelled as offline. inert: the
         fallback opens no sheet, so it must not wear the door's
         role="button" (review finding) */
      else if (FoodView.lastFetch && !FoodView.meals && FoodView.errs > 0) {
        this.els.food.innerHTML = this.card({
          food: true,
          inert: true,
          title: FALLBACK_FOODS[this.slot(this.foodIdx, FALLBACK_FOODS.length)],
          kicker: "<b>Offline suggestion</b>"
        });
      }
      else this.els.food.innerHTML = this.skelCard();
      this.setCount(-1, 0);
      this.syncNav();
      return;
    }
    var i = this.slot(this.foodIdx, meals.length);
    var m = meals[i];
    var kicker = "<b>" + esc(m.strCategory || "Recipe") + "</b>";
    if (m.strArea) kicker += " · " + esc(m.strArea);
    this.els.food.innerHTML = this.card({
      food: true,
      img: m.strMealThumb,
      alt: m.strMeal,
      title: m.strMeal,
      kicker: kicker
    });
    this.wireImg(this.els.food);
    this.setCount(i, meals.length);
    this.syncNav();
  },

  /* the food card's tap: the same options sheet the food tab uses */
  openFoodSheet: function () {
    var meals = FoodView.meals;
    if (!meals || !meals.length) return;
    FoodSheet.open(meals[this.slot(this.foodIdx, meals.length)]);
  },

  /* One interval, not three: every beat hands the stage to the other card and
     takes that card's next story or dish, so both lists get walked instead of
     the same top item coming back round. (Three intervals used to rebuild each
     other on every rotation, which quietly cancelled the item-advance timers —
     the card swapped, the content inside it never did.) */
  startTimers: function () {
    this.stopTimers();
    var iv = Store.settings.splitInterval || 0;
    if (iv <= 0) return;
    var self = this;
    this.rotTimer = setInterval(function () { self.beat(); }, iv * 1000);
  },

  /* one rotation step: the card you're leaving moves on to its next story or
     dish, then the stage hands over to the other card — skipping one whose
     feed is down. So each feed walks its own list, one item per appearance. */
  beat: function () {
    var n = this.SEGS.length;
    var here = this.listFor(this.idx);
    if (here && here.length > 1) { if (this.idx === 0) this.newsIdx++; else this.foodIdx++; }
    var target = this.idx;
    for (var k = 1; k <= n; k++) {
      var cand = (this.idx + k) % n;
      var list = this.listFor(cand);
      if (list && list.length) { target = cand; break; }
    }
    this.go(target, false);
  },
  stopTimers: function () {
    clearInterval(this.rotTimer);
    this.rotTimer = null;
  }
};

/* ================================================================
   BATTERY — top-bar level chip (Battery Status API, hidden if absent)
   ================================================================ */
var Battery = {
  init: function () {
    var chip = $("#bat-chip");
    if (!navigator.getBattery) { chip.hidden = true; return; }
    navigator.getBattery().then(function (b) {
      /* horizontal battery: outline + fill bar sized by level;
         green while charging, red when low */
      function icon(pct, charging) {
        var w = Math.max(1.6, 15.8 * pct / 100);
        var fill = charging ? "#8fe0ae" : (pct <= 20 ? "#ff9d8a" : "currentColor");
        return '<svg class="ic" viewBox="0 0 26 14" fill="none" aria-hidden="true">' +
          '<rect x="1" y="1.6" width="20.5" height="10.8" rx="3" stroke="currentColor" stroke-width="1.7"/>' +
          '<path d="M23.6 5.4v3.2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
          '<rect x="3.4" y="4" width="' + w.toFixed(1) + '" height="6" rx="1.6" fill="' + fill + '"/>' +
          "</svg>";
      }
      function upd() {
        var pct = Math.round(b.level * 100);
        $("#bat-pct").textContent = pct + "%";
        $("#bat-ic").innerHTML = icon(pct, b.charging);
        chip.hidden = false;
        chip.classList.toggle("low", !b.charging && b.level <= 0.2);
      }
      upd();
      b.addEventListener("levelchange", upd);
      b.addEventListener("chargingchange", upd);
    })["catch"](function () { chip.hidden = true; });
  }
};

/* ================================================================
   NIGHT MODE — inside the night window the screen follows hands, not
   a schedule: after NIGHT IDLE minutes without a touch the clock takes
   it, and the first touch hands it back. No boundary ever yanks a page
   mid-use, and a page parked on weather, news or food is never pulled
   away. The idle mark survives reloads (localStorage), so a self-refresh
   mid-use resumes the same clock instead of booting you off the
   showcase; a refresh while the screen has been idle all along boots
   straight to the clock.
   ================================================================ */
var NightMode = {
  owns: false,               /* we put the screen on the clock via idle */
  _mem: 0,                   /* last activity seen this session */
  _lastPersist: 0,
  _t: null,

  /* "20:00" -> 1200, or null if it is not a time of day */
  minutes: function (hhmm) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || "");
    if (!m) return null;
    var h = +m[1], mi = +m[2];
    return (h > 23 || mi > 59) ? null : h * 60 + mi;
  },

  /* true while the night window applies */
  active: function (now) {
    var s = Store.settings;
    if (!s.nightOn) return false;
    var a = this.minutes(s.nightFrom), b = this.minutes(s.nightTo);
    if (a === null || b === null || a === b) return false;   /* nothing to do */
    var t = now.getHours() * 60 + now.getMinutes();
    return a < b ? (t >= a && t < b) : (t >= a || t < b);    /* a<b: same day */
  },

  limitMs: function () { return (Store.settings.nightIdle || 5) * 60000; },

  /* a dialog is use: a radar loop mid-watch, a day sheet being read, a
     settings form being filled — the screen is doing something for
     someone with a hand off the glass. Chrome.sleep and kioskReload
     already knew this (both enumerate the backdrops); parking was the
     only boundary that didn't, and it tore a playing radar down
     underneath its viewer and left the day sheets hanging over
     whatever it parked onto (U1). */
  dialogOpen: function () {
    var ids = ["#modal-backdrop", "#fs-backdrop", "#go-backdrop", "#go-sheet",
               "#uv-backdrop", "#temp-backdrop", "#rain-backdrop", "#rd-backdrop"];
    for (var i = 0; i < ids.length; i++) {
      var el = $(ids[i]);
      if (el && el.classList.contains("show")) return true;
    }
    return false;
  },

  lastActiveMs: function () {
    var p = 0;
    try { p = parseInt(localStorage.getItem("dash.lastactive"), 10) || 0; } catch (e) {}
    return Math.max(this._mem, p);
  },
  idleMs: function () { return Date.now() - this.lastActiveMs(); },

  _persist: function () {
    this._lastPersist = Date.now();
    try { localStorage.setItem("dash.lastactive", String(this._mem || Date.now())); } catch (e) {}
  },

  /* a touch or key re-arms the exact moment the clock should take over,
     and hands the screen back if we parked it on the clock */
  onActivity: function () {
    this._mem = Date.now();
    if (this._mem - this._lastPersist > 30000) this._persist();
    if (Store.settings.nightOn && this.owns && App.current === "clock") {
      this.owns = false;
      App.show("showcase");
    }
    this.schedule();
  },

  /* arm the exact deadline — but only when a switch can actually happen.
     Re-arming while we already own the clock, or while the user is parked
     somewhere else, would spin a timer forever on a mounted kiosk; the
     minute tick and the next touch re-arm when it matters again. */
  schedule: function () {
    clearTimeout(this._t);
    if (!Store.settings.nightOn) return;
    if (this.owns || !this.active(new Date()) || App.current !== "showcase") return;
    var left = this.limitMs() - this.idleMs();
    if (left <= 0) return;   /* already past it: the minute tick decides */
    this._t = setTimeout(function () { NightMode.check(); }, left + 100);
  },

  check: function () {
    if (!Store.settings.nightOn) { this.owns = false; this.schedule(); return; }
    var inWin = this.active(new Date());
    /* morning (or a hand on the glass elsewhere): release our claim */
    if (this.owns && !inWin) {
      this.owns = false;
      if (App.current === "clock") App.show("showcase");
    } else if (this.owns && App.current !== "clock" && App.current !== "showcase") {
      this.owns = false;
    }
    /* night, idle, and still on the showcase: take the screen — but only
       with no dialog up: watching the radar sweep or reading a sheet is
       use, and the boundary must not yank it (U1). The minute tick
       re-checks every minute, so the clock takes over the moment the
       dialog goes down and the idle mark matures.
       While the showcase rotates, parking waits twice the idle limit
       (U11): the cards swap under the reader without a single touch, so
       touch alone under-reports use — a screen whose content keeps
       moving is a screen someone set down to watch, and yanking it
       mid-headline breaks the one promise the night surface makes. */
    var limit = this.limitMs();
    if ((Store.settings.splitInterval || 0) > 0) limit *= 2;
    if (inWin && !this.owns && App.current === "showcase" &&
        this.idleMs() >= limit && !this.dialogOpen()) {
      this.owns = true;
      App.show("clock");
    }
    this.schedule();
  },

  /* the boot view: the clock only when the screen has *already* been idle
     past the limit — a reload mid-use must not boot you off the showcase */
  bootView: function () {
    if (!Store.settings.nightOn) return "showcase";
    return this.active(new Date()) && this.idleMs() >= this.limitMs() ? "clock" : "showcase";
  },

  init: function () {
    this._mem = this.lastActiveMs();
    var self = this;
    /* touch, pen and key only: a wall-mounted kiosk has no mouse, and
       counting mousemove would keep the clock off a desk forever */
    ["touchstart", "pointerdown", "keydown"].forEach(function (ev) {
      window.addEventListener(ev, function () { self.onActivity(); }, { passive: true });
    });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) self._persist();
    });
    window.addEventListener("pagehide", function () { self._persist(); });
    this.schedule();
  }
};

/* ================================================================
   WAKE — the screen stays lit. A dashboard nobody is touching still
   has to be readable from across the room, and the only thing between
   it and the tablet's own display timeout is a screen wake lock. The
   lock is a promise the OS can take back — battery saver, a screen
   cycle the browser never reported, the engine itself — and some
   engines (the older Silk on a Fire HD) don't offer one at all. So
   this is not a one-shot request: it holds, re-holds after every
   loss, and says so in words when it can't hold.
   ================================================================ */
var Wake = {
  lock: null,            /* the live lock, while we hold one */
  heldAt: 0,             /* when the live lock landed, for the quick-steal test */
  lastQuick: false,      /* the last loss was a quick steal: the ladder climbs */
  pending: false,        /* a request is in flight: don't stack a second */
  fails: 0,              /* straight failed holds, drives the backoff ladder */
  timer: 0,              /* the pending retry, if any */
  wtimer: 0,             /* the deadline on a request that never settles */
  told: false,           /* the owner has been told once per boot */
  problem: null,         /* "missing" | "failing", once the owner is told */
  /* re-try ladder after a loss: the nth loss waits BACKOFF[n-1] — 5s, 15s,
     60s, then every 5min */
  BACKOFF: [5000, 15000, 60000, 300000],
  /* after this many straight failed holds the owner hears about it too */
  TELL_AFTER: 3,
  /* a lock the OS steals again almost immediately is a loop, not a hiccup:
     it keeps counting toward the ladder and the owner notice. A lock that
     lived before it was stolen is a hiccup — the ladder resets, because
     the page and the lock agree again. */
  STEAL_QUICK: 60000,
  /* a request() that never settles would latch `pending` forever — the
     same hazard fetchT puts a deadline on */
  DEADLINE: 15000,

  /* wired once at boot: the wake events re-hold through revive(), so a
     refusal's queued retry is never bypassed by the event that follows it */
  init: function () {
    var self = this;
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") self.revive();
      else self.drop();
    });
    /* a bfcache restore or a refocus can leave the page visible with no
       lock; both are cheap places to look again */
    window.addEventListener("pageshow", function () { self.revive(); });
    window.addEventListener("focus", function () { self.revive(); });
  },

  /* a wake event: re-hold unless a retry is already queued or a request is
     in flight — the ladder owns its own timing */
  revive: function () {
    if (this.timer || this.pending) return;
    this.hold();
  },

  /* hidden: spec-compliant engines drop the lock themselves on hide; doing
     it here makes that true everywhere, and a retry queued for a hidden
     page would fire into a page nobody is watching */
  drop: function () {
    if (this.lock) {
      var w = this.lock;
      this.lock = null;
      try { w.release(); } catch (e) {}
    }
    if (this.timer) { clearTimeout(this.timer); this.timer = 0; }
  },

  hold: function () {
    var self = this;
    if (this.timer) { clearTimeout(this.timer); this.timer = 0; }
    /* hidden pages are dropped by the OS anyway; visibilitychange re-holds */
    if (document.visibilityState !== "visible") return;
    if (this.lock && !this.lock.released) return;
    if (this.pending) return;
    this.lock = null;
    if (!navigator.wakeLock) { this.tell("missing"); return; }
    this.pending = true;
    this.watch();
    try {
      navigator.wakeLock.request("screen").then(function (w) {
        self.unwatch();
        self.pending = false;
        /* the page went hidden mid-request: the lock is worthless, let go */
        if (document.visibilityState !== "visible") { if (w.release) w.release(); return; }
        self.lock = w;
        self.heldAt = Date.now();
        /* a quick steal in the loop's memory keeps the ladder climbing;
           anything else means the lock and the page agree again */
        if (!self.lastQuick) self.fails = 0;
        /* the OS can take the lock back while the page stays visible —
           battery saver, a screen cycle the page never saw. A steal that
           comes almost at once is a loop and counts as a loss; a lock that
           lived was a hiccup and resets the ladder. */
        w.addEventListener("release", function () {
          /* a stale lock's event belongs to no cycle of ours: ignore it */
          if (self.lock !== w) return;
          self.lock = null;
          if (document.visibilityState !== "visible") return;
          if (Date.now() - self.heldAt < self.STEAL_QUICK) { self.fails++; self.lastQuick = true; }
          else { self.fails = 0; self.lastQuick = false; }
          self.lose();
        });
      }, function () {
        self.unwatch();
        self.pending = false;
        self.fails++;
        self.lose();
      });
    } catch (e) {
      /* an engine that throws instead of rejecting must not take the boot
         down with it: count the loss and let the ladder try again */
      self.unwatch();
      self.pending = false;
      self.fails++;
      self.lose();
    }
  },

  /* the deadline on a request that never settles */
  watch: function () {
    var self = this;
    clearTimeout(this.wtimer);
    this.wtimer = setTimeout(function () {
      self.wtimer = 0;
      if (!self.pending) return;
      self.pending = false;
      self.fails++;
      self.lose();
    }, this.DEADLINE);
  },
  unwatch: function () { clearTimeout(this.wtimer); this.wtimer = 0; },

  /* a hold was lost (released or refused): queue the next try on the
     backoff ladder, and tell the owner once if it keeps happening */
  lose: function () {
    if (this.fails >= this.TELL_AFTER) this.tell("failing");
    if (this.timer || document.visibilityState !== "visible") return;
    /* the nth loss waits BACKOFF[n-1]; a hiccup reset (fails 0, rung -1)
       re-holds at once — a lock that lived deserves an instant re-hold */
    var rung = this.fails - 1;
    var ms = rung >= 0 ? this.BACKOFF[Math.min(rung, this.BACKOFF.length - 1)] : 0;
    var self = this;
    this.timer = setTimeout(function () { self.timer = 0; self.hold(); }, ms);
  },

  /* one honest sentence, once per boot: a toast at the screen and a line
     in Settings ▸ diagnostics. The words name the cause, because the fix
     lives in different places for each: the tablet's sleep setting for a
     browser with no lock, and nothing to set but patience for one that
     can't hold. */
  tell: function (why) {
    if (this.told) return;
    this.told = true;
    this.problem = why;
    toast(why === "missing"
      ? "This browser can't keep the screen awake — raise the tablet's display-sleep timeout in its settings"
      : "This browser can't hold a wake lock — the tablet may still sleep on its own timeout", 8000);
  },

  /* the Settings ▸ diagnostics line, read live so it never goes stale */
  status: function () {
    if (this.lock && !this.lock.released) return "screen wake lock: held";
    if (!navigator.wakeLock) return "screen wake lock: not offered by this browser — raise the tablet's display-sleep timeout";
    if (this.problem === "failing") return "screen wake lock: can't hold — the tablet may still sleep on its own timeout";
    if (this.pending) return "screen wake lock: requesting…";
    if (this.timer) return "screen wake lock: between retries";
    return "screen wake lock: not held";
  }
};

/* ================================================================
   APP — view registry, hub menu, swipe navigation, settings, init
   ================================================================ */
/* Each view module must implement init() and show(); hide() optional.
   The registry stores the module object so `this` stays bound correctly. */
var VIEWS = [
  { id: "clock",   icon: svgIcon("clock"),   label: "Clock",   mod: ClockView },
  { id: "showcase", icon: svgIcon("showcase"), label: "Showcase", mod: ShowcaseView },
  { id: "weather", icon: svgIcon("weather"), label: "Weather", mod: WeatherView },
  { id: "news",    icon: svgIcon("news"),    label: "News",    mod: NewsView },
  { id: "food",    icon: svgIcon("food"),    label: "Food",    mod: FoodView }
];

/* The swipe/arrow ring: every section except the clock. The clock is the
   night/idle surface — night mode parks the screen on it, the hub menu or
   a deep link can open it — but it is not a paging stop; a step from it
   enters the ring at the showcase, the home of it. */
var NAV_IDS = ["showcase", "weather", "news", "food"];

/* Settings ▸ feed health: one glance at whether each feed is alive.
   lastOk is stamped on success and errs counts failed attempts, so a
   feed that died at 2am on a wall tablet shows as a stale stamp or a
   ✗n here — instead of being noticed only as an absence. */
function feedHealth() {
  function cell(name, t, errs) {
    return name + " " + (t ? timeAgo(t) : "—") + (errs ? " ✗" + errs : "");
  }
  var en = NewsView.enabled(), okN = 0, errN = 0, newest = 0, i;
  for (i = 0; i < en.length; i++) {
    if (NewsView.srcOk[en[i]]) okN++;
    errN += NewsView.srcErr[en[i]] || 0;
    newest = Math.max(newest, NewsView.srcOk[en[i]] || 0);
  }
  return "feeds — " + [
    cell("wx", WeatherView.lastOk, WeatherView.errs),
    cell("air", AirQuality.lastOk, AirQuality.errs),
    cell("news " + okN + "/" + en.length, newest, errN),
    cell("food", FoodView.lastOk, FoodView.errs),
    cell("radar", RadarView.lastOk, RadarView.errs),
    /* the calendar is opt-in: "cal off" is its honest rest state, and
       once a URL is set the feed answers like every other — a dead
       proxy shows here instead of the clock quietly losing its events */
    Store.settings.calendarUrl ? cell("cal", Calendar.lastOk, Calendar.errs) : "cal off"
  ].join(" · ");
}

/* ================================================================
   HUB MENU — the tab bar is gone. In its place: one small floating
   button (bottom-right, rides with the auto-hiding chrome) that opens
   a glass popover listing the sections — every view, the clock
   included — reusing each view's own icon and label. The clock is the
   night/idle surface, but waiting for night to see it was a dead end
   by day, so the menu opens it any time; it stays off the swipe ring.
   ================================================================ */
var HubMenu = {
  els: null,   /* { fab, pop }, cached by init(); every method guards on it */

  init: function () {
    var self = this;
    var fab = $("#hub-fab"), pop = $("#hub-pop");
    if (!fab || !pop) return;   /* markup missing: the menu simply doesn't exist */
    this.els = { fab: fab, pop: pop };

    /* one menu item per view — the clock included, so it can be opened
       by hand and not only by night mode; the click shows the view and
       then gets out of the way */
    var html = "";
    VIEWS.forEach(function (v) {
      html += '<button class="hub-item" data-view="' + v.id + '" role="menuitem">' +
        v.icon + "<span>" + v.label + "</span></button>";
    });
    pop.innerHTML = html;
    $$("#hub-pop .hub-item").forEach(function (b) {
      b.onclick = function () { App.show(b.getAttribute("data-view")); self.close(); };
    });
    /* pointer-events:none alone cannot keep a wake tap off the FAB: the
       browser re-hit-tests at click time, and Chrome surfaces the chrome
       synchronously on touchstart — by the click the FAB is live again,
       and it is exactly what the tap lands on. So the gesture is judged
       where it began: a press that started while the chrome was hidden
       only surfaced the chrome, and its click is swallowed here; a press
       that started with the FAB already visible toggles as usual —
       quick follow-up taps included. */
    var wokePress = false;
    function pressStart(e) {
      wokePress = false;
      if (!self.els || !document.body.classList.contains("chrome-off")) return;
      var p = e.touches ? e.touches[0] : e;
      if (!p) return;
      var r = self.els.fab.getBoundingClientRect();
      if (p.clientX >= r.left && p.clientX <= r.right &&
          p.clientY >= r.top && p.clientY <= r.bottom) wokePress = true;
    }
    document.addEventListener("pointerdown", pressStart, true);
    document.addEventListener("touchstart", pressStart, true);
    fab.onclick = function () {
      if (wokePress) { wokePress = false; return; }
      self.toggle();
    };

    /* a tap anywhere else — or Escape — dismisses the popover; the FAB
       and the popover itself are exempt so their own clicks don't
       instantly close what they just opened */
    document.addEventListener("click", function (e) {
      if (!self.els) return;
      if (self.els.pop.contains(e.target) || self.els.fab.contains(e.target)) return;
      self.close();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (!self.els || !self.els.pop.classList.contains("show")) return;
      self.close();
      /* Escape is a keyboard gesture, so the focus comes home to the
         trigger; an outside-click close leaves focus where the click
         put it */
      try { self.els.fab.focus(); } catch (err) {}
    });
    this.mark();
  },

  open: function () {
    if (!this.els) return;
    this.els.pop.classList.add("show");
    this.els.fab.setAttribute("aria-expanded", "true");
    /* the keyboard lands inside the menu, on the current view's item —
       a menu that opens with focus still on the FAB strands Tab users
       behind it; the frame waits for the visibility flip to take */
    var self = this;
    var first = this.els.pop.querySelector(".hub-item.on") ||
                this.els.pop.querySelector(".hub-item");
    requestAnimationFrame(function () {
      if (!self.els || !self.els.pop.classList.contains("show") || !first) return;
      try { first.focus(); } catch (err) {}
    });
  },

  /* idempotent, and safe to call before init or without the markup —
     Chrome.sleep calls this on the way to the idle kiosk picture */
  close: function () {
    if (!this.els) return;
    this.els.pop.classList.remove("show");
    this.els.fab.setAttribute("aria-expanded", "false");
  },

  toggle: function () {
    if (!this.els) return;
    if (this.els.pop.classList.contains("show")) this.close();
    else this.open();
  },

  /* highlight the item for the view on screen (App.show calls this;
     on the clock the clock item lights, like anywhere else). aria-current
     is the same state for AT — the accent tint alone is visual-only. */
  mark: function () {
    if (!this.els) return;
    $$("#hub-pop .hub-item").forEach(function (b) {
      var on = b.getAttribute("data-view") === App.current;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });
  }
};

var App = {
  current: "clock",

  init: function () {
    HubMenu.init();
    this.bindGlobal();
    var start = (location.hash || "").replace("#", "");
    if (!start) {
      var qp = new URLSearchParams(location.search).get("view");
      if (qp) start = qp;
    }
    if (start === "split") start = "showcase";   /* pre-rebrand deep links */
    if (!this.viewById(start)) start = "";
    /* Night mode owns the clock/showcase handover, so the boot view is
       decided now rather than by the default and corrected a minute later:
       no flash of the wrong side on the 30-minute reload. An explicit
       ?view= of some other view is left alone. */
    if (Store.settings.nightOn && (start === "" || start === "clock" || start === "showcase"))
      start = NightMode.bootView();
    this.show(this.viewById(start) ? start : "clock");
    /* if the boot view is the clock because the screen was idle all
       along, night mode owns it — the first touch takes it back */
    NightMode.owns = Store.settings.nightOn && this.current === "clock" &&
      NightMode.active(new Date()) && NightMode.idleMs() >= NightMode.limitMs();
  },

  show: function (id) {
    /* the radar popup covers the whole screen: paging to another view
       underneath it would leave the map floating over a surface nobody
       asked for — a view change is a fresh intent and takes it down */
    RadarPopup.close();
    /* …and so do the sheets that float over a view: night-mode parking
       used to tear down the radar and leave the day sheets and the food
       and go sheets hanging over whatever it parked onto (U1). No
       boundary orphans one now; each opener re-opens its own. */
    UVSheet.closeIfOpen();
    TempSheet.closeIfOpen();
    RainSheet.closeIfOpen();
    FoodSheet.close();
    GoSheet.close();
    var prev = this.viewById(this.current);
    if (prev && prev.mod && prev.mod.hide && prev.id !== id) prev.mod.hide();

    this.current = id;
    for (var i = 0; i < VIEWS.length; i++) {
      var v = VIEWS[i], on = v.id === id;
      v.el = v.el || $("#view-" + v.id);       /* the registry caches its own nodes */
      v.el.classList.toggle("active", on);
    }
    HubMenu.mark();
    var cur = this.viewById(id);
    if (cur && cur.mod && cur.mod.show) cur.mod.show();
    try { history.replaceState(null, "", "#" + id); } catch (e) {}
  },

  viewById: function (id) {
    for (var i = 0; i < VIEWS.length; i++) if (VIEWS[i].id === id) return VIEWS[i];
    return null;
  },

  /* swipe / arrow paging: walk the section ring (NAV_IDS), wrapping at
     both ends. The clock sits outside the ring — from it, any step
     enters at the showcase */
  step: function (dir) {
    var i = NAV_IDS.indexOf(this.current);
    if (i === -1) { this.show(NAV_IDS[0]); return; }
    var ni = (i + dir + NAV_IDS.length) % NAV_IDS.length;
    this.show(NAV_IDS[ni]);
  },

  bindGlobal: function () {
    var self = this;

    /* settings modal */
    $("#gear-btn").onclick = function () { self.openSettings(); };
    $("#loc-btn").onclick = function () { self.openSettings(); };
    $("#set-cancel").onclick = function () { self.closeSettings(); };
    $("#modal-backdrop").onclick = function (e) {
      if (e.target === $("#modal-backdrop")) self.closeSettings();
    };
    $("#set-save").onclick = function () { self.saveSettings(); };
    $("#set-gps").onclick = function () { self.useGPS(); };

    /* alert strips: any of them opens the weather view */
    ["#ck-alerts", "#sp-alert"].forEach(function (sel) {
      var el = $(sel);
      if (!el) return;
      el.onclick = function () { if (wokeRecently()) return; self.show("weather"); };
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); self.show("weather"); }
      });
    });

    /* segmented controls */
    $$("#set-fmt button").forEach(function (b) {
      b.onclick = function () { self.segPick("#set-fmt", b); };
    });
    $$("#set-units button").forEach(function (b) {
      b.onclick = function () { self.segPick("#set-units", b); };
    });
    $$("#set-glass button").forEach(function (b) {
      b.onclick = function () { self.segPick("#set-glass", b); };
    });
    $$("#set-lite button").forEach(function (b) {
      b.onclick = function () { self.segPick("#set-lite", b); };
    });
    $$("#set-rot button").forEach(function (b) {
      b.onclick = function () { self.segPick("#set-rot", b); };
    });
    $$("#set-text button").forEach(function (b) {
      b.onclick = function () { self.segPick("#set-text", b); };
    });
    $$("#set-night button").forEach(function (b) {
      b.onclick = function () { self.segPick("#set-night", b); };
    });
    $$("#set-nidle button").forEach(function (b) {
      b.onclick = function () { self.segPick("#set-nidle", b); };
    });
    $$("#set-news .chip").forEach(function (b) {
      b.onclick = function () {
        b.classList.toggle("on");
        b.setAttribute("aria-pressed", b.classList.contains("on") ? "true" : "false");
      };
    });

    /* saved places: delegated, because openSettings rebuilds the chips */
    $("#set-places").addEventListener("click", function (e) {
      var t = e.target;
      /* the remove × is its own button now (A9), and it never deletes on
         the first tap (U6): the first press arms it — the glyph swaps to
         "Remove?" — and only a second press inside the window removes. */
      var xb = t.closest ? t.closest(".chip-x") : null;
      if (xb) {
        if (!xb.classList.contains("arm")) { self.armRemove(xb); return; }
        var pl = Store.settings.places;
        if (!Array.isArray(pl)) { self.renderPlaces(); return; }
        var xi = parseInt(xb.getAttribute("data-x"), 10);
        if (!isNaN(xi) && xi >= 0 && xi < pl.length) {
          var gone = pl[xi];
          pl.splice(xi, 1); Store.save();
          /* the removed place's per-location caches are unreachable now;
             the place being viewed keeps its live last-good copy */
          if (gone && typeof gone.lat === "number" && placeKey(gone) !== Store.locKey()) {
            Store.dropL("weather", gone.lat, gone.lon);
            Store.dropL("aq", gone.lat, gone.lon);
          }
          toast("Removed " + ((gone && gone.label) || "place"));
        }
        self.renderPlaces();
        return;
      }
      var chip = t.closest ? t.closest(".chip") : null;
      if (!chip) return;
      var i = parseInt(chip.getAttribute("data-i"), 10);
      if (chip.id === "set-place-add") { self.addPlace(); return; }
      if (!isNaN(i)) self.switchPlace(i);
    });

    /* swipe navigation between tabs — except where touch is spoken for:
       the radar map pans, the showcase carousel slides */
    var viewsEl = $("#views"), tx = 0, ty = 0;
    viewsEl.addEventListener("touchstart", function (e) {
      var t = e.touches[0]; tx = t.clientX; ty = t.clientY;
    }, { passive: true });
    viewsEl.addEventListener("touchend", function (e) {
      if (e.target.closest && (e.target.closest("#radar-root") || e.target.closest(".hub-stage"))) return;
      var t = e.changedTouches[0];
      var dx = t.clientX - tx, dy = t.clientY - ty;
      if (Math.abs(dx) > 70 && Math.abs(dy) < 90) {
        if (e.target.closest && e.target.closest(".scroll-x")) return; // let strips scroll
        self.step(dx < 0 ? 1 : -1);
      }
    }, { passive: true });

    /* keyboard (desktop testing): arrows page views, Escape closes the
       settings sheet — but never while a dialog is open or a field has
       focus, or typing in Settings would swap the view behind the dialog */
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        if ($("#modal-backdrop").classList.contains("show")) self.closeSettings();
        return;
      }
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      if ($("#modal-backdrop").classList.contains("show") || RadarPopup.isOpen()) return;
      /* an open sheet speaks for the arrows: the UV sheet pages its days
         instead of letting the view behind it slide away */
      if (UVSheet.els && UVSheet.els.sheet.classList.contains("show")) {
        UVSheet.step(e.key === "ArrowRight" ? 1 : -1);
        return;
      }
      var t = e.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" ||
                t.isContentEditable)) return;
      self.step(e.key === "ArrowRight" ? 1 : -1);
    });

    /* deep links: #weather etc. switch views without a reload */
    window.addEventListener("hashchange", function () {
      var id = (location.hash || "").replace("#", "");
      if (id === "radar") id = "weather";   // radar now lives inside weather
      if (id === "split") id = "showcase";  // pre-rebrand deep links
      if (self.viewById(id) && id !== self.current) self.show(id);
    });

    /* wake lock: keep the screen on while the dashboard is open. The
       guardian owns its own wake re-holds (Wake.init wires them); this
       listener is about the view and the clock catching up instead. */
    Wake.init();
    Wake.hold();
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") {
        self.resurface();
        clockTick();
        scheduleNextMinute();
      }
    });
  },

  /* refresh the visible view when returning to the page */
  resurface: function () {
    var v = this.viewById(this.current);
    if (!v) return;
    if (v.id === "weather") WeatherView.refresh(false);
    if (v.id === "news") NewsView.refresh(false);
    if (v.id === "food") FoodView.refresh(false);
  },

  /* ---------------- settings ---------------- */
  openSettings: function () {
    var s = Store.settings;
    $("#set-label").value = s.label || "";
    $("#set-lat").value = s.lat !== null ? s.lat : "";
    $("#set-lon").value = s.lon !== null ? s.lon : "";
    this.segMark("#set-fmt", s.timeFmt);
    this.segMark("#set-units", s.units);
    this.segMark("#set-glass", s.glassTint || "clear");
    this.segMark("#set-lite", s.lite ? "lite" : "standard");
    /* 0 (Off) is a setting, not an absence: only an unset value falls back
       to the default, or reopening Settings silently re-arms 20s rotation */
    this.segMark("#set-rot", String(s.splitInterval == null ? 20 : s.splitInterval));
    /* 0 (Normal) is a step, not an absence — same guard as the rotation */
    this.segMark("#set-text", String(s.textSize == null ? 0 : s.textSize));
    this.segMark("#set-night", s.nightOn === false ? "0" : "1");
    this.segMark("#set-nidle", String(s.nightIdle || 5));
    $("#set-night-from").value = s.nightFrom || "20:00";
    $("#set-night-to").value = s.nightTo || "06:00";
    $("#set-cal").value = s.calendarUrl || "";
    var ns = s.newsSources || {};
    $$("#set-news .chip").forEach(function (b) {
      var on = ns[b.getAttribute("data-v")] !== false;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    this.renderPlaces();
    var alt = Sky.currentAlt(new Date());
    var mp = Astro.moonPhase(new Date());
    var tz = WeatherView.tzInfo();
    $("#set-diag").textContent =
      "Sun " + alt.toFixed(0) + "° (" + (alt > 0 ? "day" : alt > -6 ? "twilight" : alt > -12 ? "dusk" : "night") +
      ") · moon " + mp.name + " " + Math.round(mp.illum * 100) + "%" +
      (tz ? " · loc TZ " + WeatherView.fmtOff(tz.loc) + " / dev TZ " + WeatherView.fmtOff(tz.dev) : "") +
      " · " + Wake.status() +
      (Store.storageOk ? "" : " · storage unavailable — settings won't persist on this device") +
      " · build " + BUILD;
    $("#set-health").textContent = feedHealth();
    this.clearFieldErrors();
    $("#modal-backdrop").classList.add("show");
    /* a true modal: focus moves into the dialog and the dashboard behind
       it goes inert (A11). Focus lands on the panel itself, so the dialog
       is announced without popping a tablet keyboard open under a
       settings glance; whatever opened it gets focus back on close. */
    this._setReturn = document.activeElement;
    setModalInert(true);
    var panel = $("#settings");
    requestAnimationFrame(function () {
      if (!$("#modal-backdrop").classList.contains("show")) return;
      try { panel.focus(); } catch (err) {}
    });
  },

  /* every close path (Cancel, backdrop, Escape, Save) goes through here,
     so focus-restore and the inert release can't be forgotten on one */
  closeSettings: function () {
    $("#modal-backdrop").classList.remove("show");
    setModalInert(false);
    if (this._setReturn && this._setReturn.focus) {
      try { this._setReturn.focus(); } catch (err) {}
    }
    this._setReturn = null;
  },

  /* validation lands in two channels (A5): the toast everyone sees, and
     a visually-hidden role="alert" plus aria-invalid on the offending
     fields, so a screen reader is pointed at WHERE the problem is */
  markFieldError: function (sels, msg) {
    ["#set-lat", "#set-lon", "#set-night-from", "#set-night-to"].forEach(function (sel) {
      var el = $(sel);
      if (el) el.removeAttribute("aria-invalid");
    });
    (sels || []).forEach(function (sel) {
      var el = $(sel);
      if (el) el.setAttribute("aria-invalid", "true");
    });
    $("#set-err").textContent = msg || "";
  },
  clearFieldErrors: function () { this.markFieldError([], ""); },

  /* segmented controls: the .on class is the sighted state, aria-pressed
     the same state for AT (the segments are toggle buttons in a labelled
     group — not radios: arrow keys already belong to view-stepping, and
     a radio group would owe arrow-key navigation it doesn't have) */
  segPick: function (sel, btn) {
    $$(sel + " button").forEach(function (b) {
      b.classList.remove("on");
      b.setAttribute("aria-pressed", "false");
    });
    btn.classList.add("on");
    btn.setAttribute("aria-pressed", "true");
  },
  segMark: function (sel, val) {
    $$(sel + " button").forEach(function (b) {
      var on = b.getAttribute("data-v") === val;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  },
  segValue: function (sel) {
    var on = $(sel + " button.on");
    return on ? on.getAttribute("data-v") : null;
  },

  saveSettings: function () {
    var s = Store.settings;
    var calBefore = s.calendarUrl || "";
    /* location is optional: blank lat/lon means "no place yet" (the
       Store default), so an opt-in feature like the calendar feed can
       be saved before geolocation ever succeeds */
    var latRaw = $("#set-lat").value.trim(), lonRaw = $("#set-lon").value.trim();
    if ((latRaw === "") !== (lonRaw === "")) {
      this.markFieldError([latRaw === "" ? "#set-lat" : "#set-lon"],
        "Enter both latitude and longitude, or leave both empty");
      toast("Enter both latitude and longitude, or leave both empty");
      return;
    }
    var lat = latRaw === "" ? null : parseFloat(latRaw);
    var lon = lonRaw === "" ? null : parseFloat(lonRaw);
    var badLat = lat !== null && (isNaN(lat) || lat < -90 || lat > 90);
    var badLon = lon !== null && (isNaN(lon) || lon < -180 || lon > 180);
    if (badLat || badLon) {
      var bad = [];
      if (badLat) bad.push("#set-lat");
      if (badLon) bad.push("#set-lon");
      this.markFieldError(bad, "Please enter a valid latitude (-90..90) and longitude (-180..180)");
      toast("Please enter a valid latitude (-90..90) and longitude (-180..180)");
      return;
    }
    var nFrom = $("#set-night-from").value, nTo = $("#set-night-to").value;
    if (NightMode.minutes(nFrom) === null || NightMode.minutes(nTo) === null) {
      this.markFieldError(["#set-night-from", "#set-night-to"],
        "Night mode needs two times of day, like 20:00 and 06:00");
      toast("Night mode needs two times of day, like 20:00 and 06:00");
      return;
    }
    this.clearFieldErrors();
    s.nightOn = this.segValue("#set-night") !== "0";
    s.nightFrom = nFrom;
    s.nightTo = nTo;
    s.nightIdle = parseInt(this.segValue("#set-nidle") || "5", 10);
    s.lat = lat === null ? null : Math.round(lat * 10000) / 10000;
    s.lon = lon === null ? null : Math.round(lon * 10000) / 10000;
    s.label = $("#set-label").value.trim();
    s.timeFmt = this.segValue("#set-fmt") || "auto";
    /* the fallback matches the Store default ("imperial", app.js Store
       settings): a segment that fails to mark must not silently flip
       every temperature and wind readout to the other system (U17b) */
    s.units = this.segValue("#set-units") || "imperial";
    s.glassTint = this.segValue("#set-glass") || "clear";
    s.lite = this.segValue("#set-lite") === "lite";
    s.splitInterval = parseInt(this.segValue("#set-rot") || "20", 10);
    if (isNaN(s.splitInterval)) s.splitInterval = 20;
    s.textSize = parseInt(this.segValue("#set-text") || "0", 10);
    if (isNaN(s.textSize)) s.textSize = 0;
    var nsObj = {};
    $$("#set-news .chip").forEach(function (b) {
      nsObj[b.getAttribute("data-v")] = b.classList.contains("on");
    });
    s.newsSources = nsObj;
    s.calendarUrl = $("#set-cal").value.trim();
    if (s.calendarUrl !== calBefore) {
      Calendar.data = null; Calendar.lastFetch = 0;
      /* the old URL's cache is orphaned the moment the URL changes —
         nothing reads it again, and a kiosk that rotates feeds five
         times over its life would otherwise squat five feeds' worth
         of events in localStorage forever */
      if (calBefore) Store.drop("calendar:" + calBefore);
      /* and the new URL gets one probe with one honest word back: the
         save used to say "Settings saved" for a typo'd URL that would
         then show no events forever, indistinguishable from silence */
      Calendar.announce = true;
      Calendar.refresh(false);
    }
    Store.save();
    this.closeSettings();
    this.updateLocLabel();
    toast("Settings saved");

    /* react to the change — KEEP IN STEP with App.afterLocationChange():
       a step added to one and not the other silently misses form saves
       (or chip switches). Deliberate differences are commented at both. */
    document.documentElement.classList.toggle("lite", s.lite);
    /* the text-size step is showcase-only and location-free (unlike the
       steps below): it lands now, so the showcase re-render further down
       measures the sizes it will keep */
    ShowcaseView.applyTextSize();
    /* lite parks the rain canvas; leaving lite re-syncs it to the weather */
    if (s.lite) Rain.setOn(false);
    else Rain.sync(WeatherView.data || (Store.getCachedL("weather") || {}).d);
    NightMode.check();           /* the new window / idle limit take effect now */
    NightMode.schedule();
    ClockView.updateSkyDependents(true);
    /* the big clock and the tab title carry the format: re-render now
       instead of leaving the old one on screen until the minute
       boundary (the showcase clock re-renders below when it's up) */
    clockTick();
    /* a fetch in flight for the pre-save location must not land under
       the post-save cache keys (see afterLocationChange) */
    WeatherView.gen++; AirQuality.gen++;
    WeatherView.data = null;
    WeatherView.lastFetch = 0;
    UVSheet.closeIfOpen();   /* same step as afterLocationChange: the open
                                sheet predates the save (fmt, place, units,
                                …) — the temp bands read the unit too */
    TempSheet.closeIfOpen();
    RainSheet.closeIfOpen();
    /* same reset for the air chip: a new location means a new number,
       and a stale one is worse than a missing one */
    AirQuality.data = null;
    AirQuality.lastFetch = 0;
    AirQuality.refresh(false);
    if (this.current === "weather") WeatherView.show();
    if (this.current === "showcase") {
      ShowcaseView.renderClock(true);
      ShowcaseView.renderWeather();   /* re-reads weather for the new location */
      ShowcaseView.renderSlide();
      ShowcaseView.startTimers();
    }
    NewsView.lastFetch = 0;
    NewsView.loadFromCache();
    NewsView.refresh(this.current === "news" || this.current === "showcase");
    RadarView.frames = [];
    RadarView.layers = [];
    RadarView._covBad = 0;   /* a fresh place's map earns a fresh coverage verdict */
    if (RadarView.onScreen()) RadarView.show();
  },

  useGPS: function () {
    var self = this;
    if (!navigator.geolocation) {
      toast("Geolocation is not available in this browser — enter coordinates manually.");
      return;
    }
    toast("Finding your location…", 8000);
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        $("#set-lat").value = Math.round(pos.coords.latitude * 10000) / 10000;
        $("#set-lon").value = Math.round(pos.coords.longitude * 10000) / 10000;
        if (!$("#set-label").value) $("#set-label").value = "My location";
        toast("Location found — press Save");
      },
      function (err) {
        toast("Couldn't get your location (" + (err.message || "denied") + ") — enter it manually.");
      },
      { timeout: 10000, maximumAge: 300000 }
    );
  },

  updateLocLabel: function () {
    var s = Store.settings;
    var el = $("#loc-label");
    if (s.lat !== null) el.textContent = s.label || (s.lat.toFixed(2) + ", " + s.lon.toFixed(2));
    else el.textContent = "Set location";
  },

  /* ---- saved places ---- */
  renderPlaces: function () {
    /* corrupted storage must not make Settings unreachable: this runs
       inside openSettings, before the modal is even shown */
    var pl = Array.isArray(Store.settings.places) ? Store.settings.places : [];
    var html = "", i;
    for (i = 0; i < pl.length; i++) {
      var act = pl[i].lat === Store.settings.lat && pl[i].lon === Store.settings.lon;
      /* the switch chip and its remove × are sibling buttons now (A9):
         two real Tab stops, two accessible names — the old inline ×
         could only be pressed with a pointer, and it folded a stray "×"
         into the chip's name. The wrapper keeps the joined-pill look. */
      html += '<span class="place-chip">' +
        '<button class="chip' + (act ? " on" : "") + '" data-i="' + i + '"' +
        ' aria-label="' + (act ? esc(pl[i].label) + ", current location"
                               : "Switch to " + esc(pl[i].label)) + '">' +
        esc(pl[i].label) + "</button>" +
        '<button class="chip-x" data-x="' + i + '"' +
        ' aria-label="Remove ' + esc(pl[i].label) + '" title="Remove this place">×</button>' +
        "</span>";
    }
    html += '<button class="chip add" id="set-place-add">＋ save current</button>';
    $("#set-places").innerHTML = html;
  },

  /* U6's friction on the remove ×: the first press only arms it — the
     glyph swaps to "Remove?" and a short window opens; a second press
     inside the window deletes. Expiry (or the next renderPlaces) stands
     the armed chip back down, so a walked-away confirm never lingers. */
  armRemove: function (btn) {
    var self = this;
    $$("#set-places .chip-x.arm").forEach(function (b) { if (b !== btn) self.disarmRemove(b); });
    var pl = Store.settings.places, xi = parseInt(btn.getAttribute("data-x"), 10);
    var nm = (Array.isArray(pl) && pl[xi] && pl[xi].label) || "this place";
    btn.classList.add("arm");
    btn.textContent = "Remove?";
    btn.setAttribute("aria-label", "Confirm removal of " + nm);
    btn._armT = setTimeout(function () { self.disarmRemove(btn); }, 4000);
  },

  disarmRemove: function (btn) {
    if (!btn) return;
    clearTimeout(btn._armT);
    if (!btn.classList.contains("arm")) return;
    var pl = Store.settings.places, xi = parseInt(btn.getAttribute("data-x"), 10);
    var nm = (Array.isArray(pl) && pl[xi] && pl[xi].label) || "this place";
    btn.classList.remove("arm");
    btn.textContent = "×";
    btn.setAttribute("aria-label", "Remove " + nm);
  },

  addPlace: function () {
    var s = Store.settings;
    if (s.lat === null) { toast("Set a location first"); return; }
    if (!Array.isArray(s.places)) s.places = [];
    var key = Store.locKey(), i;
    for (i = 0; i < s.places.length; i++) if (placeKey(s.places[i]) === key) { this.renderPlaces(); return; }
    s.places.push({ label: s.label || (s.lat.toFixed(2) + ", " + s.lon.toFixed(2)), lat: s.lat, lon: s.lon });
    Store.save();
    this.renderPlaces();
    toast("Saved place");
  },

  switchPlace: function (i) {
    var p = (Store.settings.places || [])[i];
    if (!p) return;
    var s = Store.settings;
    s.lat = p.lat; s.lon = p.lon; s.label = p.label || "";
    Store.save();
    /* keep the open form honest about the new location */
    $("#set-lat").value = s.lat;
    $("#set-lon").value = s.lon;
    $("#set-label").value = s.label;
    this.renderPlaces();
    this.afterLocationChange();
    toast("Location: " + (p.label || "saved place"));
  },

  /* the reaction every location change needs, shared by saved-place
     switches: caches are per-place now, so only the live data and the
     visible surfaces need nudging.
     KEEP IN STEP with the reaction block in saveSettings — a step added
     to one and not the other silently misses chip switches (or form
     saves). The differences are deliberate and commented at both ends. */
  afterLocationChange: function () {
    this.updateLocLabel();
    /* invalidate any fetch still in flight for the old place: its
       response must not land under the new place's cache keys */
    WeatherView.gen++; AirQuality.gen++;
    WeatherView.data = null; WeatherView.lastFetch = 0;
    AirQuality.data = null; AirQuality.lastFetch = 0;
    UVSheet.closeIfOpen();   /* the open sheets would show the old place's day */
    TempSheet.closeIfOpen();
    RainSheet.closeIfOpen();
    Rain.sync(null);                  /* the old place's rain must not keep animating */
    AirQuality.refresh(false);
    /* the old place's official alerts must not linger on the clock:
       pick(null) clears the stamp mismatch (or keeps a cache that
       genuinely belongs to the new place); the derived list stays
       empty until the new place's weather lands */
    Alerts.list = Alerts.pick(null); Alerts.render();
    if (this.current === "weather") WeatherView.show();
    if (this.current === "showcase") {
      ShowcaseView.renderClock(true);
      ShowcaseView.renderWeather();   /* re-reads weather for the new location */
      ShowcaseView.renderSlide();
      ShowcaseView.startTimers();
    }
    ClockView.updateSkyDependents(true);
    RadarView.frames = [];
    RadarView.layers = [];
    RadarView._covBad = 0;   /* a fresh place's map earns a fresh coverage verdict */
    if (RadarView.onScreen()) RadarView.show();
  }
};

/* ================================================================
   BOOT
   ================================================================ */
function applyUrlParams() {
  var qp = new URLSearchParams(location.search);
  var s = Store.settings;
  var lat = parseFloat(qp.get("lat")), lon = parseFloat(qp.get("lon"));
  /* the same range check the settings form enforces: a typo'd
     provisioning URL (lat=9999) would otherwise poison the location-scoped
     cache keys, the NWS point query and the forecast URL until someone
     hand-fixes them */
  if (!isNaN(lat) && !isNaN(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) { s.lat = lat; s.lon = lon; }
  var label = qp.get("label"); if (label !== null) s.label = label;
  var fmt = qp.get("fmt"); if (fmt === "12" || fmt === "24") s.timeFmt = fmt;
  var units = qp.get("units"); if (units === "metric" || units === "imperial") s.units = units;
  var sunalt = parseFloat(qp.get("sunalt"));
  if (!isNaN(sunalt)) Sky.debugAlt = sunalt;
}

function ensureLocation() {
  if (Store.settings.lat !== null) return;
  /* one quiet geolocation attempt so first run works out of the box */
  if (!navigator.geolocation) {
    toast("Set your location in Settings for sun & weather");
    return;
  }
  navigator.geolocation.getCurrentPosition(
    function (pos) {
      Store.settings.lat = Math.round(pos.coords.latitude * 10000) / 10000;
      Store.settings.lon = Math.round(pos.coords.longitude * 10000) / 10000;
      if (!Store.settings.label) Store.settings.label = "My location";
      Store.save();
      App.updateLocLabel();
      ClockView.updateSkyDependents(true);
      WeatherView.refresh(true);
      AirQuality.refresh(true);
      toast("Using your device location");
    },
    function () {
      toast("Set your location in Settings for sun & weather", 5000);
    },
    { timeout: 8000, maximumAge: 600000 }
  );
}

/* The clock only changes when the minute changes, so instead of a 1 Hz
   timer rewriting the DOM (and the tab title) every second, a single
   timeout is aligned to each minute boundary. Nothing animates in JS —
   the only CSS animations left are the compositor-friendly sun pulse
   and view transitions. */
/* ================================================================
   CHROME — auto-hiding top bar + tab bar (kiosk style)
   Both bars surface on pointer/key activity and recede once the
   pointer goes idle; the content area reclaims their strips while
   they're gone, so a mounted dashboard runs edge-to-edge.
   ================================================================ */
var Chrome = {
  off: false, timer: null, idleMs: 2800, _pendWake: false,

  init: function () {
    var self = this;
    function apply(off) {
      if (self.off === off) return;
      self.off = off;
      document.body.classList.toggle("chrome-off", off);
      /* the showcase pager rides along: up while the chrome is, down with it */
      if (off) ShowcaseView.hideBar(); else ShowcaseView.showBar(2200);
    }
    function sleep() {
      self.timer = null;
      /* keep the bars up while a dialog is open — its controls live up there
         (the settings sheet, the food sheet, the go confirmation, the radar
         popup: the same ones kioskReload waits out before a self-refresh) */
      if ($("#modal-backdrop").classList.contains("show") ||
          $("#fs-backdrop").classList.contains("show") ||
          $("#go-backdrop").classList.contains("show") ||
          $("#rd-backdrop").classList.contains("show")) {
        self.timer = setTimeout(sleep, 1000);
        return;
      }
      /* the hub menu is a dialog too: recede it with the chrome rather
         than leave it floating over a bare screen */
      var pop = $("#hub-pop");
      if (pop && pop.classList.contains("show") && typeof HubMenu !== "undefined") HubMenu.close();
      apply(true);
    }
    function wake() {
      /* a touch that had to surface the chrome is a wake tap, not a
         choice: GoSheet's intercept reads this stamp and swallows any
         outbound link that rode along with it. The pending flag lets
         the touchend below re-stamp once, for a long press. */
      if (self.off) { self._wakeAt = Date.now(); self._pendWake = true; }
      else self._pendWake = false;   /* already up: nothing to protect */
      apply(false);
      clearTimeout(self.timer);
      self.timer = setTimeout(sleep, self.idleMs);
    }
    /* a finger held past the swallow window would otherwise expire it
       before the browser fires the click — a tap meant only as a wake
       ends up opening the dialog anyway. The touchend of the gesture
       that surfaced the chrome re-stamps the window once, so it is
       measured from the lift, never from a later deliberate tap. */
    window.addEventListener("touchend", function () {
      if (self._pendWake && self._wakeAt && Date.now() - self._wakeAt < 5000) {
        self._wakeAt = Date.now();
      }
      self._pendWake = false;
    }, { passive: true });
    window.addEventListener("mousemove", wake, { passive: true });
    window.addEventListener("touchstart", wake, { passive: true });
    window.addEventListener("keydown", wake);
    wake();
  }
};

/* A gesture that only surfaced the chrome is not a choice: activations
   inside this window are swallowed, so a tap-to-peek never opens
   anything. Every gated path reads this one stamp. */
function wokeRecently() {
  return Chrome._wakeAt && Date.now() - Chrome._wakeAt < 700;
}

/* ================================================================
   RAIN — subtle animated streaks over the scene while it's wet
   One fixed canvas, rAF only while raining (cancelled + cleared on
   dry spells), streak count scaled to the viewport. Ink is a
   mid-blue that reads on both night and day palettes.
   ================================================================ */
var Rain = {
  canvas: null, ctx: null, drops: [], raf: null, on: false,
  forced: false, last: 0, t: 0, wipe: true,
  reduced: false, ink: "168,196,255",
  wk: null, transferred: false, _w: 0, _h: 0,   /* worker-owned canvas, and the size it was last given */

  /* WMO codes for drizzle / rain / showers / thunderstorms */
  RAIN_CODES: [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99],

  /* The streaks below are the only work on this page that never stops while
     it is running: 39 short lines on a full-viewport canvas, ~85 ms of main
     thread per second for as long as it drizzles. So the canvas is handed to
     a worker and the frames are painted there, where they cannot steal time
     from the clock, the radar or a tap. Browsers without OffscreenCanvas —
     or a worker that refuses to start — keep the loop in this file; the
     picture is the same either way. */
  WORKER: [
    "var cv, ctx, drops = [], VW = 0, VH = 0, ink = \"168,196,255\";",
    "var t = 0, last = 0, wipe = true, on = false, hidden = false, timer = null;",
    "",
    "function inks() {",
    "  for (var i = 0; i < drops.length; i++)",
    "    drops[i].css = \"rgba(\" + ink + \",\" + drops[i].a.toFixed(2) + \")\";",
    "}",
    "",
    "function frame(dt) {",
    "  t += dt;",
    "  var i, d, r, w = VW, h = VH;",
    "  /* wipe last frame's streaks where they were, not the whole canvas */",
    "  if (wipe) { wipe = false; ctx.clearRect(0, 0, w, h); }",
    "  else for (i = 0; i < drops.length; i++) {",
    "    r = drops[i].r; if (r) ctx.clearRect(r[0], r[1], r[2] - r[0], r[3] - r[1]);",
    "  }",
    "  ctx.lineWidth = 1.1; ctx.lineCap = \"round\";",
    "  var gust = Math.sin(t * 0.6) * 26;   /* slow wind sway, px/s */",
    "  for (i = 0; i < drops.length; i++) {",
    "    d = drops[i];",
    "    var sway = Math.sin(t * 1.3 + d.ph) * 14;",
    "    d.y += d.sp * dt;",
    "    d.x += (gust + sway) * dt;",
    "    if (d.y - d.len > h) { d.y = -d.len - Math.random() * 40; d.x = Math.random() * w; }",
    "    if (d.x > w + 20) d.x -= w + 40; else if (d.x < -20) d.x += w + 40;",
    "    var x2 = d.x + d.len * (d.slant + gust * 0.002), y2 = d.y + d.len;",
    "    ctx.strokeStyle = d.css;",
    "    ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(x2, y2); ctx.stroke();",
    "    d.r = [Math.min(d.x, x2) - 3, Math.min(d.y, y2) - 3,",
    "           Math.max(d.x, x2) + 3, Math.max(d.y, y2) + 3];",
    "  }",
    "}",
    "",
    "function tick() {",
    "  timer = null;",
    "  if (!on || hidden) return;",
    "  var now = performance.now();",
    "  var dt = last ? Math.min((now - last) / 1000, 0.05) : 0.016;",
    "  last = now;",
    "  frame(dt);",
    "  timer = setTimeout(tick, 16);",
    "}",
    "",
    "function start() {",
    "  if (timer !== null || !on || hidden) return;",
    "  last = 0; wipe = true;",
    "  timer = setTimeout(tick, 16);",
    "}",
    "",
    "onmessage = function (e) {",
    "  var m = e.data;",
    "  if (m.type === \"init\") {",
    "    cv = m.c; ctx = cv.getContext(\"2d\"); ink = m.ink;",
    "  } else if (m.type === \"resize\") {",
    "    VW = m.vw; VH = m.vh; drops = m.drops; inks(); wipe = true;",
    "    cv.width = m.w; cv.height = m.h;",
    "    ctx.setTransform(m.dpr, 0, 0, m.dpr, 0, 0);",
    "  } else if (m.type === \"ink\") {",
    "    ink = m.v; inks();",
    "  } else if (m.type === \"on\") {",
    "    on = true; start();",
    "  } else if (m.type === \"off\") {",
    "    on = false;",
    "    if (timer !== null) { clearTimeout(timer); timer = null; }",
    "    ctx.clearRect(0, 0, VW, VH); wipe = true;",
    "  } else if (m.type === \"frame\") {",
    "    if (m.wipe) wipe = true;",
    "    frame(m.dt);",
    "  } else if (m.type === \"vis\") {",
    "    hidden = m.hidden;",
    "    if (hidden) { if (timer !== null) { clearTimeout(timer); timer = null; } }",
    "    else start();",
    "  }",
    "};"
  ].join("\n"),

  init: function () {
    this.reduced = !!(window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    this.canvas = $("#rain");
    this.startWorker();
    if (!this.wk && !this.transferred) this.ctx = this.canvas.getContext("2d");
    this.resize();
    var self = this;
    window.addEventListener("resize", function () { self.resize(); });
    /* a hidden page gets no frames from rAF; the worker has to be told too */
    document.addEventListener("visibilitychange", function () {
      if (self.wk) self.wk.postMessage({ type: "vis", hidden: document.hidden });
    });
    if (new URLSearchParams(location.search).get("rain") === "1") this.forced = true;
  },

  startWorker: function () {
    if (!this.canvas.transferControlToOffscreen || typeof Worker !== "function") return;
    var self = this;
    var wk;
    try {
      wk = new Worker(URL.createObjectURL(
        new Blob([this.WORKER], { type: "text/javascript" })));
    } catch (e) { return; }        /* nothing handed over yet: fall back cleanly */
    /* from here the canvas belongs to the worker; if it never starts, rain
       simply stays off rather than taking the rest of the page down */
    this.transferred = true;
    wk.onerror = function () { self.wk = null; };
    try {
      var off = this.canvas.transferControlToOffscreen();
      wk.postMessage({ type: "init", c: off, ink: this.ink }, [off]);
      this.wk = wk;
    } catch (e) { this.wk = null; }
  },

  resize: function () {
    if (this.transferred && !this.wk) return;   /* worker never started: nothing to size */
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.round(window.innerWidth * dpr), h = Math.round(window.innerHeight * dpr);
    /* the kiosk re-dispatches "resize" whenever its chrome moves; the canvas
       only needs a new backing store when the viewport really changed */
    if (this._w === w && this._h === h) return;
    this._w = w; this._h = h;
    this.wipe = true;                   /* resizing a canvas blanks it */
    if (this.wk) {
      if (!this.drops.length) this.seed();
      this.wk.postMessage({ type: "resize", vw: window.innerWidth, vh: window.innerHeight,
                            w: w, h: h, dpr: dpr, drops: this.drops });
      return;
    }
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!this.drops.length) this.seed();
  },

  seed: function () {
    var w = window.innerWidth, h = window.innerHeight;
    var n = Math.round(clamp((w * h) / 26000, 18, 70));
    this.drops = [];
    for (var i = 0; i < n; i++) {
      this.drops.push({
        x: Math.random() * w,
        y: Math.random() * h,
        len: 9 + Math.random() * 13,
        sp: 420 + Math.random() * 380,     /* fall speed, px/s */
        slant: 0.14 + Math.random() * 0.12,
        ph: Math.random() * Math.PI * 2,   /* gust phase offset */
        a: 0.10 + Math.random() * 0.13
      });
    }
  },

  /* called with fresh weather data; ?rain=1 forces it on for testing */
  sync: function (d) {
    var wet = this.forced;
    if (!wet && d && d.current) wet = this.RAIN_CODES.indexOf(d.current.weather_code) !== -1;
    this.setOn(wet);
  },

  setOn: function (on) {
    /* lite mode keeps the rain canvas parked: a full-viewport animated
       layer is exactly what an older tablet cannot afford */
    if (on && Store.settings.lite) on = false;
    if (on === this.on) return;
    if (this.transferred && !this.wk) return;
    this.on = on;
    document.body.classList.toggle("raining", on);
    if (this.wk) {
      if (!this.drops.length) this.seed();
      /* reduced motion gets the same one still frame: paint it, do not
         schedule the loop */
      if (on && this.reduced) { this.wk.postMessage({ type: "frame", dt: 0.016, wipe: true }); return; }
      this.wk.postMessage({ type: on ? "on" : "off" });
      return;
    }
    var self = this;
    if (on) {
      if (this.raf) return;
      this.last = 0;
      this.wipe = true;                 /* nothing drawn yet: start from blank */
      if (this.reduced) { this.draw(0.016); return; }   /* one static frame */
      this.raf = requestAnimationFrame(function (ts) { self.step(ts); });
    } else if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
      this.wipe = true;
      this.ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  },

  /* the sky repaints the streak ink as the sun moves; the worker keeps its
     own copy of the palette, so it has to be told when that changes */
  setInk: function (v) {
    this.ink = v;
    if (this.wk) this.wk.postMessage({ type: "ink", v: v });
  },

  step: function (ts) {
    var self = this;
    var dt = this.last ? Math.min((ts - this.last) / 1000, 0.05) : 0.016;
    this.last = ts;
    this.draw(dt);
    this.raf = requestAnimationFrame(function (t) { self.step(t); });
  },

  /* the streak ink follows the sky palette, so the per-drop rgba string is
     built once per palette instead of once per frame */
  inks: function () {
    if (this._ink === this.ink) return;
    this._ink = this.ink;
    for (var i = 0; i < this.drops.length; i++)
      this.drops[i].css = "rgba(" + this.ink + "," + this.drops[i].a.toFixed(2) + ")";
  },

  draw: function (dt) {
    this.t += dt;
    var ctx = this.ctx, w = window.innerWidth, h = window.innerHeight;
    this.inks();
    /* Wipe last frame's streaks where they were, rather than clearing and
       repainting the whole viewport: 39 small rectangles against a million
       pixels. A canvas that was resized (or just stopped) starts with a
       full clear, since its old streaks are already gone. */
    var i, d, r;
    if (this.wipe) {
      this.wipe = false;
      ctx.clearRect(0, 0, w, h);
    } else {
      for (i = 0; i < this.drops.length; i++) {
        r = this.drops[i].r;
        if (r) ctx.clearRect(r[0], r[1], r[2] - r[0], r[3] - r[1]);
      }
    }
    ctx.lineWidth = 1.1;
    ctx.lineCap = "round";
    var gust = Math.sin(this.t * 0.6) * 26;   /* slow wind sway, px/s */
    for (i = 0; i < this.drops.length; i++) {
      d = this.drops[i];
      var sway = Math.sin(this.t * 1.3 + d.ph) * 14;
      d.y += d.sp * dt;
      d.x += (gust + sway) * dt;
      if (d.y - d.len > h) { d.y = -d.len - Math.random() * 40; d.x = Math.random() * w; }
      if (d.x > w + 20) d.x -= w + 40; else if (d.x < -20) d.x += w + 40;
      var x2 = d.x + d.len * (d.slant + gust * 0.002), y2 = d.y + d.len;
      ctx.strokeStyle = d.css;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      d.r = [Math.min(d.x, x2) - 3, Math.min(d.y, y2) - 3,
             Math.max(d.x, x2) + 3, Math.max(d.y, y2) + 3];   /* the ink that frame drew */
    }
  }
};

var minuteTimer = null;

function clockTick() {
  try { ClockView.tick(); } catch (e) {}
  try { if (App.current === "showcase") ShowcaseView.renderClock(false); } catch (e) {}
}

/* A dialog left open is use — until it stops being use. Someone left
   Settings up overnight used to freeze the kiosk's self-refresh (the
   deferral loop had no cap) AND pin the chrome lit at full brightness
   until morning, because Chrome.sleep waits out every backdrop too.
   Ten idle minutes closes every floating surface at once: the kiosk
   picture returns, the refresh unblocks, and the next touch simply
   opens what it needs again. Same philosophy as Chrome.sleep — the
   screen belongs to whoever is holding it, and after ten quiet
   minutes nobody is. */
function closeOrphanedDialogs() {
  if (Date.now() - NightMode.lastActiveMs() < 10 * 60000) return;
  /* settings go through App's own close funnel when it has one: the
     a11y pass made closeSettings() the single path that releases the
     page's inert and restores focus, and a raw class removal here
     would leave the page inert behind a closed dialog. The fallback
     keeps this branch sound before that pass lands. */
  if (typeof App.closeSettings === "function") App.closeSettings();
  else $("#modal-backdrop").classList.remove("show");
  UVSheet.closeIfOpen();
  TempSheet.closeIfOpen();
  RainSheet.closeIfOpen();
  FoodSheet.close();
  GoSheet.close();
  RadarPopup.close();
}

function minuteTick() {
  clockTick();
  /* every step isolated: one failing view must not freeze the theme */
  try { NightMode.check(); } catch (e) {}
  try { closeOrphanedDialogs(); } catch (e) {}
  try { ClockView.updateSkyDependents(false); } catch (e) {}
  try { WeatherView.refresh(false); } catch (e) {}
  try { AirQuality.refresh(false); } catch (e) {}
  try { Calendar.refresh(false); } catch (e) {}
  try { Calendar.render(); } catch (e) {}
  try { NewsView.refresh(false); } catch (e) {}
  try { FoodView.refresh(false); } catch (e) {}
  scheduleNextMinute();
}

function scheduleNextMinute() {
  clearTimeout(minuteTimer);
  var n = new Date();
  minuteTimer = setTimeout(minuteTick, 60000 - (n.getSeconds() * 1000 + n.getMilliseconds()) + 60);
}

function boot() {
  Store.load();
  /* does this device actually persist? settled before the page makes
     any promise it can't keep (U15) — the answer rides the diagnostics
     line, and a blocked device gets one honest word at boot */
  Store.probe();
  Store.sweep();   /* and the 30-days-or-older caches go before they pile up */
  if (!Store.storageOk)
    toast("This device blocks site storage — settings and cached data won't survive a reload", 8000);
  /* one-time hygiene: the pre-saved-places single-location caches are
     orphaned by the @lat,lon keying (nothing reads the plain keys any
     more) — drop them instead of leaking quota on a kiosk that runs
     for months. Guarded like every other storage touch in the file:
     where storage access itself throws, hygiene must never outrank
     boot — an exception here would kill the page before a single
     view is initialised. */
  try {
    localStorage.removeItem("dash.cache.weather.v1");
    localStorage.removeItem("dash.cache.aq.v1");
  } catch (e) {}
  applyUrlParams();
  /* before first paint: lite mode must never flash the glass version */
  document.documentElement.classList.toggle("lite", Store.settings.lite);
  /* capability probe (must precede the first Sky.apply): an engine with
     no backdrop-filter — the older Silk on a Fire HD — gets html.nobf.
     The stylesheet flattens the blur token; Sky.apply thickens the fill
     alphas, which are inline styles no rule can reach. Unlike Lite,
     nothing else parks: starfield, rain and the sun's pulse stay. */
  var supportsBF = !!(window.CSS && CSS.supports) &&
    (CSS.supports("backdrop-filter", "blur(2px)") || CSS.supports("-webkit-backdrop-filter", "blur(2px)"));
  document.documentElement.classList.toggle("nobf", !supportsBF);
  /* swap [data-ic] placeholders for their inline SVG icons */
  $$("[data-ic]").forEach(function (el) { el.outerHTML = svgIcon(el.getAttribute("data-ic")); });
  Stars.init();
  Rain.init();
  ClockView.init();
  WeatherView.init();
  RadarView.init();
  NewsView.init();
  FoodView.init();
  ShowcaseView.init();
  /* the text-size attribute lands with the rest of the boot state, before
     the first paint — the showcase must never flash the base sizes */
  ShowcaseView.applyTextSize();
  FoodSheet.init();
  GoSheet.init();
  UVSheet.init();
  TempSheet.init();
  RainSheet.init();
  RadarPopup.init();
  NightMode.init();

  /* shared feeds re-render the showcase card the fresh data belongs to */
  WeatherView.onData = function () { if (App.current === "showcase") ShowcaseView.renderWeather(); };
  AirQuality.onData = function () {
    if (App.current === "weather") WeatherView.render();
    else if (App.current === "showcase") ShowcaseView.renderWeather();
  };
  NewsView.onData = function () { if (App.current === "showcase" && ShowcaseView.idx === 0) ShowcaseView.renderNews(); };
  FoodView.onData = function () { if (App.current === "showcase" && ShowcaseView.idx === 1) ShowcaseView.renderFood(); };
  /* the palette's ink flip (Sky.apply fires it): the two persistent
     surfaces bake band inks into their markup, so they re-render at the
     flip. Data-less states have nothing inked to fix — render() and
     renderWeather()'s guards cover them, and the feeds' onData paths
     above re-render with the new ink the moment data lands anyway. */
  Sky.onInkFlip = function () {
    if (App.current === "showcase") {
      if (WeatherView.data && WeatherView.data.current) ShowcaseView.renderWeather();
    } else if (App.current === "weather") {
      WeatherView.render();
    }
  };
  App.init();
  NightMode.schedule();   /* arm the idle deadline for the view we booted into */
  Chrome.init();
  Rain.sync(WeatherView.data);   /* cached weather may already be on screen */
  AirQuality.refresh(false);     /* the air chip loads with the first weather */
  Calendar.refresh(false);       /* and the calendar with its URL, if any */
  /* kiosk longevity: a fresh load every 4 hours clears slow leaks and
     picks up any published change. It waits out an open dialog or a hand
     on the glass, so a refresh lands when nobody is mid-read; a screen
     nobody has touched for two minutes refreshes immediately. */
  function kioskReload() {
    var editing = $("#modal-backdrop").classList.contains("show") ||
                  $("#fs-backdrop").classList.contains("show") ||
                  $("#go-sheet").classList.contains("show") ||
                  $("#uv-backdrop").classList.contains("show") ||
                  $("#temp-backdrop").classList.contains("show") ||
                  $("#rain-backdrop").classList.contains("show") ||
                  $("#rd-backdrop").classList.contains("show");
    var inUse = Date.now() - NightMode.lastActiveMs() < 120000;
    /* hidden is not a licence to reload: the old `document.hidden ||`
       arm short-circuited both gates below, so a tab that backgrounded
       (or a tablet whose screen slept — the documented Fire HD wake-lock
       loss) mid-edit reloaded on wake and ate the half-filled form.
       The hidden tab walks the same two gates now; a genuinely idle,
       dialog-free one still reloads on the next check. */
    if (!editing && !inUse) { location.reload(); return; }
    setTimeout(kioskReload, 60000);
  }
  setTimeout(kioskReload, 4 * 60 * 60 * 1000);
  App.updateLocLabel();
  Battery.init();
  ClockView.updateSkyDependents(true);
  clockTick();
  scheduleNextMinute();
  /* wake-from-sleep / tab-return: refresh the sky theme immediately, and
     catch up on any night-mode boundary the sleep walked us through */
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) { ClockView.updateSkyDependents(true); NightMode.check(); }
  });
  window.addEventListener("focus", function () { ClockView.updateSkyDependents(true); });
  ensureLocation();
  /* expose for debugging */
  window.Dash = { Store: Store, Astro: Astro, Sky: Sky, App: App, views: VIEWS, Chrome: Chrome, Rain: Rain,
                  Night: NightMode, News: NewsView, Food: FoodView, Weather: WeatherView, Showcase: ShowcaseView,
                  Alerts: Alerts, Go: GoSheet, Air: AirQuality, Radar: RadarView, Cal: Calendar, HubMenu: HubMenu,
                  UV: UV, UVSheet: UVSheet, HourToday: HourToday, FoodSheet: FoodSheet,
                  TempSheet: TempSheet, RainSheet: RainSheet, Wake: Wake,
                  RadarPopup: RadarPopup };
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

})();
