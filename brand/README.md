# Ratta brand

- `icon.svg` — master app icon (amber→rust squircle + the retriever rat + sparkles). Edit colours here.
- `mark.svg` — the rat mark on a transparent background (for docs/emboss).
- `ratta-<size>.png` — opaque app/web set: 16 · 32 · 48 · 64 · 128 · 180 · 256 · 512 · 1024.
- `ratta-mark-<size>.png` — transparent renders.

The hub serves `brand/ratta-128.png` at `/icon.png` + `/favicon.ico` (unauthenticated).
The MV3 extension uses `extension/icons/{16,48,128}.png`.

For macOS, build an `.icns`:
```
mkdir ratta.iconset
cp ratta-16.png   ratta.iconset/icon_16x16.png
cp ratta-32.png   ratta.iconset/icon_16x16@2x.png
cp ratta-32.png   ratta.iconset/icon_32x32.png
cp ratta-64.png   ratta.iconset/icon_32x32@2x.png
cp ratta-128.png  ratta.iconset/icon_128x128.png
cp ratta-256.png  ratta.iconset/icon_128x128@2x.png
cp ratta-256.png  ratta.iconset/icon_256x256.png
cp ratta-512.png  ratta.iconset/icon_256x256@2x.png
cp ratta-512.png  ratta.iconset/icon_512x512.png
cp ratta-1024.png ratta.iconset/icon_512x512@2x.png
iconutil -c icns ratta.iconset -o ratta.icns
```

## Using these on GitHub (upload via the web UI — not settable via API)
- **Social preview (shows as the repo card image):** repo → *Settings → General → Social preview* → upload `ratta-banner-1280x640.png`. (Do this on **both** `ratta` and `ratta-labradorium`.)
- **The circle left of the repo name = the OWNER's avatar** (org `labradorium-hub` or your user) — GitHub has no per-repo header icon. To replace the "RV" monogram, set that org/user avatar: *Settings → Profile picture* → upload `ratta-square-400.png` (full-bleed square so the circle-crop is clean; the squircle PNGs would show corner gaps).
- **The rat logo in the README body** is already wired (`brand/ratta-128.png`).

Files: `ratta-banner-1280x640.png` (social card) · `ratta-square-400.png` + `icon-square.svg` (avatar, rx=0) · `banner.svg` (banner source).
