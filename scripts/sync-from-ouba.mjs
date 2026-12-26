#!/usr/bin/env node
/**
 * One-way allowlisted engine sync from the local `ouba` product repository into `shared/synced/`.
 *
 * Keeps `ouba-studio/ouba-extensions` 100% standalone & MIT-licensed while sharing the exact
 * `ouba_handoff_v2` protocol, dialogue/narration script parser, audio DSP engine, and chat parser.
 *
 * Usage:
 *   OUBA_REPO_PATH=/path/to/ouba node scripts/sync-from-ouba.mjs
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
const DEST_DIR = join(REPO_ROOT, "shared", "synced");

const OUBA_ROOT =
  process.env.OUBA_REPO_PATH ||
  resolve("C:/Users/andyk/.gemini/antigravity/worktrees/ouba/aeo_rescue_audio_tools");

const ALLOWLIST = [
  { src: "lib/labs/handoff-protocol.ts", dest: "handoff-protocol.ts" },
  { src: "lib/chat-export-parser.ts", dest: "chat-export-parser.ts" },
  { src: "lib/story-audiobook.ts", dest: "story-audiobook.ts" },
  { src: "lib/audio-dsp.ts", dest: "audio-dsp.ts" },
];

if (!existsSync(OUBA_ROOT)) {
  console.error(`sync-from-ouba: OUBA_REPO_PATH not found: ${OUBA_ROOT}`);
  process.exit(1);
}

mkdirSync(DEST_DIR, { recursive: true });

for (const item of ALLOWLIST) {
  const from = join(OUBA_ROOT, item.src);
  const to = join(DEST_DIR, item.dest);
  if (!existsSync(from)) {
    console.error(`sync-from-ouba: missing source file ${from}`);
    process.exit(1);
  }
  // Rewrite Next.js `@/lib/...` alias imports to local relative imports so the standalone repo
  // compiles cleanly with esbuild/tsx without needing Next.js path mappings.
  let content = readFileSync(from, "utf8");
  content = content
    .replaceAll('from "@/lib/chat-export-parser"', 'from "./chat-export-parser"')
    .replaceAll('from "@/lib/story-audiobook"', 'from "./story-audiobook"')
    .replaceAll('from "@/lib/audio-dsp"', 'from "./audio-dsp"')
    .replaceAll(
      'import { QUICK_PRIVATE_MAX_CHARS } from "@/lib/create/quick-private";',
      "const QUICK_PRIVATE_MAX_CHARS = 4000;",
    )
    .replaceAll(
      'import type { LineDeliveryId } from "@/lib/audiobook-studio-extras";',
      'export type LineDeliveryId = "neutral" | "whispered" | "urgent" | "warm" | "dramatic";',
    );

  // Strip unused helper that depends on `@/lib/create/quick-private` if ever present.
  if (content.includes("@/lib/create/")) {
    console.error(`sync-from-ouba: refused to sync ${item.src} because it imports Core @/lib/create/*`);
    process.exit(1);
  }

  writeFileSync(to, content, "utf8");
  console.log(`synced ${item.src} -> shared/synced/${item.dest}`);
}
