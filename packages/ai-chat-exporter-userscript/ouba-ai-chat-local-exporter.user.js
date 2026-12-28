// ==UserScript==
// @name         Ouba Labs: Character.AI & PolyBuzz Local Markdown Exporter
// @namespace    https://www.ouba.art/labs
// @version      1.0.0
// @description  Adds a 1-click offline "Export Chat (.md)" button on Character.AI and PolyBuzz web chats. Saves visible messages locally to Markdown or opens them in Ouba Labs' zero-upload Chat Importer & EPUB Converter.
// @author       Ouba Studio
// @license      MIT
// @homepageURL  https://www.ouba.art/tools/ai-chat-importer
// @supportURL   https://github.com/ouba-studio/ouba-extensions/issues
// @match        https://character.ai/*
// @match        https://www.polybuzz.ai/*
// @match        https://polybuzz.ai/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  const OUBA_ORIGIN = "https://www.ouba.art";
  const OUBA_IMPORTER_URL = `${OUBA_ORIGIN}/tools/ai-chat-importer?from=chat-userscript`;
  const HANDOFF_CHANNEL = "ouba_handoff_v2";
  const WRAP_ID = "ouba-chat-export-dock";

  function extractVisibleTurns() {
    const selectors = [
      '[data-testid*="message"]',
      '[class*="message-content"]',
      '[class*="chat-message"]',
      '[class*="swiper-slide-active"] p',
      'main article',
      'main [dir="auto"]',
    ];
    let nodes = [];
    for (const sel of selectors) {
      const found = Array.from(document.querySelectorAll(sel));
      if (found.length >= 2) { nodes = found; break; }
    }
    const seen = new Set();
    const turns = [];
    for (const el of nodes) {
      if (el.closest(`#${WRAP_ID}, nav, header, footer, textarea, form`)) continue;
      const txt = (el.innerText || "").replace(/\s+\n/g, "\n").trim();
      if (txt.length < 3 || seen.has(txt)) continue;
      seen.add(txt);
      turns.push(txt);
    }
    return turns;
  }

  function buildMarkdown(title, turns) {
    const header = `# ${title}\n\nExported locally on ${new Date().toISOString().slice(0, 10)} (zero server upload).\n\n---\n\n`;
    return header + turns.map((t, i) => `### Turn ${i + 1}\n\n${t}`).join("\n\n");
  }

  function downloadMarkdown(title, md) {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "chat-backup";
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function openInImporter(title, rawText, btn) {
    const win = window.open(OUBA_IMPORTER_URL, "_blank");
    if (!win) {
      btn.textContent = "Allow popups";
      setTimeout(() => { btn.textContent = "Open in Ouba Labs"; }, 3000);
      return;
    }
    const handoffId = `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const payload = {
      sourceTool: "chat-export-userscript",
      sourcePlatform: window.location.hostname,
      title,
      rawText: rawText.slice(0, 500000),
      createdAt: Date.now(),
    };
    let sent = false;
    let acked = false;
    btn.textContent = "Transferring...";
    const cleanup = () => { clearInterval(timer); window.removeEventListener("message", onMsg); };
    const onMsg = (ev) => {
      if (ev.source !== win || ev.origin !== OUBA_ORIGIN) return;
      const d = ev.data;
      if (!d || typeof d !== "object" || d.ch !== HANDOFF_CHANNEL) return;
      if (d.type === "ready" && !sent) {
        sent = true;
        win.postMessage({ ch: HANDOFF_CHANNEL, type: "payload", id: handoffId, payload }, OUBA_ORIGIN);
      } else if (d.type === "ack" && d.id === handoffId) {
        acked = true;
        cleanup();
        btn.textContent = "Opened!";
        setTimeout(() => { btn.textContent = "Open in Ouba Labs"; }, 3000);
      }
    };
    window.addEventListener("message", onMsg);
    const timer = setInterval(() => {
      if (acked || win.closed) { cleanup(); return; }
      try { win.postMessage({ ch: HANDOFF_CHANNEL, type: "hello" }, OUBA_ORIGIN); } catch {}
    }, 350);
    setTimeout(() => { if (!acked) { cleanup(); btn.textContent = "Open in Ouba Labs"; } }, 18000);
  }

  function mountDock() {
    if (document.getElementById(WRAP_ID)) return;
    const dock = document.createElement("div");
    dock.id = WRAP_ID;
    Object.assign(dock.style, {
      position: "fixed",
      right: "16px",
      bottom: "18px",
      zIndex: "2147483000",
      display: "flex",
      gap: "6px",
      padding: "6px",
      borderRadius: "999px",
      background: "rgba(18, 16, 30, 0.92)",
      border: "1px solid rgba(255,255,255,0.18)",
      boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
      fontFamily: "system-ui, -apple-system, sans-serif",
    });

    const mkBtn = (label, primary) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      Object.assign(b.style, {
        padding: "6px 11px",
        borderRadius: "999px",
        border: "none",
        background: primary ? "#7c5cff" : "rgba(255,255,255,0.12)",
        color: "#ffffff",
        fontSize: "12px",
        fontWeight: "600",
        cursor: "pointer",
      });
      return b;
    };

    const mdBtn = mkBtn("Export .md", false);
    const labBtn = mkBtn("Open in Ouba Labs", true);

    mdBtn.addEventListener("click", () => {
      const turns = extractVisibleTurns();
      if (!turns.length) {
        mdBtn.textContent = "Open a chat first";
        setTimeout(() => { mdBtn.textContent = "Export .md"; }, 2500);
        return;
      }
      const title = (document.title || "AI Chat Backup").replace(/\s*\|\s*.*$/, "").trim();
      downloadMarkdown(title, buildMarkdown(title, turns));
      mdBtn.textContent = `Saved ${turns.length} turns`;
      setTimeout(() => { mdBtn.textContent = "Export .md"; }, 2800);
    });

    labBtn.addEventListener("click", () => {
      const turns = extractVisibleTurns();
      if (!turns.length) {
        labBtn.textContent = "Open a chat first";
        setTimeout(() => { labBtn.textContent = "Open in Ouba Labs"; }, 2500);
        return;
      }
      const title = (document.title || "AI Chat Backup").replace(/\s*\|\s*.*$/, "").trim();
      openInImporter(title, buildMarkdown(title, turns), labBtn);
    });

    dock.appendChild(mdBtn);
    dock.appendChild(labBtn);
    document.body.appendChild(dock);
  }

  mountDock();
  setInterval(() => { if (!document.getElementById(WRAP_ID)) mountDock(); }, 2500);
})();
