# Dashboard Clock

A dashboard clock page, designed to run full-screen on a tablet.

## Use

Open the GitHub Pages URL on the tablet and add it to the home screen:

- **iOS Safari:** Share → Add to Home Screen
- **Android Chrome:** Menu → Add to Home screen

## Night mode

The kiosk hands the screen to the clock in the evening and takes it back for
the showcase in the morning. Settings ▸ **Night mode** holds the two times
(default **20:00 → 06:00**, on by default); a span may cross midnight.

- At the first time the clock view takes over; at the second the showcase does.
- A tap that moves the screen by hand is left alone until the next boundary.
- A page parked on weather, news or food is never pulled away.
- Turn it **Off** to leave the view to whoever is holding the tablet.

Times are the tablet's own clock. The check runs on the minute, and again when
the page wakes from sleep, so a span walked through while asleep is caught up
on the next load or wake.

## Performance

Settings ▸ **Performance ▸ Lite** is for older tablets: it drops the glass
blur, the starfield, the rain overlay and the sun pulse, and shortens the
radar loop. Everything still works — only the compositor-heavy effects go.
The radar itself keeps its memory in check everywhere: a dark OSM/CARTO
basemap plus at most three frames of 256px tiles are ever loaded.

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
