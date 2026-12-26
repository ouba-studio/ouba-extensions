/* Zero-import cross-surface handoff protocol (`ouba_handoff_v2`).
 *
 * Copied verbatim into `ouba-studio/ouba-extensions` so the AO3 userscript,
 * `ouba-chat-rescue` MV3 extension, `ouba-audiobook-reader` side-panel extension,
 * live-tab bookmarklet, and `ouba.art` Labs pages all speak one verified protocol.
 *
 * Security invariants:
 * - Page accepts messages ONLY from `window.opener` OR from itself at the same origin
 *   (extension content script running on `ouba.art/tools/*`). Sandboxed iframes are rejected.
 * - Senders target `OUBA_CANONICAL_ORIGIN` (never `*`).
 * - Sender deletes its buffered handoff copy only after receiving `{ type: "ack", id, ok: true }`.
 */

export const OUBA_HANDOFF_CHANNEL = "ouba_handoff_v2" as const;
export const OUBA_CANONICAL_ORIGIN = "https://www.ouba.art" as const;
export const OUBA_HANDOFF_TTL_MS = 20 * 60 * 1000;
export const OUBA_HANDOFF_MAX_FILE_BYTES = 50 * 1024 * 1024;

export interface HandoffFileData {
  name: string;
  mime?: string;
  bytes: ArrayBuffer;
}

export interface HandoffPayloadData {
  sourceTool: string;
  title: string;
  sourcePlatform?: string;
  rawText?: string;
  characterCard?: Record<string, unknown>;
  conversation?: Record<string, unknown>;
  chapters?: Array<{ title: string; text: string }>;
  startLineIndex?: number;
  file?: HandoffFileData;
  createdAt: number;
}

export type OubaHandoffMessage =
  | { ch: typeof OUBA_HANDOFF_CHANNEL; type: "hello" }
  | { ch: typeof OUBA_HANDOFF_CHANNEL; type: "ready" }
  | {
      ch: typeof OUBA_HANDOFF_CHANNEL;
      type: "payload";
      id: string;
      payload: HandoffPayloadData;
    }
  | {
      ch: typeof OUBA_HANDOFF_CHANNEL;
      type: "ack";
      id: string;
      ok: boolean;
    };

export function isOubaHandoffMessage(data: unknown): data is OubaHandoffMessage {
  if (!data || typeof data !== "object") return false;
  const candidate = data as Record<string, unknown>;
  if (candidate.ch !== OUBA_HANDOFF_CHANNEL) return false;
  const type = candidate.type;
  return type === "hello" || type === "ready" || type === "payload" || type === "ack";
}

/** Accept messages strictly from window.opener (bookmarklet / userscript) or same-origin self (extension content bridge). */
export function isTrustedHandoffEvent(event: MessageEvent, win: Window): boolean {
  if (win.opener && event.source === win.opener) {
    return true;
  }
  if (event.source === win && event.origin === win.location.origin) {
    return true;
  }
  return false;
}

/** Validate and normalize an incoming handoff payload (rejecting malformed, expired, or oversized payloads). */
export function validateHandoffPayload(
  raw: unknown,
  now: number = Date.now(),
): HandoffPayloadData | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Record<string, unknown>;
  if (typeof parsed.title !== "string" || !parsed.title.trim()) return null;

  const createdAt =
    typeof parsed.createdAt === "number" && Number.isFinite(parsed.createdAt)
      ? parsed.createdAt
      : now;
  if (now - createdAt > OUBA_HANDOFF_TTL_MS || createdAt - now > 60_000) {
    return null;
  }

  let validatedFile: HandoffFileData | undefined;
  if (parsed.file && typeof parsed.file === "object") {
    const f = parsed.file as Record<string, unknown>;
    const rawBytes = f.bytes;
    let ab: ArrayBuffer | null = null;
    if (rawBytes instanceof ArrayBuffer) {
      ab = rawBytes;
    } else if (ArrayBuffer.isView(rawBytes)) {
      ab = rawBytes.buffer.slice(
        rawBytes.byteOffset,
        rawBytes.byteOffset + rawBytes.byteLength,
      ) as ArrayBuffer;
    }
    if (
      typeof f.name === "string" &&
      f.name.trim().length > 0 &&
      ab &&
      ab.byteLength > 0 &&
      ab.byteLength <= OUBA_HANDOFF_MAX_FILE_BYTES
    ) {
      validatedFile = {
        name: f.name.trim().slice(0, 180),
        ...(typeof f.mime === "string" ? { mime: f.mime.slice(0, 80) } : {}),
        bytes: ab,
      };
    }
  }

  const chapters = Array.isArray(parsed.chapters)
    ? parsed.chapters
        .filter(
          (c): c is { title: string; text: string } =>
            Boolean(c) &&
            typeof c === "object" &&
            typeof (c as { title?: unknown }).title === "string" &&
            typeof (c as { text?: unknown }).text === "string",
        )
        .map((c) => ({ title: c.title, text: c.text }))
    : undefined;

  const hasContent =
    (typeof parsed.rawText === "string" && parsed.rawText.trim().length > 0) ||
    Boolean(validatedFile) ||
    Boolean(chapters && chapters.length > 0) ||
    Boolean(parsed.conversation && typeof parsed.conversation === "object") ||
    Boolean(parsed.characterCard && typeof parsed.characterCard === "object");

  if (!hasContent) return null;

  return {
    sourceTool:
      typeof parsed.sourceTool === "string" && parsed.sourceTool.trim()
        ? parsed.sourceTool.trim().slice(0, 64)
        : "unknown",
    title: parsed.title.trim().slice(0, 180),
    ...(typeof parsed.sourcePlatform === "string"
      ? { sourcePlatform: parsed.sourcePlatform.trim().slice(0, 100) }
      : {}),
    ...(typeof parsed.rawText === "string" ? { rawText: parsed.rawText } : {}),
    ...(parsed.characterCard && typeof parsed.characterCard === "object"
      ? { characterCard: parsed.characterCard as Record<string, unknown> }
      : {}),
    ...(parsed.conversation && typeof parsed.conversation === "object"
      ? { conversation: parsed.conversation as Record<string, unknown> }
      : {}),
    ...(chapters && chapters.length > 0 ? { chapters } : {}),
    ...(typeof parsed.startLineIndex === "number" &&
    Number.isInteger(parsed.startLineIndex) &&
    parsed.startLineIndex >= 0
      ? { startLineIndex: parsed.startLineIndex }
      : {}),
    ...(validatedFile ? { file: validatedFile } : {}),
    createdAt,
  };
}
