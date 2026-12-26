# Ouba Labs: AO3 Full-Cast Audiobook Userscript (Suite C)

Unminified MIT-licensed userscript for **Tampermonkey**, **Violentmonkey**, **Greasemonkey**, and **Userscripts (Safari iOS/macOS)** — ready for **GreasyFork** and **OpenUserJS**.

## What it does
- Adds a native-styled **Listen in Ouba Labs** button right beside AO3's **Download** menu on `/works/*` pages.
- On click, fetches the work's own official `.epub` once same-origin from `archiveofourown.org` (never crawls or hits any third-party server).
- Opens `https://www.ouba.art/tools/story-to-audiobook` and transfers the raw `.epub` bytes locally inside your browser using the audited `ouba_handoff_v2` protocol (targeting `https://www.ouba.art`, verified with `{ type: "ack" }`).
- Zero server uploads, zero logins, zero word limits.

## Links
- Live Audiobook Studio: https://www.ouba.art/tools/story-to-audiobook
- AO3 Audiobook Guide: https://www.ouba.art/ao3-audiobook-maker
- Ouba Labs Hub: https://www.ouba.art/labs
