# Store Listing Copy — Ouba Full-Cast Audiobook Reader (v1.0.0)

- **Chrome Web Store:** New submission (`dist/ouba-audiobook-reader-chrome-v1.0.0.zip`) — uses native `side_panel`
- **Microsoft Edge Add-ons:** New submission (`dist/ouba-audiobook-reader-edge-v1.0.0.zip`) — uses native `side_panel`
- **Firefox Add-ons (AMO):** New submission (`dist/ouba-audiobook-reader-firefox-v1.0.0.xpi`, ID `audiobook-reader@ouba.art`) — uses native `sidebar_action`
- **Opera Add-ons:** New submission (`dist/ouba-audiobook-reader-opera-v1.0.0.zip`)

## Summary (<= 132 chars)
Turn any AO3 fic, Wattpad chapter, Royal Road story, or web article into a free multi-voice audiobook in your browser side panel.

## Description
Listen to web fiction, fanfiction, and articles with separate narrator and character voices — 100% free and 100% local in your browser side panel.

### Key Features
- **Instant Side-Panel Multi-Voice Reader:** Works cleanly on Archive of Our Own (AO3), Wattpad, Royal Road, FanFiction.net, Substack, and any web article.
- **Automatic Cast Splitting:** Separates narration and `*stage actions*` from quoted character dialogue automatically so every character speaks in a distinct voice.
- **1-Click Upgrade to Full Kokoro-82M Studio:** Hand the chapter straight into Ouba Labs' free local Audiobook Studio (`ouba.art/tools/story-to-audiobook`) for neural Kokoro-82M voices, 3-stem SFX/ambience/music mixing, custom pronunciation rules, and offline `.wav` export.
- **Zero Uploads, Zero Tracking:** Everything runs locally on your device. No accounts, no word limits, no cloud scraping.

## Reviewer Permission Justification
- `activeTab` & `scripting`: Executes a local DOM text extractor strictly when the user clicks "Read this tab". No persistent third-party host permissions.
- `sidePanel` (Chrome/Edge) / `sidebar_action` (Firefox): Displays the interactive multi-voice chapter script beside the page you are reading.
- `storage` & content script on `https://ouba.art/tools/*` and `https://www.ouba.art/tools/*`: Temporarily stages the chapter for 1-click handoff to Ouba Audiobook Studio and deletes it immediately upon `{ type: "ack", ok: true }`.
- Zero remote code: 100% locally bundled open-source MIT code at https://github.com/ouba-studio/ouba-extensions.
