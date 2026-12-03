# Ratta web-chat extension (experimental)

MV3 Chrome/Firefox extension that captures **claude.ai** and **ChatGPT web** conversations
— cloud chat apps that leave no local transcript — and POSTs them as canonical Traces to a
Ratta hub `/ingest`.

Install (Chromium): load unpacked → select `extension/`. Open the popup, set **Hub URL**
(`http://HUB:8791`) and **Token**, then *Capture current chat* (or let it auto-capture every
15s when the conversation grows).

The DOM selectors in `content.js` are **best-effort and will drift** with site redesigns —
this is the fragile part. The trace shape mirrors `src/webchat.js` (the unit-tested
reference); keep them in sync. For a dependency-free fallback, the extension can also just
`window.__rattaExtract()` → you save the JSON → `ratta ingest webchat --from file.json`.
