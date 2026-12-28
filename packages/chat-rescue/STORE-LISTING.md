# Store Listing Copy — Ouba Chat Rescue & Export Viewer (v2.1.0)

- **Chrome Web Store ID (Slot 1 update):** `hfdhflpakmpaofadnfakbkgkebhojfje` (`dist/ouba-chat-rescue-chrome-v2.1.0.zip`)
- **Firefox AMO ID (update):** `chat-export-viewer@ouba.art` (`https://addons.mozilla.org/en-US/firefox/addon/ouba-chat-export-viewer/`)
- **Microsoft Edge Add-ons ID (update):** `nehieicfacpajeebahaonhoapadijoho`
- **Opera Add-ons:** `dist/ouba-chat-rescue-opera-v2.1.0.zip`

## Chrome Web Store Summary (<= 132 chars, Yellow-Argon & Grey-Nickel safe)
Rescue & export Character.AI (.zip/.json), Tavern V2 (.png/.json), AO3 & Wattpad backups 100% locally. Zero uploads.

## Chrome Web Store Description (clean prose — zero brand-chain spam, zero mature/NSFW wording)
Save, back up, and move your interactive stories, fanfiction chapters, and AI character chats 100% locally in your browser — zero server uploads, zero external tracking, and zero accounts required.

### What's new in v2.1.0
- **1-Click Local Tab Capture:** Capture your open story chapters (AO3, Wattpad) or AI chat conversations (Character.AI, PolyBuzz, Chai, Talkie, Emochi) straight from the active tab you already have open, preserving titles, tags, and the ending scene.
- **Continue in Ouba:** Send captured stories or characters locally via `ouba_handoff_v2` to Ouba's free Story & Chat Importer (`ouba.art/tools/ai-chat-importer`) to play privately or edit and publish, or listen in the Multi-Voice Audiobook Studio (`ouba.art/tools/story-to-audiobook`).
- **100% Offline Portable Exports:** Download clean Markdown (`.md`) transcripts or universal SillyTavern / Tavern V2 `.json` character cards directly from the popup.

## Reviewer Permission Justification
- `activeTab` & `scripting`: Used strictly when the user clicks "Scan open tab" in the popup to read visible text from the active tab locally. No background scraping, no persistent host permissions on third-party sites.
- `storage`: Holds the temporary handoff payload locally in `chrome.storage.local` until the target `ouba.art/tools/*` tab confirms receipt via `ack`, then immediately deletes it.
- Content script on `https://ouba.art/tools/*` and `https://www.ouba.art/tools/*`: Relays the pending local handoff into Ouba Labs' page via same-origin `window.postMessage`.
- Zero remote code: 100% of JavaScript is bundled in this package; open-source MIT repository at https://github.com/ouba-studio/ouba-extensions.
