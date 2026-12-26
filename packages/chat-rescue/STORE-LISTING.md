# Store Listing Copy — Ouba Chat Rescue & Export Viewer (v2.0.0)

- **Firefox AMO ID (v2 upgrade):** `chat-export-viewer@ouba.art` (`https://addons.mozilla.org/en-US/firefox/addon/ouba-chat-export-viewer/`)
- **Chrome Web Store ID (v2 upgrade):** `hfdhflpakmpaofadnfakbkgkebhojfje`
- **Microsoft Edge Add-ons ID (v2 upgrade):** `nehieicfacpajeebahaonhoapadijoho`
- **Opera Add-ons:** New submission (`dist/ouba-chat-rescue-opera-v2.0.0.zip`)

## Summary (<= 132 chars)
Rescue Character.AI, PolyBuzz, Talkie, Chai, Janitor AI & SpicyChat tabs locally. Export Markdown, Tavern V2 cards, or audio.

## Description
Back up and move your AI roleplay characters and conversations 100% locally in your browser — zero server uploads, zero external tracking, zero accounts required.

### What's new in v2.0.0
- **1-Click Live Tab Rescue:** Capture your open Character.AI, PolyBuzz, Talkie, Chai, Janitor AI, or SpicyChat conversation straight from the tab you already have open (works past logins and Cloudflare without waiting 3–4 weeks for an export email).
- **100% Offline Local Exports:** Save clean Markdown (`.md`) transcripts or universal SillyTavern / Tavern V2 `.json` character cards directly from the popup.
- **Direct Ouba Labs Handoff (`ouba_handoff_v2`):** Open rescued conversations locally inside Ouba's free AI Chat Importer (`ouba.art/tools/ai-chat-importer`) or Multi-Voice Audiobook Studio (`ouba.art/tools/story-to-audiobook`).

## Reviewer Permission Justification
- `activeTab` & `scripting`: Used strictly when the user clicks "Scan open tab" in the popup to read visible text from the active tab locally. No background scraping, no persistent host permissions on third-party sites.
- `storage`: Holds the temporary handoff payload locally in `chrome.storage.local` until the target `ouba.art/tools/*` tab confirms receipt via `ack`, then immediately deletes it.
- Content script on `https://ouba.art/tools/*` and `https://www.ouba.art/tools/*`: Relays the pending local handoff into Ouba Labs' page via same-origin `window.postMessage`.
- Zero remote code: 100% of JavaScript is bundled in this package; open-source MIT repository at https://github.com/ouba-studio/ouba-extensions.
