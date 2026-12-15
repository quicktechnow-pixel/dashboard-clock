# Dashboard Clock

A dashboard clock page, designed to run full-screen on a tablet.

## Use

Open the GitHub Pages URL on the tablet and add it to the home screen:

- **iOS Safari:** Share → Add to Home Screen
- **Android Chrome:** Menu → Add to Home screen

## Navigation

The showcase is the home surface: the floating clock and the corner weather
card over the news/food carousel, edge to edge. The weather card speaks in
glyphs, numbers and colour — the condition rides its icon and wash, the
day's high/low, peak rain, UV and air ride tinted pills — with the words
living in tooltips and screen-reader labels. A small floating menu button
in the bottom-right corner — it appears with the auto-hiding chrome — opens
the sections: **Clock**, **Showcase**, **Weather**, **News**, **Food**.
Swiping (or the arrow keys) still pages between the sections, the clock
excepted. When a feed dies with nothing cached, the showcase's cards stop
shimmering and say so — "News feeds unavailable · retrying", the weather
card's "Weather unavailable", the food card's offline suggestion — the
same honesty the full views have always carried, and the minute tick's
retries bring the real thing back without a touch. The clock is the
night/idle surface: night mode parks the screen
on it after a spell without a touch, and the first touch hands it back —
but the menu opens it any time of day, not just at night. The story card
carries the feed's own description when it has one — a GitHub repo's
summary between headline and byline — and nothing on the showcase renders
smaller than the card's smallest line: the page is read at arm's length.

## Night mode

Inside the window in Settings ▸ **Night mode** (default **20:00 → 06:00**, on
by default; a span may cross midnight), the screen follows hands instead of a
schedule: after **Idle → clock after** minutes without a touch (2/5/10/30), the
clock takes the screen, and the first touch hands it back.

- No boundary ever yanks a page mid-use — and a dialog counts as use: the
  radar loop mid-watch, an open day sheet, a settings form being filled
  all hold the clock off until they close. The idle mark survives reloads:
  a self-refresh in the middle of use resumes the same clock instead of
  booting you off the showcase.
- Rotating content counts as a screen someone set down to watch: while
  the showcase is cycling its cards, parking waits twice the idle limit —
  the clock never lands mid-headline on a reader who is still glancing.
- A view change takes the floating sheets down with it — the radar popup
  always did; the day, food and confirmation sheets now follow — so no
  boundary ever orphans one over the surface it lands on.
- A page parked on weather, news or food is never pulled away.
- Turn it **Off** to leave the view to whoever is holding the tablet.

## Keeping the screen on

A dashboard nobody is touching still has to be readable from across the
room, so the page asks the browser for a screen wake lock — and then defends
the ask, because a lock is a promise the OS can take back (battery saver, a
screen cycle the page never saw) and some engines don't offer one at all:
the older Silk on a Fire HD among them. The guardian re-holds after every
loss on a backoff ladder (5s → 15s → 60s → every 5min), and when it cannot
hold — no API, or three straight failures — it says so once: a toast at the
screen and a line in Settings ▸ diagnostics naming the tablet's own
display-sleep setting, because the fix lives there and not in this page.

On a Fire HD, raise **Settings ▸ Display ▸ Sleep** to the longest option the
tablet offers. The lock is only as good as the browser behind it: a current
Chrome holds one; an older Silk may offer none, and then the page tells you
so rather than sitting dark and quiet on the counter.

## Leaving the dashboard

Stray taps never fling the kiosk at another site: every outbound link (a story
card, the radar source, a news row) is intercepted and answered with a
confirmation sheet — open it, or stay. The page also refreshes itself every
four hours, but only when nobody has touched the screen for two minutes and no
dialog is open — a backgrounded tab walks the same gates, so waking a
half-filled Settings form doesn't reload it away. And a dialog left open
through ten idle minutes isn't held hostage: it closes, because the kiosk
picture (and the self-refresh) matters more than a sheet nobody is holding.

## Severe weather alerts

When severe weather is present it shows as a glance strip under the date on
the clock and as a line in the showcase's weather card: the worst alert's
glyph, tinted by severity, plus a count when there is more than one. The
strips carry no words — the alert names live in their labels and as cards at
the top of the weather view. Tap either strip to jump to the weather view.
Where the US National Weather Service covers the location (`api.weather.gov`), its
live alerts are shown with an NWS tag; everywhere else, warning-grade
conditions (thunderstorm, ice, heavy snow or rain, storm-force gusts,
extreme heat or cold) are derived from the Open-Meteo forecast and labelled
as a heads-up. Both are cached like the rest of the weather.

An official list older than two hours is *unconfirmed*: the strips only
ever show what the network confirms now, and past the horizon the derived
heads-ups take over. A severe alert that went unconfirmed keeps a muted,
dashed "Unconfirmed alert" card in the weather view — present, honest
about its age, never promoted to a strip.

## Freshness

Every feed's last-good copy is cached per location, so a kiosk that boots
into a dead network shows the weather it last knew instead of going blank
— but it says so: the weather meta reads "Cached · 26h ago", and past a
six-hour horizon the word becomes "Stale". Air quality holds a shorter
two-hour rope (a stale AQI chip is decoration, and a lie dressed as data);
official alerts hold the same two hours (above). Age is written as age —
relative words, never a bare clock time that could be read as tonight's.
Timezone policy for stamps: one clock, the location's — the hour strip,
the sheets and the radar's frame stamps all read it, never the device's,
so a tablet with a stale clock can't show the front in two time zones at
once. And a stamp that isn't today carries its date ("Dec 12, 11:30 PM"):
the radar loop's nowcast tail reaches into tomorrow, where a bare time is
a coin flip.

Storage tells the truth too. A device that blocks site storage — private
mode, a full quota after months of feeds — gets one toast at boot and a
line in Settings ▸ diagnostics, instead of quietly becoming amnesiac.
Cache records older than thirty days evict themselves at boot: a kiosk
that runs for months shouldn't hoard every place it ever visited.

## Air quality

The weather view carries a **US AQI** chip — Open-Meteo's keyless
air-quality API (the CAMS global model), tinted by EPA band — and when
the air crosses **100** the showcase card grows a tinted pill for it,
the way a severe-weather alert shows only when there is something to
say. A region the model doesn't cover simply means no chip; the rest of
the dashboard never misses it.

## UV index

The weather view's **UV** chip and the showcase card's UV pill both show
today's peak, tinted by WHO band (Low → Extreme). Tap either and a sheet
draws the whole day: one bar per hour in its band's colour, a tick on the
hour it is now, the peak called out above its bar, and the band's
sun-protection advice underneath. The arrows beside the title — or the
arrow keys — page the curve through the coming days, and the title always
names the day on show with its date and place in the week. The hourly
curve rides the same Open-Meteo forecast the rest of the weather uses —
no extra call — and a cache written before the column existed gets the
peak and a note instead of an empty chart.

## The week, day by day

The weather view's hour strip is not stuck on today: the arrows flanking
its title step through the seven days the forecast carries, the title
always names the day on show ("Tomorrow · Dec 18"), and tapping a card
under **Next days** jumps the strip to that day — the selected day wears
the ring.

## Temperature & rain detail

The temperature is a door on both surfaces, and the showcase card grows a
rain pill to go with it. Every door wears a small corner chevron — on a
touch tablet the cursor and the tooltip never render, so the eyes get
the sentence the labels already say:

- **Temperature** — the weather view's hero temperature (with its
  feels-like, high and low chips) and the showcase card's temperature
  block open a sheet that draws the whole day: one bar per hour tinted by
  comfort band (Freezing → Hot), a tick on the hour it is now, the high
  called out above its bar, and the band's what-to-wear advice underneath.
  Below-freezing hours hang their bars under a dashed 0° line, so a frosty
  morning reads as ice at a glance. The card's block keeps its place and
  size — a step bigger than before, because it is still the read from
  across the room.
- **Rain** — the showcase card's rain pill (today's peak chance,
  band-tinted Dry → Wet, same recipe as the UV pill) and the weather
  view's Rain chip open a sheet with one bar per hour's chance on a fixed
  0–100 scale — so a 30% day never draws as tall as a 90% one — the hour
  the day's peak lands called out, and the band's umbrella advice
  underneath.

Both sheets ride the same Open-Meteo forecast the UV curve uses — no
extra call — and a cache written before the columns existed gets the
headline number and a note instead of an empty chart. A location or unit
change closes an open sheet, the same step the UV sheet takes.

## Saved places

Settings ▸ **Saved places** keeps a few locations side by side: **＋ save
current** stores the one you're at, tapping a chip switches to it (weather,
air and the radar follow it; news and food are place-independent), and the
**×** removes a place. Each place keeps its own cached weather and air
data, so switching back is instant even offline.

A first run whose browser denies geolocation gets doors, not prose: the
no-location weather view and the showcase's weather card each carry an
**Open Settings** button, because the toast that says "set your location"
used to point at chips that hide with the chrome seconds later.

## Calendar

Settings ▸ **Calendar feed** takes an ICS URL (opt-in, off by default) and
puts the next three events on the clock — timed as times on the tablet's
clock, all-day as Today / Tomorrow / weekday. The URL is fetched through
the allorigins CORS proxy like the RSS feeds, so treat it like a password:
the proxy sees it and free proxies may log it. Parsing is deliberately
minimal: VEVENTs, summaries, locations, and the two DTSTART shapes feeds
actually use. Recurrence is not expanded — a repeating event shows only
while its listed start is still upcoming.

The feed answers for itself: Settings ▸ feed health carries a `cal` cell
(`cal 2h ago ✗2`, or `cal off` while none is set), saving a *changed* URL
probes it once and toasts the outcome ("Calendar feed: 12 events" /
"Couldn't reach that URL — saved anyway; the clock will keep retrying"),
and changing the URL deletes the old one's cache instead of leaving it to
squat in storage. A dead subscription shows as a ✗, never as a calendar
that has quietly stopped existing.

## Adding a news feed

The news view's sources live in code, not in Settings — the Settings sheet
only toggles which of them are on. Adding one is three small edits in
`app.js` and one chip in `index.html`:

1. **`NEWS_SOURCES`** — give the source a key and a fetcher. An RSS 2.0
   feed goes through the shared helper:

   ```js
   mysite: { name: "My Site",
             fetch: function (n) { return fetchRSS("https://example.com/feed.xml", n); } },
   ```

   `fetchRSS` pulls the XML through the allorigins CORS proxy — the same
   proxy the calendar feed rides — reads the `<item>` elements and
   normalizes them to the shape the cards render: title, link, publish
   time, best-effort thumbnail. It reads RSS 2.0 only; an Atom feed's
   `<entry>` elements parse to nothing and the source comes back empty.
2. **`NEWS_ORDER` and `NEWS_CAPS`** — the key joins the interleave order
   (the merged list alternates sources round-robin) with a cap on how
   many items one fetch takes from it.
3. **`Store.settings.newsSources`** — add the key with `true` so the
   source ships on. The sheet reads a missing toggle as on, so saved
   installs arrive with the new source enabled too.
4. **`index.html`** — a chip in the Settings sheet's news row, its
   `data-v` the key: `<button class="chip" data-v="mysite">My Site</button>`.
   The sheet marks chips from the saved toggles and writes them back on
   save; nothing else binds to the key.

Whatever the source, items older than two days don't reach the page: the
shared gate (`newsFresh`) drops anything published before
`NEWS_FRESH_SECS` ago — and anything whose feed carries no usable publish
time at all, since an item that can't be dated can't prove it's fresh.
The GitHub search window is narrowed to match, so the trending source
doesn't spend its fetch on repos the gate would drop.

Whatever a feed carries, its links pass the kiosk's one-scheme gate —
http and https only — so a feed can never put a `javascript:` link on
the wall.

## Text size

Settings ▸ **Showcase text size** steps the showcase's type for viewers who
need more than arm's length: **Large** (×1.15) and **Larger** (×1.30) over the
floor every glanceable line already keeps. The steps only raise sizes, and
on short stages the story title and kicker hold a single line so the
stepped body never climbs under the clock slab.

## Units & time format

Two Settings lines, both read live across the dashboard the moment they
are saved:

- **Units** — °C · km/h or °F · mph. Temperature and wind carry the
  choice everywhere they are read — the showcase card, the weather
  view's hero and chips, the day sheets — and so do the thresholds
  behind them: the comfort bands' freezing and hot lines and the wind
  band that arms the wind advisory are written per unit, so a metric
  dashboard never reads an imperial freeze. Rain is a chance, not a
  depth, and stays a percentage either way.
- **Time format** — Auto, 12-hour or 24-hour. Auto follows the
  tablet's own locale — the same hour12 the system clock reads — and
  the fixed choices override it. The clock's big face, the hour labels
  on the UV, temperature and rain sheets, and the radar popup's frame
  stamp all take this one setting.

## Performance

Settings ▸ **Performance ▸ Lite** is for older tablets: it drops the glass
blur, the rain overlay and the sun pulse, and walks the radar loop slower.
The starfield stays — it is a static canvas with no per-frame cost, and the
stars over the night clock are the look Lite must not cost. Everything still
works — only the per-frame compositor effects go. The radar itself keeps its
memory in check everywhere: an OpenStreetMap basemap plus at most three
frames of 256px tiles are ever loaded, whatever the loop length.

Every popup surface — the day sheets, the link confirmation, Settings,
the toast and the hub menu — fills with a denser cut of the same glass
recipe than the ambient panels, so a dimmed backdrop or the showcase's
dark bottom band never shows through as noise under the popup's own
text. Lite flattens that fill like the rest (the blur goes with it) but
keeps it dense for the same reason.

## Radar

The precipitation radar — RainViewer frames over an OpenStreetMap
basemap — lives in a full-screen popup: the weather view's **Radar**
button and the showcase card's radar pill both open it at viewport
size, over a dimmed dashboard; the backdrop, the deck's × or Escape
close it, and paging to another view takes it down. Every frame the
service publishes (about two hours of past, plus the nowcast when it
has one) crossfades in a loop the moment the map opens; the timeline in
the bottom deck scrubs or pauses it and the stamp reads out the minute
on screen. The map takes a drag to pan, a tap to glide to that point,
and a pinch, a wheel or the buttons to zoom.

Failure answers honestly and interactively: a dead fetch with nothing
on screen carries a **Try again** button, not a passive line the visitor
has to know how to retry. The coverage verdict is a hypothesis until it
isn't — the first sweep that sees mostly-404 tiles says "No radar signal
here yet — checking…" and only firms up to a verdict when the next check
agrees; a clean sweep clears the question.

## Files

Three files, no build step, no dependencies, no third-party scripts or fonts:

| file | what's in it |
| --- | --- |
| `index.html` | the markup, plus the header comment that explains how to add a view |
| `styles.css` | every rule, including the glass recipe the sky repaints |
| `app.js` | the app: views, data fetchers, and the rain overlay's worker source |

Splitting the stylesheet and the script out of `index.html` means the browser
can keep them between visits on their own terms: editing the JS no longer costs
a re-download of the CSS, and vice versa. Everything is fetched once and then
served from cache.

## Debugging

`app.js` ends with a `window.Dash` handle, so the running page can be poked
from the console:

```js
Dash.Sky.apply(-18)      // preview the night palette
Dash.Rain.setOn(true)    // force the rain overlay on
Dash.App.show("weather") // jump to a view
```

URL parameters work too — see the comment at the top of `index.html`.

## Smoke test

`dev/smoke.mjs` is dev-only — the shipped page stays three files with no
dependencies. It serves the repo root itself, boots the page in headless
Chromium and asserts the things that break silently: view routing, the
keyboard guards, the rotation Off round-trip, the wake guardian's three ways
of losing the screen, and — when the network allows — the weather chips, the
UV, temperature and rain sheets and the radar scrubber.

    cd dev && npm install && npx playwright install chromium && npm run smoke

No bundled browser? It falls back to a system Chrome; set `SMOKE_CHROME`
to point at one explicitly.

`dev/measure-legibility.mjs` is the showcase's legibility gate: it boots the
page with every feed stubbed at the fetch and network layer, walks the
display in the states a visitor actually sees, and fails the run if any
visible text renders below the news card's smallest line — the radar's HUD
chips excepted, read at step-up distance — or a layout check reports
overflow or story text under the glass.

    cd dev && npm run legibility   (TEXT_SIZE=1|2 audits the text-size steps)
