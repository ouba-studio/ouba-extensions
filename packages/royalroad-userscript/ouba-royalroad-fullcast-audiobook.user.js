// ==UserScript==
// @name         Ouba Labs: Royal Road Full-Cast Audiobook Button
// @namespace    https://www.ouba.art/labs
// @version      1.0.0
// @description  Adds a 1-click "Listen Full-Cast (Free Local)" button to Royal Road chapter pages. Reads visible chapter dialogue locally and opens Ouba Labs' browser-local Kokoro-82M WebGPU Audiobook Studio (zero uploads).
// @author       Ouba Studio
// @license      MIT
// @homepageURL  https://www.ouba.art/tools/story-to-audiobook
// @supportURL   https://github.com/ouba-studio/ouba-extensions/issues
// @match        https://www.royalroad.com/fiction/*/chapter/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  const OUBA_ORIGIN = "https://www.ouba.art";
  const OUBA_STUDIO_URL = `${OUBA_ORIGIN}/tools/story-to-audiobook?from=royalroad-userscript`;
  const HANDOFF_CHANNEL = "ouba_handoff_v2";
  const BTN_ID = "ouba-rr-listen-btn";

  function extractRoyalRoadChapter() {
    const container = document.querySelector(".chapter-inner.chapter-content, .chapter-content");
    if (!container) return "";
    const blocks = Array.from(container.querySelectorAll("p, blockquote, h2, h3, li"));
    const lines = [];
    for (const el of blocks) {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
      const txt = (el.innerText || "").replace(/\s+/g, " ").trim();
      if (!txt) continue;
      // Skip invisible watermark notices injected by hidden CSS classes
      if (/stolen from royal road|unauthorized use/i.test(txt) && txt.length < 180) continue;
      lines.push(txt);
    }
    return lines.join("\n\n");
  }

  function readChapterTitle() {
    const fic = document.querySelector("h2.font-white a, .fic-header h2")?.textContent?.trim() || "";
    const chap = document.querySelector("h1.font-white, .fic-header h1")?.textContent?.trim() || document.title;
    return (fic && chap ? `${fic} - ${chap}` : chap || "Royal Road Chapter")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
  }

  function mountButton() {
    if (document.getElementById(BTN_ID)) return;
    const content = document.querySelector(".chapter-inner.chapter-content, .chapter-content");
    if (!content) return;

    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    btn.textContent = "Listen Full-Cast (Free Local)";
    btn.title = "Open this chapter locally in Ouba Labs Kokoro-82M multi-voice Audiobook Studio";
    Object.assign(btn.style, {
      display: "inline-flex",
      alignItems: "center",
      gap: "6px",
      margin: "8px 0 14px 0",
      padding: "8px 14px",
      borderRadius: "8px",
      border: "1px solid rgba(139, 92, 246, 0.45)",
      background: "linear-gradient(135deg, #1b1730 0%, #311d47 100%)",
      color: "#ffffff",
      fontSize: "13px",
      fontWeight: "600",
      cursor: "pointer",
    });

    btn.addEventListener("click", () => {
      const rawText = extractRoyalRoadChapter();
      if (!rawText || rawText.length < 30) return;

      const studioWin = window.open(OUBA_STUDIO_URL, "_blank");
      if (!studioWin) {
        btn.textContent = "Allow popups for Royal Road, click again";
        setTimeout(() => { btn.textContent = "Listen Full-Cast (Free Local)"; }, 3500);
        return;
      }

      const handoffId = `rr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const payload = {
        sourceTool: "royalroad-userscript",
        sourcePlatform: "Royal Road",
        title: readChapterTitle(),
        rawText: rawText.slice(0, 500000),
        createdAt: Date.now(),
      };

      let sent = false;
      let acked = false;
      btn.textContent = "Opening Ouba Labs Studio...";

      const cleanup = () => {
        clearInterval(timer);
        window.removeEventListener("message", onMsg);
      };

      const onMsg = (ev) => {
        if (ev.source !== studioWin || ev.origin !== OUBA_ORIGIN) return;
        const d = ev.data;
        if (!d || typeof d !== "object" || d.ch !== HANDOFF_CHANNEL) return;
        if (d.type === "ready" && !sent) {
          sent = true;
          studioWin.postMessage({ ch: HANDOFF_CHANNEL, type: "payload", id: handoffId, payload }, OUBA_ORIGIN);
        } else if (d.type === "ack" && d.id === handoffId) {
          acked = true;
          cleanup();
          btn.textContent = "Loaded in Ouba Labs!";
          setTimeout(() => { btn.textContent = "Listen Full-Cast (Free Local)"; }, 3500);
        }
      };

      window.addEventListener("message", onMsg);
      const timer = setInterval(() => {
        if (acked || studioWin.closed) { cleanup(); return; }
        try { studioWin.postMessage({ ch: HANDOFF_CHANNEL, type: "hello" }, OUBA_ORIGIN); } catch {}
      }, 350);

      setTimeout(() => {
        if (!acked) { cleanup(); btn.textContent = "Listen Full-Cast (Free Local)"; }
      }, 18000);
    });

    content.insertAdjacentElement("beforebegin", btn);
  }

  mountButton();
})();
