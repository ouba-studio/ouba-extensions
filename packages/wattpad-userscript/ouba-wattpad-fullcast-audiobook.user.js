// ==UserScript==
// @name         Ouba Labs: Wattpad Full-Cast Audiobook Button
// @namespace    https://www.ouba.art/labs
// @version      1.0.0
// @description  Adds a 1-click "Listen Full-Cast" button on Wattpad chapters. Reads visible chapter text locally in your browser and opens Ouba Labs' free multi-voice Kokoro-82M WebGPU Audiobook Studio (zero server uploads).
// @author       Ouba Studio
// @license      MIT
// @homepageURL  https://www.ouba.art/tools/story-to-audiobook
// @supportURL   https://github.com/ouba-studio/ouba-extensions/issues
// @match        https://www.wattpad.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  const OUBA_ORIGIN = "https://www.ouba.art";
  const OUBA_STUDIO_URL = `${OUBA_ORIGIN}/tools/story-to-audiobook?from=wattpad-userscript`;
  const HANDOFF_CHANNEL = "ouba_handoff_v2";
  const BTN_ID = "ouba-wattpad-listen-btn";

  function extractChapterText() {
    const nodes = Array.from(
      document.querySelectorAll('pre p[data-p-id], .panel-reading p, [data-testid="story-reading-content"] p, main article p'),
    );
    const seen = new Set();
    const lines = [];
    for (const el of nodes) {
      if (el.closest("header, footer, nav, aside, .comment, .comments")) continue;
      const clone = el.cloneNode(true);
      clone.querySelectorAll("button, span.comment-marker, .num-comment").forEach((n) => n.remove());
      const txt = (clone.innerText || clone.textContent || "").replace(/\s+/g, " ").trim();
      if (txt.length < 2 || seen.has(txt)) continue;
      seen.add(txt);
      lines.push(txt);
    }
    return lines.join("\n\n");
  }

  function readTitle() {
    const h = document.querySelector("h1, h2.h2, header h2");
    return (h ? h.textContent : document.title || "Wattpad Chapter")
      .replace(/\s+/g, " ")
      .replace(/\s*-\s*Wattpad\s*$/i, "")
      .trim()
      .slice(0, 140);
  }

  function handoffToStudio(btn) {
    const rawText = extractChapterText();
    if (!rawText || rawText.length < 40) {
      btn.textContent = "Scroll chapter into view first";
      setTimeout(() => { btn.textContent = "Listen Full-Cast"; }, 3000);
      return;
    }

    const studioWin = window.open(OUBA_STUDIO_URL, "_blank");
    if (!studioWin) {
      btn.textContent = "Allow popups, click again";
      setTimeout(() => { btn.textContent = "Listen Full-Cast"; }, 3500);
      return;
    }

    const handoffId = `wp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const payload = {
      sourceTool: "wattpad-userscript",
      sourcePlatform: "Wattpad",
      title: readTitle(),
      rawText: rawText.slice(0, 500000),
      createdAt: Date.now(),
    };

    let sent = false;
    let acked = false;
    btn.textContent = "Opening Studio...";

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
        setTimeout(() => { btn.textContent = "Listen Full-Cast"; }, 3500);
      }
    };

    window.addEventListener("message", onMsg);
    const timer = setInterval(() => {
      if (acked || studioWin.closed) { cleanup(); return; }
      try { studioWin.postMessage({ ch: HANDOFF_CHANNEL, type: "hello" }, OUBA_ORIGIN); } catch {}
    }, 350);

    setTimeout(() => {
      if (!acked) { cleanup(); btn.textContent = "Listen Full-Cast"; }
    }, 18000);
  }

  function mountIfChapter() {
    const isChapter = /^\/\d+-/.test(window.location.pathname) || !!document.querySelector('pre p[data-p-id], .panel-reading p');
    const existing = document.getElementById(BTN_ID);
    if (!isChapter) {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;

    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    btn.textContent = "Listen Full-Cast";
    btn.title = "Turn this Wattpad chapter into a free browser-local Kokoro-82M multi-voice audiobook in Ouba Labs";
    Object.assign(btn.style, {
      position: "fixed",
      right: "18px",
      bottom: "22px",
      zIndex: "2147483000",
      padding: "10px 16px",
      borderRadius: "999px",
      border: "1px solid rgba(255,255,255,0.22)",
      background: "linear-gradient(135deg, #1b1730 0%, #311d47 100%)",
      color: "#ffffff",
      fontFamily: "system-ui, -apple-system, sans-serif",
      fontSize: "13px",
      fontWeight: "600",
      cursor: "pointer",
      boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
    });
    btn.addEventListener("click", () => handoffToStudio(btn));
    document.body.appendChild(btn);
  }

  mountIfChapter();
  let lastPath = window.location.pathname;
  setInterval(() => {
    if (window.location.pathname !== lastPath) {
      lastPath = window.location.pathname;
      setTimeout(mountIfChapter, 900);
    } else if (!document.getElementById(BTN_ID)) {
      mountIfChapter();
    }
  }, 1500);
})();
