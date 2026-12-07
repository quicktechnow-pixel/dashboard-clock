# Dashboard Clock

A dashboard clock page, designed to run full-screen on a tablet.

## Use

Open the GitHub Pages URL on the tablet and add it to the home screen:

- **iOS Safari:** Share → Add to Home Screen
- **Android Chrome:** Menu → Add to Home screen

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
