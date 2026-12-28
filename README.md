# Ouba Extensions Suite (Ouba Labs)

Free, MIT-licensed, 100%-local browser extensions and userscripts by **Ouba Studio** ([ouba.art/labs](https://www.ouba.art/labs)).

Everything executes locally inside your browser with zero third-party servers, zero remote CDN code, zero accounts, and minimal permissions (`activeTab`, `scripting`, `storage`).

---

## Packages

### 1. AO3 Full-Cast Audiobook Userscript (`packages/ao3-userscript`)
- **Install Live (GreasyFork):** https://greasyfork.org/en/scripts/613163-ouba-labs-ao3-full-cast-audiobook-button
- **File:** [`packages/ao3-userscript/ouba-ao3-fullcast-audiobook.user.js`](packages/ao3-userscript/ouba-ao3-fullcast-audiobook.user.js)
- **Works with:** Tampermonkey, Violentmonkey, Greasemonkey, Safari Userscripts (unminified MIT)
- **What it does:** Places a native **Listen in Ouba Labs** button next to AO3's **Download** menu, fetches the work's own official `.epub` once same-origin, and opens it locally in [Ouba Audiobook Studio](https://www.ouba.art/tools/story-to-audiobook) via `ouba_handoff_v2` (zero uploads).

### 2. Ouba Story & Chat Rescue v2.1.0 (`packages/chat-rescue`)
- **Install Live:** [Chrome Web Store](https://chromewebstore.google.com/detail/ouba-chat-export-viewer/hfdhflpakmpaofadnfakbkgkebhojfje) · [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/nehieicfacpajeebahaonhoapadijoho) · [Firefox Add-ons (AMO)](https://addons.mozilla.org/addon/ouba-chat-export-viewer/) · Opera Add-ons (in moderation)
- **What it does:** Captures open AO3, Wattpad, Emochi, Character.AI, PolyBuzz, Talkie, Chai, Janitor AI, and SpicyChat tabs past logins and Cloudflare without waiting 3–4 weeks for an export email. Exports clean Markdown (`.md`) and universal Tavern V2 `.json` cards offline inside the popup, or hands off locally (preserving ending cliffhangers up to 12,000 chars) to [Ouba Story & Chat Importer](https://www.ouba.art/tools/ai-chat-importer) and [Ouba Audiobook Studio](https://www.ouba.art/tools/story-to-audiobook).

### 3. Ouba Full-Cast Audiobook Reader v1.0.0 (`packages/audiobook-reader`)
- **Install Live:** [Chrome Web Store](https://chromewebstore.google.com/detail/ouba-full-cast-audiobook/lpglcpnaiegmpilocpopnoieglmcfnlb) · [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/efaijbhmigkcnmjckicgohgamkjjjgcl) · Firefox AMO & Opera Add-ons (in review)
- **What it does:** Side-panel multi-voice reader for Archive of Our Own (AO3), Wattpad, Royal Road, FanFiction.net, Substack, and web articles. Automatically splits narration from quoted character dialogue locally, plays instant multi-voice audio right beside the chapter, and upgrades in 1 click to [Ouba Audiobook Studio](https://www.ouba.art/tools/story-to-audiobook) for local Kokoro-82M neural voices, 3-stem SFX/ambience mixing, and downloadable `.wav` chapters.

---

## Architecture & Handoff Protocol (`ouba_handoff_v2`)

All three packages share one audited local messaging protocol (`shared/synced/handoff-protocol.ts`):
- Zero broad `<all_urls>` host permissions.
- Content script bridge runs strictly on `https://ouba.art/tools/*` and `https://www.ouba.art/tools/*`.
- Extension/userscript senders target `https://www.ouba.art` (never `*`) and delete local handoff buffers only after receiving `{ ch: "ouba_handoff_v2", type: "ack", id, ok: true }`.
- Zero remote CDN scripts (`esbuild` bundles all code locally for Chrome Web Store, Edge, Firefox AMO, and Opera compliance).

## Build & Verify Locally

```bash
npm install
npm run icons
npm run build   # outputs store-ready .zip, .xpi & .user.js in dist/
npm test        # validates manifests, zero remote code, and pure engines
```

## Ouba Labs Links
- **Ouba Labs Hub:** https://www.ouba.art/labs
- **Free Public-Domain Full-Cast Classics Library (60 EN + ES Books):** https://www.ouba.art/audiobooks
- **Multi-Voice Audiobook Studio:** https://www.ouba.art/tools/story-to-audiobook
- **AI Chat & Bot Importer:** https://www.ouba.art/tools/ai-chat-importer
- **Offline Chat Export Viewer:** https://www.ouba.art/tools/chat-export-viewer
- **For Indie Authors (Chapter-1 Trailer Studio & Embeds):** https://www.ouba.art/for-authors
- **AO3 Audiobook Guide:** https://www.ouba.art/ao3-audiobook-maker
- **Fandom Audiobook Discord Bot (MIT):** https://github.com/ouba-studio/ouba-audiobook-discord-bot
- **160+ Device & Format Audiobook Guides:** https://fanfic-audiobook-guides.vercel.app/
