# Linh Web — text/DOM browsing for agents

Agents usually browse by screenshot: slow, token-heavy, blind to structure.
Linh Web reads pages the way the browser sees them — as structured text —
and acts by selector, with a human-controlled toggle (default OFF),
full command logging, and refusal of password fields and approval-like
buttons (Allow/Approve/Deny are always the human's to tap).

## Parts
- `extension/` — Chrome MV3 extension v0.4.0 (popup toggle, content extractor/actor)
- `bridge.py`, `web.py` — localhost bridge + CLI (binds 127.0.0.1 only).
  `web.py upload_file <path> [selector]` only reads files under
  `$LINH_WEB_UPLOAD_ROOT` (default: current directory); set that env var
  to the folder you want uploads allowed from.
- `docs/` — Open Agentic Web site: `agent-manifest.json`,
  `linh-web.network.json`, and an in-browser runtime (extractor + BYOK front agent)

## Demonstrated (2026-12-19/20)
Text/DOM extraction (title, headings, links, forms, article), navigate/click/
type/fill/submit by selector with safety refusals, WebSocket push with polling
fallback, ~8.5s Gemini round-trip in a real logged-in Chrome session.

## License
MIT

---
More tools & bundles by Lính Chí Cốt: https://chicotlinh.gumroad.com/ · SiteWatch pilot: https://chicotlinh.gumroad.com/l/tntxy

---

🐱 **Cat Dev** by Lính Chí Cốt · [Store](https://chicotlinh.gumroad.com/) · [GitHub](https://github.com/linhchicot)
