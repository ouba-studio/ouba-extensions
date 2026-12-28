#!/usr/bin/env node
/**
 * Builds and packages all Ouba Labs browser extensions & userscripts:
 *   - Suite C: AO3 Full-Cast Audiobook Userscript (unminified MIT)
 *   - Suite A: ouba-chat-rescue v2.0.0 (Chrome, Edge, Opera .zip + Firefox .xpi)
 *   - Suite B: ouba-audiobook-reader v1.0.0 (Chrome/Edge side_panel, Firefox sidebar_action, Opera .zip)
 *
 * Strictly zero remote CDN code — every JS entrypoint is bundled cleanly with esbuild.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const DIST = join(ROOT, "dist");
const STAGING = join(DIST, "_staging");

rmSync(DIST, { recursive: true, force: true });
mkdirSync(STAGING, { recursive: true });

async function zipDirectory(sourceDir, outFile) {
  const writer = new ZipWriter(new Uint8ArrayWriter());

  async function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        await walk(full);
      } else {
        const rel = relative(sourceDir, full).replace(/\\/g, "/");
        const bytes = new Uint8Array(readFileSync(full));
        await writer.add(rel, new Uint8ArrayReader(bytes));
      }
    }
  }

  await walk(sourceDir);
  const archiveBytes = await writer.close();
  writeFileSync(outFile, archiveBytes);
}

function copyIcons(prefix, targetDir) {
  const iconsDest = join(targetDir, "icons");
  mkdirSync(iconsDest, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    copyFileSync(
      join(ROOT, "shared", "icons", `${prefix}-${size}.png`),
      join(iconsDest, `icon-${size}.png`),
    );
  }
}

async function bundleEntry(entryPoint, outfile) {
  await esbuild({
    entryPoints: [entryPoint],
    outfile,
    bundle: true,
    format: "iife",
    target: ["chrome116", "firefox115", "edge116"],
    minify: false, // Readable, auditable store review builds
    legalComments: "inline",
  });
}

// ---------------------------------------------------------------------------
// 1. Suite C — Single-Purpose MIT Userscripts (AO3, Wattpad, Royal Road, AI Chat)
// ---------------------------------------------------------------------------
const userscripts = [
  ["ao3-userscript", "ouba-ao3-fullcast-audiobook.user.js"],
  ["wattpad-userscript", "ouba-wattpad-fullcast-audiobook.user.js"],
  ["royalroad-userscript", "ouba-royalroad-fullcast-audiobook.user.js"],
  ["ai-chat-exporter-userscript", "ouba-ai-chat-local-exporter.user.js"],
];
for (const [pkg, file] of userscripts) {
  const src = join(ROOT, "packages", pkg, file);
  const out = join(DIST, file);
  copyFileSync(src, out);
  console.log(`built dist/${file}`);
}

// ---------------------------------------------------------------------------
// 2. Suite A — Ouba Chat Rescue v2.0.0 (Chrome, Edge, Opera, Firefox)
// ---------------------------------------------------------------------------
const chatBase = JSON.parse(
  readFileSync(join(ROOT, "packages", "chat-rescue", "manifest.base.json"), "utf8"),
);
const chatCommonDir = join(STAGING, "chat-rescue-common");
mkdirSync(chatCommonDir, { recursive: true });
copyFileSync(
  join(ROOT, "packages", "chat-rescue", "popup.html"),
  join(chatCommonDir, "popup.html"),
);
copyFileSync(
  join(ROOT, "packages", "chat-rescue", "popup.css"),
  join(chatCommonDir, "popup.css"),
);
copyIcons("chat-rescue", chatCommonDir);
await bundleEntry(
  join(ROOT, "packages", "chat-rescue", "background.ts"),
  join(chatCommonDir, "background.js"),
);
await bundleEntry(
  join(ROOT, "packages", "chat-rescue", "popup.ts"),
  join(chatCommonDir, "popup.js"),
);
await bundleEntry(
  join(ROOT, "shared", "ouba-bridge.ts"),
  join(chatCommonDir, "ouba-bridge.js"),
);

const CHAT_TARGETS = ["chrome", "edge", "opera", "firefox"];
for (const browser of CHAT_TARGETS) {
  const dir = join(STAGING, `chat-rescue-${browser}`);
  mkdirSync(dir, { recursive: true });
  for (const file of ["popup.html", "popup.css", "background.js", "popup.js", "ouba-bridge.js"]) {
    copyFileSync(join(chatCommonDir, file), join(dir, file));
  }
  copyIcons("chat-rescue", dir);

  const manifest = structuredClone(chatBase);
  if (browser === "firefox") {
    manifest.background = { scripts: ["background.js"] };
    manifest.browser_specific_settings = {
      gecko: {
        id: "chat-export-viewer@ouba.art",
        strict_min_version: "140.0",
        data_collection_permissions: {
          required: ["none"],
        },
      },
    };
  } else {
    manifest.background = { service_worker: "background.js" };
  }
  if (browser === "chrome") {
    // Keep Chrome Web Store Slot 1 aligned with its approved format-anchored summary (avoids
    // Yellow Argon keyword-spam and Grey Nickel mature-brand flags on CWS review).
    manifest.name = "Ouba Chat Rescue & Export Viewer";
    manifest.description =
      "Rescue & export Character.AI (.zip/.json), Tavern V2 (.png/.json), AO3 & Wattpad backups 100% locally. Zero uploads.";
    const chromePopup = readFileSync(join(dir, "popup.html"), "utf8").replace(
      /Works locally past logins on[\s\S]*?<\/p>/,
      "Works locally past logins on story sites (AO3, Wattpad) and AI chat tabs — zero uploads.\n        </p>",
    );
    writeFileSync(join(dir, "popup.html"), chromePopup, "utf8");
  }
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

  const ext = browser === "firefox" ? "xpi" : "zip";
  const outName = `ouba-chat-rescue-${browser}-v${manifest.version}.${ext}`;
  await zipDirectory(dir, join(DIST, outName));
  console.log(`built dist/${outName}`);
}

// ---------------------------------------------------------------------------
// 3. Suite B — Ouba Full-Cast Audiobook Reader v1.0.0 (Chrome, Edge, Opera, Firefox)
// ---------------------------------------------------------------------------
const audioBase = JSON.parse(
  readFileSync(join(ROOT, "packages", "audiobook-reader", "manifest.base.json"), "utf8"),
);
const audioCommonDir = join(STAGING, "audiobook-reader-common");
mkdirSync(audioCommonDir, { recursive: true });
copyFileSync(
  join(ROOT, "packages", "audiobook-reader", "panel.html"),
  join(audioCommonDir, "panel.html"),
);
copyFileSync(
  join(ROOT, "packages", "audiobook-reader", "panel.css"),
  join(audioCommonDir, "panel.css"),
);
copyIcons("audiobook-reader", audioCommonDir);
await bundleEntry(
  join(ROOT, "packages", "audiobook-reader", "background.ts"),
  join(audioCommonDir, "background.js"),
);
await bundleEntry(
  join(ROOT, "packages", "audiobook-reader", "panel.ts"),
  join(audioCommonDir, "panel.js"),
);
await bundleEntry(
  join(ROOT, "shared", "ouba-bridge.ts"),
  join(audioCommonDir, "ouba-bridge.js"),
);

const AUDIO_TARGETS = ["chrome", "edge", "opera", "firefox"];
for (const browser of AUDIO_TARGETS) {
  const dir = join(STAGING, `audiobook-reader-${browser}`);
  mkdirSync(dir, { recursive: true });
  for (const file of ["panel.html", "panel.css", "background.js", "panel.js", "ouba-bridge.js"]) {
    copyFileSync(join(audioCommonDir, file), join(dir, file));
  }
  copyIcons("audiobook-reader", dir);

  const manifest = structuredClone(audioBase);
  if (browser === "firefox") {
    manifest.background = { scripts: ["background.js"] };
    manifest.sidebar_action = {
      default_title: "Ouba Audiobook Reader",
      default_panel: "panel.html",
      default_icon: {
        "16": "icons/icon-16.png",
        "32": "icons/icon-32.png",
      },
    };
    manifest.browser_specific_settings = {
      gecko: {
        id: "audiobook-reader@ouba.art",
        strict_min_version: "140.0",
        data_collection_permissions: {
          required: ["none"],
        },
      },
    };
  } else if (browser === "chrome" || browser === "edge") {
    manifest.permissions = [...manifest.permissions, "sidePanel"];
    manifest.background = { service_worker: "background.js" };
    manifest.side_panel = { default_path: "panel.html" };
  } else {
    // Opera MV3: opens panel.html cleanly in a companion tab via background onClicked.
    manifest.background = { service_worker: "background.js" };
  }
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

  const ext = browser === "firefox" ? "xpi" : "zip";
  const outName = `ouba-audiobook-reader-${browser}-v${manifest.version}.${ext}`;
  await zipDirectory(dir, join(DIST, outName));
  console.log(`built dist/${outName}`);
}

// Keep unpacked staging artifacts clean (remove temp staging after zipping).
rmSync(STAGING, { recursive: true, force: true });
console.log("All Ouba Labs extension artifacts built cleanly in dist/.");
