# YouTube AI Disclosure Filter (Manifest V3)

Hides or fades/blurs YouTube videos and Shorts that carry YouTube's official **"Altered or synthetic content"** disclosure.

## How to Install in Chrome

1. Unzip this folder to a permanent location on your computer.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked** and select the unzipped `yt-ai-disclosure-filter` folder.

## How It Works

- **Cookie-free checks:** When a video card appears in your feed, search results, sidebar, or Shorts, the background service worker fetches the public watch page with `credentials: "omit"` (so it does not affect your watch history) and checks for YouTube's `howThisWasMadeSectionViewModel` / help-article `15447836` disclosure marker.
- **Local caching:** Verdicts are cached in `chrome.storage.local` for 7 days to keep scrolling fast.
- **Modes:** Click the extension icon to switch between **Hide videos completely** and **Fade & blur thumbnails**, or toggle individual YouTube surfaces.
