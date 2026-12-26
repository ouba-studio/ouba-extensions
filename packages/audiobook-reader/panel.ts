import {
  parseStoryToAudioScript,
  type ParsedAudiobookScript,
} from "../../shared/synced/story-audiobook";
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
      func: (args?: { maxChars?: number }) => T;
      args?: Array<{ maxChars?: number }>;
    }) => Promise<Array<{ result?: T }>>;
  };
  runtime: {
    sendMessage: (msg: unknown) => Promise<{ ok?: boolean; error?: string }>;
  };
};

const btnReadTab = document.getElementById("btn-read-tab") as HTMLButtonElement;
const btnPlay = document.getElementById("btn-play") as HTMLButtonElement;
const btnCastMode = document.getElementById("btn-cast-mode") as HTMLButtonElement;
const paceSelect = document.getElementById("pace-select") as HTMLSelectElement;
const btnOpenStudio = document.getElementById("btn-open-studio") as HTMLButtonElement;
const sourceHostEl = document.getElementById("source-host")!;
const bookTitleEl = document.getElementById("book-title")!;
const bookMetaEl = document.getElementById("book-meta")!;
const transportBar = document.getElementById("transport-bar")!;
const castPillsEl = document.getElementById("cast-pills")!;
const statusMsg = document.getElementById("status-msg")!;
const scriptList = document.getElementById("script-list")!;

let currentTabData: ExtractedTabContent | null = null;
let currentScript: ParsedAudiobookScript | null = null;
let activeLineIndex = -1;
let resumeLineIndex = 0;
let isPlaying = false;
let fullCast = true;
let runToken = 0;

function setStatus(text: string) {
  statusMsg.textContent = text;
}

function stopPlayback(resetResume = false) {
  runToken += 1;
  isPlaying = false;
  btnPlay.textContent = "Play";
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore.
    }
  }
  if (resetResume) resumeLineIndex = 0;
  highlightActiveLine(-1);
}

function highlightActiveLine(index: number) {
  activeLineIndex = index;
  if (index >= 0) resumeLineIndex = index;
  const buttons = scriptList.querySelectorAll<HTMLButtonElement>(".line-btn");
  buttons.forEach((btn, idx) => {
    const active = idx === index;
    btn.dataset.active = active ? "true" : "false";
    if (active) {
      btn.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  });
}

function pickVoiceForSpeaker(
  speakerKey: string,
  role: "narrator" | "character",
  speakerIndex: number,
): { voice: SpeechSynthesisVoice | null; pitch: number } {
  const allVoices =
    typeof window !== "undefined" && "speechSynthesis" in window
      ? window.speechSynthesis.getVoices()
      : [];
  // Prefer local-only device voices (`v.localService`) so story text never leaves the browser.
  const localVoices = allVoices.filter((v) => v.localService);
  const candidates = localVoices.length > 0 ? localVoices : allVoices;
  const english = candidates.filter((v) => /^en/i.test(v.lang));
  const pool = english.length > 0 ? english : candidates;
  if (pool.length === 0) {
    return { voice: null, pitch: role === "narrator" ? 0.96 : speakerIndex % 2 === 0 ? 0.88 : 1.08 };
  }
  if (!fullCast || role === "narrator") {
    const narrator =
      pool.find((v) => /samantha|serena|daniel|aria|zira|david|ava|allison/i.test(v.name)) ?? pool[0];
    return { voice: narrator, pitch: 0.97 };
  }
  const chosen = pool[(speakerIndex + 1) % pool.length];
  const pitch = speakerIndex % 2 === 0 ? 0.9 : 1.08;
  return { voice: chosen, pitch };
}

async function playFrom(startIdx: number) {
  if (!currentScript || currentScript.segments.length === 0) return;
  stopPlayback();
  const myToken = ++runToken;
  isPlaying = true;
  btnPlay.textContent = "Pause";

  const speakerIndexMap = new Map<string, number>();
  currentScript.speakers.forEach((sp, idx) => speakerIndexMap.set(sp.key, idx));

  for (let i = startIdx; i < currentScript.segments.length; i++) {
    if (runToken !== myToken) return;
    const seg = currentScript.segments[i];
    highlightActiveLine(i);

    const rate = Math.max(0.7, Math.min(1.5, Number(paceSelect.value) || 1));
    const spIdx = speakerIndexMap.get(seg.speakerKey) ?? 0;
    const { voice, pitch } = pickVoiceForSpeaker(seg.speakerKey, seg.role, spIdx);

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      await new Promise<void>((resolve) => {
        const utter = new SpeechSynthesisUtterance(seg.text);
        if (voice) utter.voice = voice;
        utter.rate = rate;
        utter.pitch = pitch;
        utter.onend = () => resolve();
        utter.onerror = () => resolve();
        window.speechSynthesis.speak(utter);
      });
    }
    if (runToken !== myToken) return;
    await new Promise((r) => window.setTimeout(r, 140));
  }

  if (runToken === myToken) {
    stopPlayback(true);
    setStatus("Finished chapter. Open in Full Studio for Kokoro-82M neural voices & .wav export.");
  }
}

function renderScript(data: ExtractedTabContent, script: ParsedAudiobookScript) {
  sourceHostEl.textContent = data.hostname;
  bookTitleEl.textContent = script.title;
  bookMetaEl.textContent = `${script.speakers.length} ${script.speakers.length === 1 ? "voice" : "voices"} · ${script.segments.length} lines · ~${script.estimatedMinutes} min`;

  transportBar.classList.remove("hidden");
  castPillsEl.classList.remove("hidden");
  btnOpenStudio.disabled = false;

  castPillsEl.innerHTML = "";
  for (const sp of script.speakers.slice(0, 8)) {
    const span = document.createElement("span");
    span.className = "pill";
    span.dataset.role = sp.role;
    span.textContent = `${sp.label} (${sp.segmentCount})`;
    castPillsEl.appendChild(span);
  }

  scriptList.innerHTML = "";
  script.segments.slice(0, 250).forEach((seg, idx) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "line-btn";
    btn.dataset.role = seg.role;

    const who = document.createElement("span");
    who.className = "line-who";
    who.textContent = seg.speakerLabel;

    const text = document.createElement("span");
    text.className = "line-text";
    text.textContent = seg.role === "character" ? `“${seg.text}”` : seg.text;

    btn.appendChild(who);
    btn.appendChild(text);
    btn.addEventListener("click", () => void playFrom(idx));
    li.appendChild(btn);
    scriptList.appendChild(li);
  });
}

async function readActiveTab() {
  stopPlayback(true);
  btnReadTab.disabled = true;
  setStatus("Reading active tab locally...");
  try {
    // Support Opera / standalone companion tab via ?tabId=<id> passed by background.ts.
    const paramTabId = Number(new URLSearchParams(window.location.search).get("tabId") || "");
    let targetTabId: number | undefined =
      Number.isInteger(paramTabId) && paramTabId > 0 ? paramTabId : undefined;

    if (!targetTabId) {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const active = tabs[0];
      if (!active?.id) {
        setStatus("Click the Ouba toolbar icon on a story tab first.");
        return;
      }
      if (!active.url) {
        setStatus("Click the Ouba toolbar icon on this tab first to grant local read access.");
        return;
      }
      if (!/^https?:/i.test(active.url)) {
        setStatus("Switch to a story, AO3 fic, Wattpad chapter, or article tab first.");
        return;
      }
      targetTabId = active.id;
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId: targetTabId },
      func: extractActivePageInDom,
      args: [{ maxChars: 450_000 }],
    });
    const data = results?.[0]?.result;
    if (!data || !data.rawText) {
      setStatus("No readable chapter prose found on this tab.");
      return;
    }

    const parsed = parseStoryToAudioScript({
      title: data.title,
      rawText: data.rawText,
    });
    if (parsed.segments.length === 0) {
      setStatus("Could not segment text on this page.");
      return;
    }

    currentTabData = data;
    currentScript = parsed;
    resumeLineIndex = 0;
    renderScript(data, parsed);
    setStatus("Cast ready locally — press Play or open in Full Studio for Kokoro-82M voices.");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    setStatus(
      /permission|access|cannot access/i.test(msg)
        ? "Click the Ouba toolbar icon on this tab first to grant local read access."
        : msg || "Could not read this browser page.",
    );
  } finally {
    btnReadTab.disabled = false;
  }
}

btnReadTab.addEventListener("click", () => void readActiveTab());

btnPlay.addEventListener("click", () => {
  if (isPlaying) {
    stopPlayback(false);
  } else {
    void playFrom(Math.max(0, resumeLineIndex));
  }
});

btnCastMode.addEventListener("click", () => {
  fullCast = !fullCast;
  btnCastMode.textContent = fullCast ? "Whole cast" : "One voice";
  if (isPlaying && activeLineIndex >= 0) {
    void playFrom(activeLineIndex);
  }
});

btnOpenStudio.addEventListener("click", async () => {
  if (!currentTabData) return;
  const startIndex = Math.max(0, activeLineIndex >= 0 ? activeLineIndex : resumeLineIndex);
  stopPlayback(false);
  setStatus("Opening in Ouba Audiobook Studio...");
  const resp = await chrome.runtime.sendMessage({
    type: "ouba_ext_stage_handoff",
    payload: {
      sourceTool: "ouba-audiobook-reader",
      sourcePlatform: currentTabData.hostname,
      title: currentTabData.title,
      rawText: currentTabData.rawText,
      startLineIndex: startIndex,
      createdAt: Date.now(),
    },
  });
  setStatus(resp?.ok ? "Sent to Ouba Audiobook Studio!" : resp?.error || "Handoff failed.");
});
