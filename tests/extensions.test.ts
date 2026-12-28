import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { TextWriter, Uint8ArrayReader, ZipReader } from "@zip.js/zip.js";
import {
  OUBA_CANONICAL_ORIGIN,
  OUBA_HANDOFF_CHANNEL,
  isOubaHandoffMessage,
  validateHandoffPayload,
} from "../shared/synced/handoff-protocol";
import { parseStoryToAudioScript, SAMPLE_AUDIOBOOK_STORY } from "../shared/synced/story-audiobook";
import {
  buildOubaContinuationPrompt,
  parseExportText,
} from "../shared/synced/chat-export-parser";
import { parseVoiceDesignPrompt, softLimitSample } from "../shared/synced/audio-dsp";

const ROOT = resolve(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");

async function readZipEntries(archivePath: string): Promise<Map<string, string>> {
  const bytes = new Uint8Array(readFileSync(archivePath));
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  const map = new Map<string, string>();
  try {
    const entries = await reader.getEntries();
    for (const entry of entries) {
      if (entry.directory || !("getData" in entry)) continue;
      if (/\.(json|js|html|css)$/i.test(entry.filename)) {
        map.set(entry.filename, await entry.getData(new TextWriter("utf-8")));
      } else {
        map.set(entry.filename, `<binary:${entry.uncompressedSize}>`);
      }
    }
  } finally {
    await reader.close();
  }
  return map;
}

test("Suite C AO3 userscript is unminified, valid GreasyFork/OpenUserJS metadata, and uses ouba_handoff_v2 cleanly", () => {
  const path = join(DIST, "ouba-ao3-fullcast-audiobook.user.js");
  assert.ok(existsSync(path), "Missing built AO3 userscript");
  const src = readFileSync(path, "utf8");

  assert.ok(src.includes("// ==UserScript=="));
  assert.ok(src.includes("@match        https://archiveofourown.org/works/*"));
  assert.ok(src.includes("@license      MIT"));
  assert.ok(src.includes("@grant        none"));
  assert.ok(src.includes(`"${OUBA_HANDOFF_CHANNEL}"`));
  assert.ok(src.includes(`"${OUBA_CANONICAL_ORIGIN}"`));
  assert.ok(!src.includes('postMessage({') || !src.includes(', "*")'), "Must never postMessage to '*'");
  assert.ok(src.includes("0x50") && src.includes("0x4b"), "Must verify EPUB ZIP PK magic bytes");
  assert.ok(
    src.indexOf("window.open(OUBA_STUDIO_URL") < src.indexOf("await fetch(epubUrl"),
    "Must open Ouba Studio synchronously on click before async EPUB fetch",
  );
  assert.ok(src.split("\n").length > 80, "Userscript must remain unminified for GreasyFork review");
});

test("Additional Suite C userscripts (Wattpad, Royal Road, AI Chat Exporter) are unminified, valid MIT metadata, and never postMessage to '*'", () => {
  const specs = [
    { file: "ouba-wattpad-fullcast-audiobook.user.js", match: "https://www.wattpad.com/*" },
    { file: "ouba-royalroad-fullcast-audiobook.user.js", match: "https://www.royalroad.com/fiction/*/chapter/*" },
    { file: "ouba-ai-chat-local-exporter.user.js", match: "https://character.ai/*" },
  ];
  for (const s of specs) {
    const p = join(DIST, s.file);
    assert.ok(existsSync(p), `Missing built userscript ${s.file}`);
    const src = readFileSync(p, "utf8");
    assert.ok(src.includes("// ==UserScript=="));
    assert.ok(src.includes(s.match), `${s.file} missing @match ${s.match}`);
    assert.ok(src.includes("@license      MIT"));
    assert.ok(src.includes("@grant        none"));
    assert.ok(src.includes(`"${OUBA_HANDOFF_CHANNEL}"`));
    assert.ok(src.includes(`"${OUBA_CANONICAL_ORIGIN}"`));
    assert.ok(!src.includes(', "*")'), `${s.file} must never postMessage to '*'`);
    assert.ok(src.split("\n").length > 80, `${s.file} must remain unminified`);
  }
});

test("Suite A (ouba-chat-rescue) and Suite B (ouba-audiobook-reader) archives pass MV3, zero-remote-code, and store checks", async () => {
  const archives = [
    { file: "ouba-chat-rescue-chrome-v2.1.0.zip", suite: "chat", browser: "chrome" },
    { file: "ouba-chat-rescue-edge-v2.1.0.zip", suite: "chat", browser: "edge" },
    { file: "ouba-chat-rescue-opera-v2.1.0.zip", suite: "chat", browser: "opera" },
    { file: "ouba-chat-rescue-firefox-v2.1.0.xpi", suite: "chat", browser: "firefox" },
    { file: "ouba-audiobook-reader-chrome-v1.0.0.zip", suite: "audio", browser: "chrome" },
    { file: "ouba-audiobook-reader-edge-v1.0.0.zip", suite: "audio", browser: "edge" },
    { file: "ouba-audiobook-reader-opera-v1.0.0.zip", suite: "audio", browser: "opera" },
    { file: "ouba-audiobook-reader-firefox-v1.0.0.xpi", suite: "audio", browser: "firefox" },
  ] as const;

  const bannedRemoteRe = /cdn\.jsdelivr\.net|unpkg\.com|esm\.sh|cdnjs\.cloudflare\.com|\beval\s*\(/i;

  for (const item of archives) {
    const archivePath = join(DIST, item.file);
    assert.ok(existsSync(archivePath), `Missing built archive ${item.file}`);
    const files = await readZipEntries(archivePath);

    assert.ok(files.has("manifest.json"), `${item.file} missing manifest.json`);
    assert.ok(files.has("background.js"), `${item.file} missing background.js`);
    assert.ok(files.has("ouba-bridge.js"), `${item.file} missing ouba-bridge.js`);
    assert.ok(files.has("icons/icon-128.png"), `${item.file} missing icons/icon-128.png`);

    const manifest = JSON.parse(files.get("manifest.json")!) as Record<string, unknown>;
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.host_permissions, undefined, `${item.file} must not request broad host_permissions`);
    const desc = String(manifest.description ?? "");
    assert.ok(desc.length <= 132, `${item.file} description exceeds 132 chars (${desc.length})`);

    const cs = manifest.content_scripts as Array<{ matches: string[] }>;
    assert.ok(
      cs?.[0]?.matches?.includes("https://www.ouba.art/*/tools/*"),
      `${item.file} must match localized /*/tools/* routes`,
    );

    const perms = manifest.permissions as string[];
    assert.ok(perms.includes("activeTab"));
    assert.ok(perms.includes("scripting"));
    assert.ok(perms.includes("storage"));

    if (item.browser === "firefox") {
      const bss = manifest.browser_specific_settings as {
        gecko?: {
          id?: string;
          strict_min_version?: string;
          data_collection_permissions?: { required?: string[] };
        };
      };
      assert.equal(
        bss?.gecko?.id,
        item.suite === "chat" ? "chat-export-viewer@ouba.art" : "audiobook-reader@ouba.art",
      );
      assert.equal(bss?.gecko?.strict_min_version, "140.0");
      assert.deepEqual(bss?.gecko?.data_collection_permissions?.required, ["none"]);
      if (item.suite === "audio") {
        assert.ok(manifest.sidebar_action, "Firefox audio reader must declare sidebar_action");
      }
    } else if (item.suite === "audio" && (item.browser === "chrome" || item.browser === "edge")) {
      assert.ok(perms.includes("sidePanel"));
      assert.ok(manifest.side_panel);
      const bg = files.get("background.js")!;
      assert.ok(
        bg.includes("openPanelOnActionClick: false"),
        `${item.file} must set openPanelOnActionClick: false so activeTab is granted`,
      );
    }

    if (item.suite === "chat" && item.browser === "chrome") {
      const popupHtml = files.get("popup.html") ?? "";
      assert.ok(!/spicychat|nsfw|\bnfs\b/i.test(desc), "Chrome manifest description must avoid CWS mature-flag keywords");
      assert.ok(!/spicychat|nsfw|\bnfs\b/i.test(popupHtml), "Chrome popup.html must avoid CWS mature-flag keywords");
    }

    // Zero remote code check across every JS/HTML file in the archive.
    for (const [name, content] of files.entries()) {
      if (/\.(js|html)$/i.test(name)) {
        assert.ok(
          !bannedRemoteRe.test(content),
          `${item.file}:${name} matched banned remote code / eval pattern`,
        );
      }
    }
  }
});

test("synced Ouba pure engines run cleanly inside standalone ouba-extensions", () => {
  assert.equal(isOubaHandoffMessage({ ch: OUBA_HANDOFF_CHANNEL, type: "ready" }), true);
  const valid = validateHandoffPayload({
    sourceTool: "ouba-chat-rescue",
    title: "Rescued Chat",
    rawText: "Kael: Stay right there.",
    createdAt: Date.now(),
  });
  assert.ok(valid);

  const script = parseStoryToAudioScript({
    title: "The Night Ferry",
    rawText: SAMPLE_AUDIOBOOK_STORY,
  });
  assert.ok(script.speakers.length >= 3);
  assert.ok(script.segments.length >= 6);

  const parsedChat = parseExportText("Kael: Don't move.\nYou: Make me.");
  assert.equal(parsedChat.conversations.length, 1);

  const parsedProse = parseExportText(
    "Title: The Salt Crown\nTags: Enemies to Lovers\n\nChapter 1\n\nRain battered the glass while Kaelen slid the sealed treaty across the table. CLIFFHANGER_EXT.",
  );
  assert.equal(parsedProse.format, "prose-story");
  const contPrompt = buildOubaContinuationPrompt(
    parsedProse.conversations[0],
    parsedProse.characterCard,
    "archiveofourown.org",
  );
  assert.ok(contPrompt.includes("CLIFFHANGER_EXT"));
  assert.ok(contPrompt.length <= 12_000);

  assert.ok(softLimitSample(1.5) <= 1.0);
  const voice = parseVoiceDesignPrompt("Soft-spoken woman with a deep past");
  assert.ok(voice.voiceId.startsWith("af_") || voice.voiceId.startsWith("bf_"));
});
