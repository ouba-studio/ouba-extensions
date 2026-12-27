import {
  characterCardToTavernV2Json,
  conversationToMarkdown,
  parseExportText,
  synthesizeCharacterCard,
} from "../../shared/synced/chat-export-parser";
import {
  extractActivePageInDom,
  type ExtractedTabContent,
} from "../../shared/page-extractors";

declare const chrome: {
  tabs: {
    query: (q: { active: boolean; currentWindow: boolean }) => Promise<Array<{ id?: number; url?: string }>>;
  };
  scripting: {
    executeScript: <T>(opts: {
      target: { tabId: number };
      func: (args?: { maxChars?: number; clipMode?: "head" | "tail" }) => T;
      args?: Array<{ maxChars?: number; clipMode?: "head" | "tail" }>;
    }) => Promise<Array<{ result?: T }>>;
  };
  runtime: {
    sendMessage: (msg: unknown) => Promise<{ ok?: boolean; error?: string }>;
  };
};

const siteLabel = document.getElementById("site-label")!;
const tabTitle = document.getElementById("tab-title")!;
const tabMeta = document.getElementById("tab-meta")!;
const statusMsg = document.getElementById("status-msg")!;
const actionsPanel = document.getElementById("actions-panel")!;
const btnScan = document.getElementById("btn-scan") as HTMLButtonElement;
const btnImporter = document.getElementById("btn-importer") as HTMLButtonElement;
const btnAudiobook = document.getElementById("btn-audiobook") as HTMLButtonElement;
const btnDlMd = document.getElementById("btn-dl-md") as HTMLButtonElement;
const btnDlCard = document.getElementById("btn-dl-card") as HTMLButtonElement;

let extracted: ExtractedTabContent | null = null;

function setStatus(text: string) {
  statusMsg.textContent = text;
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function safeSlug(str: string): string {
  return (
    str
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "rescued-chat"
  );
}

async function scanActiveTab() {
  btnScan.disabled = true;
  setStatus("Scanning active tab locally...");
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const active = tabs[0];
    if (!active?.id || !active.url || !/^https?:/i.test(active.url)) {
      setStatus("Open a web chat or story tab first (http/https).");
      return;
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId: active.id },
      func: extractActivePageInDom,
      args: [{ maxChars: 450_000, clipMode: "tail" }],
    });

    const data = results?.[0]?.result;
    if (!data || !data.rawText) {
      setStatus("No readable chat or story text found on this tab.");
      return;
    }

    extracted = data;
    const parsed = parseExportText(data.rawText);
    const firstConv = parsed.conversations[0];
    const unitCount = data.chapters?.length
      ? `${data.chapters.length} chapter${data.chapters.length === 1 ? "" : "s"}`
      : firstConv
        ? `${firstConv.messages.length} ${firstConv.isProse ? "paragraphs" : "turns"}`
        : "";

    siteLabel.textContent = data.hostname;
    tabTitle.textContent = data.title;
    tabMeta.textContent = unitCount
      ? `${unitCount} · ${data.wordCount.toLocaleString()} words · ready locally`
      : `${data.wordCount.toLocaleString()} words captured locally`;

    actionsPanel.classList.remove("hidden");
    btnScan.textContent = "Rescan tab";
    setStatus("Captured locally. Nothing has left your browser.");
  } catch (err) {
    setStatus(
      err instanceof Error
        ? err.message
        : "Browser blocked script injection on this system page.",
    );
  } finally {
    btnScan.disabled = false;
  }
}

async function handoffToOuba(targetPath: "/tools/ai-chat-importer" | "/tools/story-to-audiobook") {
  if (!extracted) return;
  setStatus("Handing off locally via ouba_handoff_v2...");
  const resp = await chrome.runtime.sendMessage({
    type: "ouba_ext_stage_handoff",
    targetPath,
    payload: {
      sourceTool: "ouba-chat-rescue",
      sourcePlatform: extracted.hostname,
      title: extracted.title,
      rawText: extracted.rawText,
      ...(extracted.characterCard ? { characterCard: extracted.characterCard } : {}),
      ...(extracted.chapters && extracted.chapters.length > 0
        ? { chapters: extracted.chapters }
        : {}),
      createdAt: Date.now(),
    },
  });
  if (resp?.ok) {
    setStatus("Opened in Ouba Labs!");
    window.close();
  } else {
    setStatus(resp?.error || "Could not hand off to Ouba Labs.");
  }
}

btnScan.addEventListener("click", () => void scanActiveTab());
btnImporter.addEventListener("click", () => void handoffToOuba("/tools/ai-chat-importer"));
btnAudiobook.addEventListener("click", () => void handoffToOuba("/tools/story-to-audiobook"));

btnDlMd.addEventListener("click", () => {
  if (!extracted) return;
  const parsed = parseExportText(extracted.rawText);
  const conv = parsed.conversations[0];
  const card = extracted.characterCard ?? parsed.characterCard;
  const md = conv
    ? conversationToMarkdown(conv, card)
    : `# ${extracted.title}\n\n${extracted.rawText}`;
  downloadFile(`${safeSlug(extracted.title)}.md`, md, "text/markdown;charset=utf-8");
  setStatus("Saved clean Markdown backup offline.");
});

btnDlCard.addEventListener("click", () => {
  if (!extracted) return;
  const parsed = parseExportText(extracted.rawText);
  const card =
    extracted.characterCard ??
    parsed.characterCard ??
    (parsed.conversations[0]
      ? synthesizeCharacterCard(parsed.conversations[0])
      : {
          name: extracted.title,
          description: extracted.rawText.slice(0, 600),
          firstMessage: extracted.rawText.slice(0, 300),
        });
  const json = characterCardToTavernV2Json(card);
  downloadFile(`${safeSlug(card.name)}-tavern-v2.json`, json, "application/json;charset=utf-8");
  setStatus("Saved portable Tavern V2 .json card offline.");
});
