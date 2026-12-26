// ==UserScript==
// @name         Ouba Labs: AO3 Full-Cast Audiobook Button
// @namespace    https://www.ouba.art/labs
// @version      1.0.0
// @description  Adds a 1-click "Listen in Ouba Labs" button beside AO3's Download menu. Fetches the work's own official EPUB once in your browser and opens it locally in Ouba's free multi-voice Kokoro-82M Audiobook Studio (zero server uploads).
// @author       Ouba Studio
// @license      MIT
// @homepageURL  https://www.ouba.art/ao3-audiobook-maker
// @supportURL   https://github.com/ouba-studio/ouba-extensions/issues
// @match        https://archiveofourown.org/works/*
// @match        https://archiveofourown.org/collections/*/works/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  const OUBA_ORIGIN = "https://www.ouba.art";
  const OUBA_STUDIO_URL = `${OUBA_ORIGIN}/tools/story-to-audiobook?from=ao3-userscript`;
  const HANDOFF_CHANNEL = "ouba_handoff_v2";
  const BUTTON_ID = "ouba-ao3-listen-item";

  function findOfficialEpubUrl() {
    const link = document.querySelector(
      'li.download a[href*=".epub"], ul.expandable a[href*=".epub"], a[href*="/downloads/"][href*=".epub"]',
    );
    if (link && link.href) {
      return link.href;
    }
    const workMatch = window.location.pathname.match(/\/works\/(\d+)/);
    if (workMatch) {
      return `https://archiveofourown.org/downloads/${workMatch[1]}/ao3-work-${workMatch[1]}.epub`;
    }
    return null;
  }

  function readWorkTitle() {
    const heading = document.querySelector("h2.title.heading, .preface h2.title");
    return (heading ? heading.textContent : document.title || "AO3 Work")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
  }

  function extractVisibleChaptersFallback() {
    let chapterBodies = Array.from(
      document.querySelectorAll('#chapters .userstuff[role="article"]'),
    );
    if (chapterBodies.length === 0) {
      chapterBodies = Array.from(document.querySelectorAll("#chapters > .userstuff"));
    }
    return chapterBodies
      .map((el) => {
        const blocks = Array.from(el.querySelectorAll("p, blockquote, h2, h3, h4, li"))
          .filter((node) => !node.closest(".notes, .end.notes, .landmark"))
          .map((node) => (node.innerText || "").trim())
          .filter(Boolean);
        return blocks.length > 0 ? blocks.join("\n\n") : (el.innerText || "").trim();
      })
      .filter(Boolean)
      .join("\n\n---\n\n");
  }

  function isZipMagic(bytes) {
    if (!bytes || bytes.byteLength < 4) return false;
    const view = new Uint8Array(bytes, 0, 2);
    return view[0] === 0x50 && view[1] === 0x4b; // "PK"
  }

  function buildVisibleTextPayload(title) {
    const visibleText = extractVisibleChaptersFallback();
    if (!visibleText) return null;
    return {
      sourceTool: "ao3-userscript",
      sourcePlatform: "Archive of Our Own",
      title,
      rawText: visibleText.slice(0, 500000),
      createdAt: Date.now(),
    };
  }

  function mountListenButton() {
    if (document.getElementById(BUTTON_ID)) return;
    const actionsList = document.querySelector("ul.work.navigation.actions, ul.actions");
    const downloadLi = actionsList ? actionsList.querySelector("li.download") : null;
    if (!actionsList || !downloadLi) return;

    const li = document.createElement("li");
    li.id = BUTTON_ID;

    const btn = document.createElement("a");
    btn.href = OUBA_STUDIO_URL;
    btn.textContent = "Listen in Ouba Labs";
    btn.title = "Open this work locally in Ouba Labs' free multi-voice Audiobook Studio (zero uploads)";
    btn.setAttribute("role", "button");

    let busy = false;

    btn.addEventListener("click", async (event) => {
      event.preventDefault();
      if (busy) return;
      busy = true;

      const setLabel = (label) => {
        btn.textContent = label;
      };

      // Open the Studio tab SYNCHRONOUSLY inside the click gesture so slow EPUB fetches
      // never lose user-activation popup permission.
      const studioWin = window.open(OUBA_STUDIO_URL, "_blank");
      if (!studioWin) {
        setLabel("Allow popups for AO3, then click again");
        window.setTimeout(() => {
          busy = false;
          setLabel("Listen in Ouba Labs");
        }, 4000);
        return;
      }

      const title = readWorkTitle();
      const epubUrl = findOfficialEpubUrl();
      const handoffId = `ao3-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

      let studioReady = false;
      let readyPayload = null;
      let readyTransfer = [];
      let sent = false;
      let acked = false;

      const cleanup = () => {
        window.clearInterval(helloTimer);
        window.removeEventListener("message", onMessage);
      };

      const trySend = () => {
        if (!studioReady || !readyPayload || sent) return;
        sent = true;
        setLabel("Opening in Ouba Labs...");
        studioWin.postMessage(
          {
            ch: HANDOFF_CHANNEL,
            type: "payload",
            id: handoffId,
            payload: readyPayload,
          },
          OUBA_ORIGIN,
          readyTransfer,
        );
      };

      const onMessage = (msgEvent) => {
        if (msgEvent.source !== studioWin || msgEvent.origin !== OUBA_ORIGIN) return;
        const msg = msgEvent.data;
        if (!msg || typeof msg !== "object" || msg.ch !== HANDOFF_CHANNEL) return;

        if (msg.type === "ready") {
          studioReady = true;
          trySend();
        } else if (msg.type === "ack" && msg.id === handoffId) {
          acked = true;
          cleanup();
          setLabel(msg.ok ? "Opened in Ouba Labs!" : "Studio opened — try Download EPUB");
          window.setTimeout(() => {
            busy = false;
            setLabel("Listen in Ouba Labs");
          }, 3500);
        }
      };

      window.addEventListener("message", onMessage);
      const helloTimer = window.setInterval(() => {
        if (acked || studioWin.closed) {
          cleanup();
          return;
        }
        try {
          studioWin.postMessage({ ch: HANDOFF_CHANNEL, type: "hello" }, OUBA_ORIGIN);
        } catch {
          // Ignore transient errors while Studio tab navigates.
        }
      }, 350);

      // Fetch the official EPUB in its own try/catch so network failures or HTML error pages
      // cleanly fall through to the visible-chapter text fallback.
      if (epubUrl) {
        setLabel("Fetching official EPUB...");
        try {
          const response = await fetch(epubUrl, { credentials: "same-origin" });
          if (response.ok) {
            const bytes = await response.arrayBuffer();
            if (isZipMagic(bytes)) {
              const safeSlug =
                title
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-+|-+$/g, "")
                  .slice(0, 48) || "ao3-work";
              readyPayload = {
                sourceTool: "ao3-userscript",
                sourcePlatform: "Archive of Our Own",
                title,
                file: {
                  name: `${safeSlug}.epub`,
                  mime: "application/epub+zip",
                  bytes,
                },
                createdAt: Date.now(),
              };
              readyTransfer = [bytes];
            }
          }
        } catch {
          // Fall through cleanly to visible chapter prose fallback below.
        }
      }

      if (!readyPayload) {
        const textFallback = buildVisibleTextPayload(title);
        if (textFallback) {
          readyPayload = textFallback;
          readyTransfer = [];
        }
      }

      if (readyPayload) {
        trySend();
      } else {
        cleanup();
        setLabel("No text found — use AO3 Download");
        window.setTimeout(() => {
          busy = false;
          setLabel("Listen in Ouba Labs");
        }, 4000);
        return;
      }

      window.setTimeout(() => {
        if (!acked) {
          cleanup();
          busy = false;
          setLabel("Listen in Ouba Labs");
        }
      }, 20000);
    });

    li.appendChild(btn);
    downloadLi.insertAdjacentElement("afterend", li);
  }

  mountListenButton();
})();
