/* Pure, zero-dependency client-side parser for Character.AI, PolyBuzz, Chai, and
 * Tavern V2 / SillyTavern chat exports and character cards.
 *
 * Runs 100% in the browser: nothing is uploaded to Ouba unless the reader explicitly
 * clicks "Continue this story in Ouba" to launch a private story from the summary.
 */

const QUICK_PRIVATE_MAX_CHARS = 12000;

export type ExportSourceFormat =
  | "character-ai-json"
  | "tavern-card-v2"
  | "backyard-byaf"
  | "prose-story"
  | "pasted-chat"
  | "html-chat"
  | "unknown";

export interface ParsedChatMessage {
  sender: string;
  role: "user" | "character" | "system";
  text: string;
  timestamp?: string;
}

export interface ParsedCharacterCard {
  name: string;
  description?: string;
  personality?: string;
  scenario?: string;
  firstMessage?: string;
  creatorNotes?: string;
  tags?: string[];
}

export interface ParsedConversation {
  id: string;
  title: string;
  characterName: string;
  messages: ParsedChatMessage[];
  updatedAt?: string;
  /** True when the source is narrative story/fanfic prose rather than Speaker: turn chat logs. */
  isProse?: boolean;
}

export interface ParsedExportResult {
  format: ExportSourceFormat;
  sourceLabel: string;
  fileName?: string;
  characterCard?: ParsedCharacterCard;
  conversations: ParsedConversation[];
  warnings: string[];
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function decodeBase64Utf8(b64: string): string {
  const cleaned = b64.replace(/\s+/g, "");
  if (typeof Buffer !== "undefined") {
    return Buffer.from(cleaned, "base64").toString("utf8");
  }
  const bin = atob(cleaned);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

/** Extract Tavern V2 / SillyTavern character JSON from a PNG's `tEXt` chunk (`chara` / `ccv3`). */
export function extractTavernCardFromPngBytes(bytes: Uint8Array): Record<string, unknown> | null {
  // PNG 8-byte signature: 137 80 78 71 13 10 26 10
  if (
    bytes.length < 16 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  const decoder = new TextDecoder("latin1");
  let fallbackChara: Record<string, unknown> | null = null;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = decoder.decode(bytes.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > bytes.length) break;

    if (type === "tEXt") {
      const chunkData = bytes.subarray(dataStart, dataEnd);
      const sep = chunkData.indexOf(0);
      if (sep > 0) {
        const keyword = decoder.decode(chunkData.subarray(0, sep)).toLowerCase();
        if (keyword === "ccv3" || keyword === "chara") {
          const rawB64 = decoder.decode(chunkData.subarray(sep + 1));
          try {
            const parsed = JSON.parse(decodeBase64Utf8(rawB64));
            const rec = asRecord(parsed);
            if (rec) {
              if (keyword === "ccv3") return rec;
              fallbackChara = rec;
            }
          } catch {
            // Ignore malformed tEXt chunk and continue scanning.
          }
        }
      }
    }

    offset = dataEnd + 4; // skip CRC
    if (type === "IEND") break;
  }

  return fallbackChara;
}

/** Extract text entries from a standard ZIP archive using native browser DecompressionStream. */
export async function extractTextFilesFromZip(
  bytes: Uint8Array,
): Promise<Array<{ name: string; text: string }>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const files: Array<{ name: string; text: string }> = [];

  // Locate End of Central Directory (EOCD: 0x06054b50) scanning backwards from the end.
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return files;

  const entryCount = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  for (let i = 0; i < entryCount && cdOffset + 46 <= bytes.length; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const compression = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);
    const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/") || !/\.(json|jsonl|txt|md|html?|csv)$/i.test(name)) continue;
    if (compressedSize > 25 * 1024 * 1024) continue; // Guard against zip bombs.
    if (localHeaderOffset + 30 > bytes.length) continue;
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;

    const lNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) continue;

    const slice = bytes.subarray(dataStart, dataEnd);
    try {
      if (compression === 0) {
        files.push({ name, text: decoder.decode(slice) });
      } else if (compression === 8 && typeof DecompressionStream !== "undefined") {
        const stream = new Blob([new Uint8Array(slice)])
          .stream()
          .pipeThrough(new DecompressionStream("deflate-raw"));
        const decompressed = await new Response(stream).arrayBuffer();
        files.push({ name, text: decoder.decode(new Uint8Array(decompressed)) });
      }
    } catch {
      // Skip unreadable archive entries cleanly.
    }
  }

  return files;
}

function parseTavernCardObject(obj: Record<string, unknown>): ParsedCharacterCard | null {
  const data = asRecord(obj.data) ?? obj;
  const spec = asString(obj.spec).toLowerCase();
  const name =
    asString(data.name) ||
    asString(data.char_name) ||
    asString(data.displayName);
  const description =
    asString(data.description) ||
    asString(data.char_persona) ||
    asString(data.persona);
  const personality = asString(data.personality);
  const scenario =
    asString(data.scenario) ||
    asString(data.world_scenario) ||
    asString(data.narrative);
  const firstMessagesArr = Array.isArray(data.firstMessages)
    ? data.firstMessages.map((m) => (typeof m === "string" ? m : asString(asRecord(m)?.text))).filter(Boolean)
    : [];
  const firstMessage =
    asString(data.first_mes) ||
    asString(data.char_greeting) ||
    firstMessagesArr[0] ||
    "";
  const creatorNotes = asString(data.creator_notes);
  const tags = Array.isArray(data.tags)
    ? data.tags.map(asString).filter(Boolean).slice(0, 12)
    : undefined;

  const looksLikeCard =
    spec.includes("chara_card") ||
    typeof data.persona === "string" ||
    typeof data.displayName === "string" ||
    Boolean(name && (description || personality || firstMessage || scenario));

  if (!looksLikeCard || !name) return null;
  return {
    name,
    ...(description ? { description } : {}),
    ...(personality ? { personality } : {}),
    ...(scenario ? { scenario } : {}),
    ...(firstMessage ? { firstMessage } : {}),
    ...(creatorNotes ? { creatorNotes } : {}),
    ...(tags && tags.length > 0 ? { tags } : {}),
  };
}

/** Serialize any extracted card (Tavern V2/V3 PNG or Backyard AI .byaf) into clean Tavern V2 JSON. */
export function characterCardToTavernV2Json(card: ParsedCharacterCard): string {
  return JSON.stringify(
    {
      spec: "chara_card_v2",
      spec_version: "2.0",
      data: {
        name: card.name,
        description: card.description ?? "",
        personality: card.personality ?? "",
        scenario: card.scenario ?? "",
        first_mes: card.firstMessage ?? "",
        mes_example: "",
        creator_notes: card.creatorNotes ?? "",
        tags: card.tags ?? [],
      },
    },
    null,
    2,
  );
}

function normalizeMessage(raw: unknown, fallbackCharacter: string): ParsedChatMessage | null {
  const rec = asRecord(raw);
  if (!rec) return null;

  // Character.AI v2 turn shape: { author: { name, is_human }, candidates: [{ raw_content }] }
  const author = asRecord(rec.author);
  const candidates = Array.isArray(rec.candidates) ? rec.candidates : null;
  const primaryCandidateId = asString(rec.primary_candidate_id);
  let text =
    asString(rec.text) ||
    asString(rec.content) ||
    asString(rec.message) ||
    asString(rec.raw_content) ||
    asString(rec.mes);

  if (!text && candidates && candidates.length > 0) {
    const picked =
      candidates
        .map(asRecord)
        .find((c) => c && primaryCandidateId && asString(c.candidate_id) === primaryCandidateId) ??
      asRecord(candidates[0]);
    text = asString(picked?.raw_content) || asString(picked?.text) || asString(picked?.content);
  }

  const outputs = Array.isArray(rec.outputs) ? rec.outputs : null;
  if (!text && outputs && outputs.length > 0) {
    const firstOut = asRecord(outputs[0]);
    text = asString(firstOut?.text) || asString(firstOut?.content) || asString(outputs[0]);
  }

  if (!text) return null;

  const isHumanFlag =
    typeof rec.is_human === "boolean"
      ? rec.is_human
      : typeof rec.is_user === "boolean"
        ? rec.is_user
        : typeof author?.is_human === "boolean"
          ? author.is_human
          : null;

  const rawRole = (asString(rec.role) || asString(rec.type)).toLowerCase();
  const srcChar = asRecord(rec.src__character) ?? asRecord(rec.src_char);
  const senderFromRecord =
    asString(author?.name) ||
    asString(rec.src__name) ||
    asString(rec.sender) ||
    asString(rec.name) ||
    asString(srcChar?.participant__name) ||
    asString(srcChar?.name);

  let role: ParsedChatMessage["role"] = "character";
  if (rawRole === "system") {
    role = "system";
  } else if (
    isHumanFlag === true ||
    rawRole === "user" ||
    rawRole === "human" ||
    /^you$/i.test(senderFromRecord)
  ) {
    role = "user";
  } else if (isHumanFlag === false || rawRole === "assistant" || rawRole === "bot" || rawRole === "character") {
    role = "character";
  }

  const sender =
    senderFromRecord || (role === "user" ? "You" : fallbackCharacter || "Character");
  const timestamp =
    asString(rec.create_time) ||
    asString(rec.created_at) ||
    asString(rec.timestamp) ||
    asString(rec.send_date) ||
    undefined;

  return { sender, role, text, ...(timestamp ? { timestamp } : {}) };
}

function extractConversationsFromJson(raw: unknown): ParsedConversation[] {
  const conversations: ParsedConversation[] = [];

  const pushConv = (
    rawMessages: unknown[],
    titleHint: string,
    charHint: string,
    idHint: string,
    updatedAt?: string,
  ) => {
    const messages = rawMessages
      .map((m) => normalizeMessage(m, charHint))
      .filter((m): m is ParsedChatMessage => Boolean(m));
    if (messages.length === 0) return;

    const firstChar =
      charHint ||
      messages.find((m) => m.role === "character" && !/^you$/i.test(m.sender))?.sender ||
      "Character";
    const title = titleHint || `Chat with ${firstChar}`;
    conversations.push({
      id: idHint || `conv-${conversations.length + 1}`,
      title,
      characterName: firstChar,
      messages,
      ...(updatedAt ? { updatedAt } : {}),
    });
  };

  const inspectConversationNode = (node: unknown, idx: number) => {
    const rec = asRecord(node);
    if (!rec) return;

    const charObj = asRecord(rec.character) ?? asRecord(rec.src_char) ?? asRecord(rec.bot);
    const charName =
      asString(rec.character_name) ||
      asString(rec.char_name) ||
      asString(rec.bot_name) ||
      asString(charObj?.name) ||
      asString(charObj?.participant__name) ||
      "";
    const title = asString(rec.title) || asString(rec.name) || (charName ? `Chat with ${charName}` : "");
    const id = asString(rec.external_id) || asString(rec.chat_id) || asString(rec.id) || `chat-${idx + 1}`;
    const updatedAt = asString(rec.last_interaction) || asString(rec.updated_at) || asString(rec.create_time) || undefined;

    const messageArrays = [rec.msgs, rec.messages, rec.turns, rec.history, rec.chat];
    for (const candidate of messageArrays) {
      if (Array.isArray(candidate) && candidate.length > 0) {
        pushConv(candidate, title, charName, id, updatedAt);
        return;
      }
    }
  };

  if (Array.isArray(raw)) {
    // Either an array of messages OR an array of conversation objects.
    const looksLikeMessages = raw.some((item) => {
      const r = asRecord(item);
      return Boolean(r && (r.text || r.content || r.mes || r.raw_content || r.candidates));
    });
    if (looksLikeMessages) {
      pushConv(raw, "", "", "chat-1");
    } else {
      raw.forEach((item, idx) => inspectConversationNode(item, idx));
    }
    return conversations;
  }

  const root = asRecord(raw);
  if (!root) return conversations;

  const listKeys = ["histories", "chats", "conversations", "exported_chats", "data"];
  for (const key of listKeys) {
    const val = root[key];
    if (Array.isArray(val)) {
      val.forEach((item, idx) => inspectConversationNode(item, idx));
      if (conversations.length > 0) return conversations;
    } else if (asRecord(val)) {
      // Map of external_id -> conversation object
      Object.entries(val as Record<string, unknown>).forEach(([k, v], idx) => {
        const rec = asRecord(v);
        if (rec) {
          inspectConversationNode({ ...rec, id: rec.id ?? k }, idx);
        } else if (Array.isArray(v)) {
          pushConv(v, k, "", k);
        }
      });
      if (conversations.length > 0) return conversations;
    }
  }

  inspectConversationNode(root, 0);
  return conversations;
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "\n")
    .replace(/<style[\s\S]*?<\/style>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Scrub platform UI noise lines from raw web copy-pastes (Character.AI, PolyBuzz, Talkie, Chai, Janitor, SpicyChat). */
export function scrubPlatformUiNoise(rawText: string): string {
  const NOISE_EXACT = new Set([
    "c.ai",
    "character.ai",
    "polybuzz",
    "polybuzz ai",
    "poly.ai",
    "talkie",
    "talkie ai",
    "chai",
    "spicychat",
    "janitorai",
    "janitor ai",
    "edited",
    "regenerate",
    "copy",
    "copied",
    "play",
    "pause",
    "rewind",
    "pin",
    "delete",
    "edit",
    "share",
    "report",
    "like",
    "dislike",
    "swipe",
    "new chat",
    "start new chat",
    "download app",
    "get the app",
    "open in app",
    "today",
    "yesterday",
  ]);
  const NOISE_PATTERNS = [
    /^remember:\s*everything characters say is made up!?$/i,
    /^this is a\.?i\.? and not a real person\.?.*$/i,
    /^treat everything (?:it|the character) says as fiction\.?$/i,
    /^\d+\s*\/\s*\d+$/, // swipe counter "1 / 30"
    /^(?:1[0-2]|0?[1-9]):[0-5]\d\s*(?:am|pm)$/i, // standalone time "2:14 PM"
    /^@\w{2,30}$/, // standalone handle line
    /^(?:send a message|type a message|message\s+.+)\.\.\.?$/i,
  ];

  return rawText
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((rawLine) => {
      const t = rawLine.trim();
      if (!t) return true;
      if (NOISE_EXACT.has(t.toLowerCase())) return false;
      if (NOISE_PATTERNS.some((re) => re.test(t))) return false;
      return true;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Parse pasted text logs from PolyBuzz, Chai, Talkie, Character.AI web copy-paste, or Markdown transcripts. */
export function parsePlainTextTranscript(rawText: string, fileName?: string): ParsedExportResult {
  const isHtml = /<(?:html|body|div|p|article)\b/i.test(rawText);
  const text = scrubPlatformUiNoise(isHtml ? stripHtmlTags(rawText) : rawText);

  const lines = text.split("\n");
  const messages: ParsedChatMessage[] = [];
  const linePattern = /^(?:\[([^\]]{3,32})\]\s*)?(?:\*\*|__)?([A-Za-z0-9 _.'-]{1,40})(?:\*\*|__)?\s*:\s*(.+)$/;
  const NUMBER_WORDS =
    "(?:\\d+|[ivx]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|first|second|third|fourth|fifth)";
  // Never misread AO3/Wattpad metadata or chapter headers ("Chapter One: The Bell", "Summary: ...") as chat speakers.
  const proseMetaLabelRe = new RegExp(
    `^(?:https?|note|notes|author'?s?\\s+notes?|warning|warnings|archive\\s+warnings?|date|published|updated|exported|source|chapter(?:\\s+${NUMBER_WORDS})?|part(?:\\s+${NUMBER_WORDS})?|prologue|epilogue|interlude|act(?:\\s+${NUMBER_WORDS})?|scene(?:\\s+${NUMBER_WORDS})?|summary|fandom|fandoms|rating|category|categories|relationship|relationships|character|characters|additional\\s+tags|tags|language|words|chapters|collections|bookmarks|kudos|hits|title|author|by|status|genre|blurb)$`,
    "i",
  );

  // Detect chat speaker lines ("Speaker: text" or repeated bare "Speaker\ntext") vs story prose.
  const colonSpeakerCounts = new Map<string, number>();
  let colonSpeakerHits = 0;
  for (const l of lines) {
    const m = l.trim().match(linePattern);
    if (!m) continue;
    const speaker = m[2].trim();
    if (proseMetaLabelRe.test(speaker)) continue;
    // Skip prose clauses before a colon like "Mara knew one thing: ..." (>3 words or lowercase start).
    const words = speaker.split(/\s+/).filter(Boolean);
    if (words.length > 3 || /^[a-z]/.test(speaker)) continue;
    colonSpeakerHits += 1;
    const key = speaker.toLowerCase();
    colonSpeakerCounts.set(key, (colonSpeakerCounts.get(key) ?? 0) + 1);
  }
  const hasRepeatedColonSpeaker = [...colonSpeakerCounts.values()].some((count) => count >= 2);

  const bareLineCounts = new Map<string, number>();
  for (const l of lines) {
    const t = l.trim();
    if (
      t.length >= 2 &&
      t.length <= 32 &&
      !/[.!?,"“”*]/.test(t) &&
      /^[A-Za-z][A-Za-z0-9 _.'-]{1,31}$/.test(t)
    ) {
      bareLineCounts.set(t, (bareLineCounts.get(t) ?? 0) + 1);
    }
  }
  const repeatedBareSpeakers = new Set(
    [...bareLineCounts.entries()]
      .filter(([name, count]) => count >= 2 || /^(you|me|user|reader)$/i.test(name))
      .map(([name]) => name.toLowerCase()),
  );
  const useBareSpeakerLines = colonSpeakerHits < 2 && repeatedBareSpeakers.size >= 2;

  // Prose / fanfic path: route to parseProseStoryText unless lines clearly match chat format
  // (repeated bare speakers, repeated colon speaker, >=25% speaker-prefixed lines, or short single-greeting paste).
  const nonEmptyLines = lines.map((l) => l.trim()).filter(Boolean);
  const looksLikeColonChat =
    colonSpeakerHits >= 1 &&
    (hasRepeatedColonSpeaker ||
      colonSpeakerHits / Math.max(1, nonEmptyLines.length) >= 0.25 ||
      nonEmptyLines.length <= 2);
  if (!useBareSpeakerLines && !looksLikeColonChat && (text.length >= 120 || nonEmptyLines.length >= 2)) {
    return parseProseStoryText(text, fileName);
  }

  let current: ParsedChatMessage | null = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (current) current.text += "\n";
      continue;
    }

    if (useBareSpeakerLines && repeatedBareSpeakers.has(line.toLowerCase())) {
      if (current) {
        current.text = current.text.trim();
        if (current.text) messages.push(current);
      }
      const isUser = /^(you|me|user|human|reader|y\/n)$/i.test(line);
      current = {
        sender: line,
        role: isUser ? "user" : "character",
        text: "",
      };
      continue;
    }

    const match = line.match(linePattern);
    if (match) {
      const [, ts, speakerRaw, content] = match;
      const speaker = speakerRaw.trim();
      if (!proseMetaLabelRe.test(speaker)) {
        if (current) {
          current.text = current.text.trim();
          if (current.text) messages.push(current);
        }
        const isUser = /^(you|me|user|human|reader|y\/n)$/i.test(speaker);
        current = {
          sender: speaker,
          role: isUser ? "user" : "character",
          text: content.trim(),
          ...(ts ? { timestamp: ts.trim() } : {}),
        };
        continue;
      }
    }

    if (current) {
      current.text = current.text ? `${current.text.trimEnd()}\n${line}` : line;
    } else {
      current = { sender: "Character", role: "character", text: line };
    }
  }

  if (current) {
    current.text = current.text.trim();
    if (current.text) messages.push(current);
  }

  const charName =
    messages.find((m) => m.role === "character" && !/^character$/i.test(m.sender))?.sender ||
    (fileName ? fileName.replace(/\.[^.]+$/, "") : "Imported Character");

  return {
    format: isHtml ? "html-chat" : "pasted-chat",
    sourceLabel: isHtml ? "HTML chat archive" : "Pasted chat transcript",
    ...(fileName ? { fileName } : {}),
    conversations:
      messages.length > 0
        ? [
            {
              id: "pasted-1",
              title: `Transcript with ${charName}`,
              characterName: charName,
              messages,
            },
          ]
        : [],
    warnings:
      messages.length <= 1
        ? [
            "Only one continuous block was detected. For multi-turn formatting, use 'Name: message' lines or upload a Character.AI JSON/ZIP export.",
          ]
        : [],
  };
}

const CHAPTER_HEADING_RE =
  /^(?:chapter|part|prologue|epilogue|interlude|act)(?:\s+(?:\d+|[ivx]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|first|second|third|fourth|fifth))?(?:\s*[:.\-—]\s*.*)?$/i;

const AO3_PREFACE_BOILERPLATE_RE =
  /posted originally on the archive of our own|archiveofourown\.org\/works\/\d+/i;
const AO3_AFTERWORD_BOILERPLATE_RE =
  /please drop by the archive and comment|comment to let the creator know if you enjoyed/i;

function stripAo3ChapterNotes(text: string): string {
  const withoutEndNotes = text.replace(/\n+(?:Chapter\s+)?End\s+Notes\b[\s\S]*$/i, "").trim();
  return withoutEndNotes.length >= 40 ? withoutEndNotes : text.trim();
}

/** Parse AO3, Wattpad, or pasted story prose into clean chapter-ordered conversations without
 *  mangling chapter headings into fake chat speakers or losing the ending cliffhanger. */
export function parseProseStoryText(rawText: string, fileName?: string): ParsedExportResult {
  const lines = rawText.replace(/\r\n?/g, "\n").split("\n");
  let title = fileName ? fileName.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() : "";
  let author = "";
  let fandom = "";
  let summary = "";
  const tags: string[] = [];

  // Pull optional AO3 / Wattpad metadata lines from the top block before prose starts.
  let bodyStartIdx = 0;
  for (let i = 0; i < Math.min(lines.length, 20); i++) {
    const t = lines[i].trim();
    if (!t) {
      bodyStartIdx = i + 1;
      continue;
    }
    const meta = t.match(/^(title|author|by|fandom|fandoms|relationship|relationships|tags|additional tags|summary|blurb)\s*:\s*(.+)$/i);
    if (!meta) break;
    const key = meta[1].toLowerCase();
    const val = meta[2].trim();
    if (key === "title" && val) title = val;
    else if ((key === "author" || key === "by") && val) author = val;
    else if (key.startsWith("fandom") && val) fandom = val;
    else if ((key === "summary" || key === "blurb") && val) summary = val;
    else if (val) tags.push(...val.split(/[,;]/).map((s) => s.trim()).filter(Boolean));
    bodyStartIdx = i + 1;
  }

  const bodyLines = lines.slice(bodyStartIdx);
  const rawChapters: Array<{ title: string; paragraphs: string[] }> = [];
  let activeTitle = "";
  let activeParas: string[] = [];
  let paraBuf: string[] = [];

  const flushPara = () => {
    const joined = paraBuf.join(" ").replace(/\s+/g, " ").trim();
    if (joined) activeParas.push(joined);
    paraBuf = [];
  };
  const flushChapter = () => {
    flushPara();
    if (activeParas.length > 0) {
      rawChapters.push({
        title: activeTitle || `Chapter ${rawChapters.length + 1}`,
        paragraphs: activeParas,
      });
    }
    activeTitle = "";
    activeParas = [];
  };

  for (const rawLine of bodyLines) {
    const t = rawLine.trim();
    if (!t) {
      flushPara();
      continue;
    }
    if (t.length <= 90 && CHAPTER_HEADING_RE.test(t) && paraBuf.length === 0) {
      if (activeParas.length > 0) flushChapter();
      activeTitle = t;
      continue;
    }
    paraBuf.push(t);
  }
  flushChapter();

  if (!title) {
    title =
      (rawChapters[0]?.title && !/^Chapter 1$/i.test(rawChapters[0].title)
        ? rawChapters[0].title
        : rawChapters[0]?.paragraphs[0]?.slice(0, 64)) || "Imported Story";
  }

  const descriptionParts: string[] = [];
  if (fandom) descriptionParts.push(`Fandom: ${fandom}`);
  if (author) descriptionParts.push(`By ${author}`);
  if (summary) descriptionParts.push(summary);

  const conversations: ParsedConversation[] = rawChapters.map((ch, idx) => ({
    id: `prose-${idx + 1}`,
    title: rawChapters.length > 1 ? `${title} — ${ch.title}` : title,
    characterName: title,
    isProse: true,
    messages: ch.paragraphs.map((p) => ({
      sender: "Narrator",
      role: "character" as const,
      text: p,
    })),
  }));

  const latest = rawChapters[rawChapters.length - 1];
  const card: ParsedCharacterCard = {
    name: title.slice(0, 80),
    description: (descriptionParts.join(" · ") || latest?.paragraphs[0] || "").slice(0, 850),
    ...(summary ? { scenario: summary.slice(0, 500) } : {}),
    firstMessage: (latest?.paragraphs.slice(-2).join("\n\n") || "").slice(0, 600),
    ...(tags.length > 0 ? { tags: [...new Set(tags)].slice(0, 12) } : {}),
  };

  return {
    format: "prose-story",
    sourceLabel: rawChapters.length > 1 ? `Story prose (${rawChapters.length} chapters)` : "Story / Fanfic prose",
    ...(fileName ? { fileName } : {}),
    characterCard: card,
    conversations,
    warnings: [],
  };
}

/** Convert ordered chapters (from EPUB or extension handoff) into a clean ParsedExportResult. */
export function chaptersToExportResult(input: {
  title: string;
  author?: string;
  description?: string;
  tags?: readonly string[];
  sourceLabel?: string;
  fileName?: string;
  chapters: ReadonlyArray<{ title: string; text: string }>;
}): ParsedExportResult {
  const cleanTitle = input.title.trim() || "Imported Story";

  // Extract optional AO3 summary from Preface boilerplate before dropping AO3 Preface/Afterword shells.
  let extractedSummary = input.description?.trim() || "";
  const nonBoilerplate = input.chapters.filter((ch) => {
    if (AO3_PREFACE_BOILERPLATE_RE.test(ch.text)) {
      if (!extractedSummary) {
        const sm = ch.text.match(/\bSummary\b[:\s]*([\s\S]+?)(?:\n+(?:Notes|Chapter|Work Text)\b|$)/i);
        if (sm?.[1]?.trim()) {
          extractedSummary = sm[1].replace(/\s+/g, " ").trim().slice(0, 600);
        }
      }
      return false;
    }
    if (AO3_AFTERWORD_BOILERPLATE_RE.test(ch.text)) {
      return false;
    }
    return true;
  });
  const usableChapters = nonBoilerplate.length > 0 ? nonBoilerplate : input.chapters;

  const conversations: ParsedConversation[] = usableChapters
    .map((ch, idx): ParsedConversation | null => {
      const cleanedBody = stripAo3ChapterNotes(ch.text);
      const paragraphs = cleanedBody
        .replace(/\r\n?/g, "\n")
        .split(/\n{2,}/)
        .map((p) => p.replace(/\s+/g, " ").trim())
        .filter(Boolean);
      if (paragraphs.length === 0) return null;
      return {
        id: `chapter-${idx + 1}`,
        title: usableChapters.length > 1 ? `${cleanTitle} — ${ch.title || `Chapter ${idx + 1}`}` : cleanTitle,
        characterName: cleanTitle,
        isProse: true,
        messages: paragraphs.map((p) => ({
          sender: "Narrator",
          role: "character" as const,
          text: p,
        })),
      };
    })
    .filter((c): c is ParsedConversation => c !== null);

  const last = conversations[conversations.length - 1];
  const tailSnippet = last ? last.messages.slice(-2).map((m) => m.text).join("\n\n") : "";
  const firstSnippet = conversations[0]?.messages[0]?.text ?? "";
  const descParts: string[] = [];
  if (input.author) descParts.push(`By ${input.author}`);
  if (extractedSummary) descParts.push(extractedSummary);
  else if (firstSnippet) descParts.push(firstSnippet);
  const cleanTags = (input.tags ?? [])
    .map((t) => t.trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, 12);

  return {
    format: "prose-story",
    sourceLabel: input.sourceLabel || `EPUB / Story (${conversations.length} chapter${conversations.length === 1 ? "" : "s"})`,
    ...(input.fileName ? { fileName: input.fileName } : {}),
    characterCard: {
      name: cleanTitle.slice(0, 80),
      description: descParts.join(" · ").slice(0, 850),
      ...(extractedSummary ? { scenario: extractedSummary.slice(0, 500) } : {}),
      firstMessage: tailSnippet.slice(0, 600),
      ...(cleanTags.length > 0 ? { tags: [...new Set(cleanTags)] } : {}),
    },
    conversations,
    warnings: [],
  };
}

/** Main text entry point: detects JSON (C.AI / Tavern V2 / JSONL) vs HTML/plain chat transcripts. */
export function parseExportText(rawText: string, fileName?: string): ParsedExportResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      format: "unknown",
      sourceLabel: "Empty input",
      conversations: [],
      warnings: ["Paste a chat log or drop a Character.AI, PolyBuzz, Chai, or Tavern V2 file to begin."],
    };
  }

  // Attempt JSON or JSONL parsing first.
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      // Try JSONL (one JSON object per line, used by SillyTavern `.jsonl` chat logs).
      const lines = trimmed
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const objs: unknown[] = [];
      let ok = true;
      for (const line of lines) {
        try {
          objs.push(JSON.parse(line));
        } catch {
          ok = false;
          break;
        }
      }
      if (ok && objs.length > 0) parsed = objs;
    }

    if (parsed !== null) {
      const rootObj = asRecord(parsed);
      const card = rootObj ? parseTavernCardObject(rootObj) : null;
      const conversations = extractConversationsFromJson(parsed);

      if (card && conversations.length === 0) {
        const isByaf =
          Boolean(fileName && fileName.toLowerCase().includes("byaf")) ||
          Boolean(rootObj && (typeof rootObj.persona === "string" || typeof rootObj.displayName === "string" || typeof rootObj.narrative === "string"));
        const opening = card.firstMessage
          ? [
              {
                id: "card-opening",
                title: `${card.name} — Character Card`,
                characterName: card.name,
                messages: [
                  {
                    sender: card.name,
                    role: "character" as const,
                    text: card.firstMessage,
                  },
                ],
              },
            ]
          : [];
        return {
          format: isByaf ? "backyard-byaf" : "tavern-card-v2",
          sourceLabel: isByaf
            ? "Backyard AI (.byaf) Character Card"
            : "Tavern V2 / V3 Character Card",
          ...(fileName ? { fileName } : {}),
          characterCard: card,
          conversations: opening,
          warnings: [],
        };
      }

      if (conversations.length > 0) {
        return {
          format: "character-ai-json",
          sourceLabel: "Character.AI / JSON Chat Export",
          ...(fileName ? { fileName } : {}),
          ...(card ? { characterCard: card } : {}),
          conversations,
          warnings: [],
        };
      }
    }
  }

  return parsePlainTextTranscript(trimmed, fileName);
}

/** Merge multiple files (e.g. extracted from a Character.AI ZIP archive) into one viewer payload. */
export function mergeParsedExports(
  results: ParsedExportResult[],
  archiveName?: string,
): ParsedExportResult {
  const conversations: ParsedConversation[] = [];
  const warnings: string[] = [];
  let characterCard: ParsedCharacterCard | undefined;

  for (const res of results) {
    if (!characterCard && res.characterCard) characterCard = res.characterCard;
    for (const conv of res.conversations) {
      conversations.push({
        ...conv,
        id: `${conversations.length + 1}-${conv.id}`,
      });
    }
    warnings.push(...res.warnings);
  }

  const allProse =
    conversations.length > 0 && conversations.every((c) => Boolean(c.isProse));

  return {
    format: allProse
      ? "prose-story"
      : conversations.length > 0
        ? "character-ai-json"
        : characterCard
          ? "tavern-card-v2"
          : "unknown",
    sourceLabel: archiveName ? `Archive: ${archiveName}` : allProse ? `Story prose (${conversations.length} chapters)` : "Combined chat export",
    ...(archiveName ? { fileName: archiveName } : {}),
    ...(characterCard ? { characterCard } : {}),
    conversations,
    warnings: conversations.length > 0 || characterCard ? [] : warnings.slice(0, 3),
  };
}

/** Format a parsed conversation into clean, readable Markdown for local backup. */
export function conversationToMarkdown(
  conversation: ParsedConversation,
  characterCard?: ParsedCharacterCard,
): string {
  const lines: string[] = [`# ${conversation.title}`, ""];
  if (conversation.updatedAt) {
    lines.push(`*Last updated: ${conversation.updatedAt}*`, "");
  }
  if (characterCard) {
    lines.push("## Character Profile", "");
    lines.push(`- **Name:** ${characterCard.name}`);
    if (characterCard.personality) lines.push(`- **Personality:** ${characterCard.personality}`);
    if (characterCard.scenario) lines.push(`- **Scenario:** ${characterCard.scenario}`);
    if (characterCard.description) {
      lines.push("", characterCard.description);
    }
    lines.push("", "---", "");
  }
  lines.push("## Chat Log", "");
  for (const msg of conversation.messages) {
    const ts = msg.timestamp ? ` *(${msg.timestamp})*` : "";
    lines.push(`**${msg.sender}**${ts}:`, "", msg.text, "");
  }
  return lines.join("\n").trim() + "\n";
}

/** Format a parsed conversation into plain text for universal archival. */
export function conversationToPlainText(conversation: ParsedConversation): string {
  const header = `${conversation.title}\n${"=".repeat(Math.min(60, conversation.title.length))}\n\n`;
  const body = conversation.messages
    .map((msg) => `${msg.timestamp ? `[${msg.timestamp}] ` : ""}${msg.sender}: ${msg.text}`)
    .join("\n\n");
  return `${header}${body}\n`;
}

/** Format a parsed conversation into a standalone dark-mode HTML archive readable offline anywhere. */
export function conversationToHtml(
  conversation: ParsedConversation,
  characterCard?: ParsedCharacterCard,
): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const bubbles = conversation.messages
    .map((m) => {
      const cls = m.role === "user" ? "msg user" : "msg char";
      const ts = m.timestamp ? `<span class="ts">${esc(m.timestamp)}</span>` : "";
      return `<article class="${cls}"><header><strong>${esc(m.sender)}</strong>${ts}</header><p>${esc(m.text).replace(/\n/g, "<br/>")}</p></article>`;
    })
    .join("\n");
  const cardBlock = characterCard
    ? `<section class="card"><h2>Character Profile: ${esc(characterCard.name)}</h2>${characterCard.description ? `<p>${esc(characterCard.description)}</p>` : ""}${characterCard.scenario ? `<p><strong>Scenario:</strong> ${esc(characterCard.scenario)}</p>` : ""}</section>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(conversation.title)}</title>
<style>
body{margin:0;background:#0e0c14;color:#f2ecf4;font:15px/1.65 system-ui,-apple-system,sans-serif;padding:28px 16px}
main{max-width:740px;margin:0 auto}
h1{font-size:24px;margin:0 0 6px}
.meta{color:#9f95ad;font-size:13px;margin:0 0 24px}
.card{background:#181423;border:1px solid #2e2740;border-radius:14px;padding:16px 18px;margin-bottom:20px}
.card h2{margin:0 0 8px;font-size:14px;text-transform:uppercase;letter-spacing:.06em;color:#f4a9bc}
.msg{border-radius:14px;padding:14px 16px;margin-bottom:12px;border:1px solid #2b243b}
.msg.char{background:#171320;margin-right:28px}
.msg.user{background:#261828;border-color:#593148;margin-left:28px}
.msg header{display:flex;justify-content:space-between;font-size:12px;margin-bottom:6px;color:#f4a9bc}
.msg.char header{color:#d7cee6}
.ts{color:#8f85a0;font-weight:400}
.msg p{margin:0;white-space:pre-wrap}
</style>
</head>
<body>
<main>
<h1>${esc(conversation.title)}</h1>
<p class="meta">${conversation.messages.length} turns · Saved locally offline with Ouba</p>
${cardBlock}
${bubbles}
</main>
</body>
</html>`;
}

/** Synthesize a portable Tavern V2 character card even from raw PolyBuzz / Talkie / Chai / C.AI transcripts. */
export function synthesizeCharacterCard(
  conversation: ParsedConversation | null,
  existingCard?: ParsedCharacterCard,
): ParsedCharacterCard | null {
  if (existingCard) return existingCard;
  if (!conversation || conversation.messages.length === 0) return null;

  const charMessages = conversation.messages.filter((m) => m.role === "character");
  const firstMessage = charMessages[0]?.text ?? conversation.messages[0]?.text ?? "";
  const voiceSamples = charMessages
    .slice(0, 4)
    .map((m) => m.text.replace(/\s+/g, " ").slice(0, 220))
    .join("\n\n");
  const recentContext = conversation.messages
    .slice(-6)
    .map((m) => `${m.sender}: ${m.text.replace(/\s+/g, " ").slice(0, 180)}`)
    .join("\n");

  return {
    name: conversation.characterName || "Imported Character",
    description: `Imported character card synthesized locally from "${conversation.title}".\n\nVoice & dialogue samples:\n${voiceSamples}`.slice(0, 1800),
    scenario: `Continue directly from recent story events:\n${recentContext}`.slice(0, 1200),
    firstMessage: firstMessage.slice(0, 800),
    creatorNotes: "Exported locally with Ouba AI Chat Importer (https://www.ouba.art/tools/ai-chat-importer).",
    tags: ["imported", "interactive-story"],
  };
}

// IEEE CRC32 table for valid PNG chunks (IHDR / IDAT / tEXt / IEND).
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function encodeBase64Utf8(str: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(str, "utf8").toString("base64");
  }
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const checksum = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, checksum, false);
  return out;
}

// Valid minimal 1x1 obsidian-plum PNG (#141118) used when no custom canvas portrait PNG is supplied.
const MINIMAL_OBSIDIAN_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0x10, 0x11, 0x14, 0x00,
  0x00, 0x00, 0x3b, 0x00, 0x26, 0x5c, 0xa3, 0x5b,
  0x82, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

/** Embed a Tavern V2 `chara` tEXt chunk into any valid PNG (or fallback obsidian-plum card PNG). */
export function encodeTavernCardPngBytes(
  card: ParsedCharacterCard,
  basePngBytes: Uint8Array = MINIMAL_OBSIDIAN_PNG,
): Uint8Array {
  const json = characterCardToTavernV2Json(card);
  const b64 = encodeBase64Utf8(json);
  const encoder = new TextEncoder();
  const keyword = encoder.encode("chara");
  const payload = encoder.encode(b64);
  const textData = new Uint8Array(keyword.length + 1 + payload.length);
  textData.set(keyword, 0);
  textData[keyword.length] = 0;
  textData.set(payload, keyword.length + 1);
  const textChunk = makePngChunk("tEXt", textData);

  // Strip any existing `chara` / `ccv3` chunks and insert our fresh tEXt chunk right before IEND.
  const view = new DataView(basePngBytes.buffer, basePngBytes.byteOffset, basePngBytes.byteLength);
  const chunks: Uint8Array[] = [basePngBytes.subarray(0, 8)];
  let offset = 8;
  let inserted = false;

  while (offset + 12 <= basePngBytes.length) {
    const len = view.getUint32(offset, false);
    const type = String.fromCharCode(
      basePngBytes[offset + 4],
      basePngBytes[offset + 5],
      basePngBytes[offset + 6],
      basePngBytes[offset + 7],
    );
    const chunkEnd = offset + 12 + len;
    if (chunkEnd > basePngBytes.length) break;

    if (type === "IEND") {
      chunks.push(textChunk);
      inserted = true;
      chunks.push(basePngBytes.subarray(offset, chunkEnd));
      break;
    }

    if (type === "tEXt") {
      const dataSlice = basePngBytes.subarray(offset + 8, offset + 8 + len);
      const sep = dataSlice.indexOf(0);
      const kw = sep > 0 ? new TextDecoder("latin1").decode(dataSlice.subarray(0, sep)).toLowerCase() : "";
      if (kw === "chara" || kw === "ccv3") {
        offset = chunkEnd;
        continue;
      }
    }

    chunks.push(basePngBytes.subarray(offset, chunkEnd));
    offset = chunkEnd;
  }

  if (!inserted) {
    chunks.push(textChunk);
    chunks.push(makePngChunk("IEND", new Uint8Array(0)));
  }

  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/** Build a tail-preserving Ouba continuation prompt (<= QUICK_PRIVATE_MAX_CHARS) from an
 *  imported chat or prose chapter. Builds a bounded metadata header + footer first, then fills
 *  the remaining budget backwards from the END so the cliffhanger / newest turn is never dropped. */
export function buildOubaContinuationPrompt(
  conversation: ParsedConversation | null,
  characterCard?: ParsedCharacterCard,
  sourcePlatform?: string,
): string {
  const headerParts: string[] = [];
  const name = (characterCard?.name || conversation?.characterName || "My story").trim().slice(0, 80);
  const fromHint = sourcePlatform ? ` (migrated from ${sourcePlatform.trim().slice(0, 48)})` : "";
  headerParts.push(`Continue my private interactive story featuring ${name}${fromHint}.`);

  if (characterCard?.description) {
    headerParts.push(`Character profile: ${characterCard.description.slice(0, 900)}`);
  }
  if (characterCard?.personality) {
    headerParts.push(`Personality & voice: ${characterCard.personality.slice(0, 400)}`);
  }
  if (characterCard?.scenario) {
    headerParts.push(`Setting & scenario: ${characterCard.scenario.slice(0, 500)}`);
  }
  if (characterCard?.tags && characterCard.tags.length > 0) {
    const cleanTags = characterCard.tags
      .slice(0, 12)
      .map((t) => t.trim().slice(0, 40))
      .filter(Boolean);
    if (cleanTags.length > 0) headerParts.push(`Tags: ${cleanTags.join(", ")}`);
  }

  const footer =
    "Keep the story private to me, maintain strong character voice and slow-burn memory.";
  const header = headerParts.join("\n\n");
  const isProse = Boolean(conversation?.isProse);
  const sectionLead = isProse
    ? "Pick up interactively right after this ending scene:\n"
    : "Pick up cleanly right after these recent moments:\n";
  const joiner = isProse ? "\n\n" : "\n";

  // Reserve exact character budget for header, footer, separators, and section lead so the
  // finished string fits QUICK_PRIVATE_MAX_CHARS cleanly without slicing the ending.
  const overhead = header.length + footer.length + sectionLead.length + 8;
  const bodyBudget = Math.max(400, QUICK_PRIVATE_MAX_CHARS - overhead);

  let middleSection = "";
  if (conversation && conversation.messages.length > 0) {
    const blocks = isProse
      ? conversation.messages
          .flatMap((m) => m.text.replace(/\r\n?/g, "\n").split(/\n{2,}/))
          .map((p) => p.replace(/\s+/g, " ").trim())
          .filter(Boolean)
      : conversation.messages.slice(-16).map((m) => {
          const cleanText = m.text.replace(/\s+/g, " ").trim();
          return `${m.sender}: ${cleanText}`;
        });

    const picked: string[] = [];
    let used = 0;
    for (let i = blocks.length - 1; i >= 0; i--) {
      const block = blocks[i];
      const addLen = block.length + (picked.length > 0 ? joiner.length : 0);
      if (used + addLen <= bodyBudget) {
        picked.push(block);
        used += addLen;
      } else if (picked.length === 0) {
        picked.push(block.slice(-bodyBudget).trim());
        break;
      } else {
        break;
      }
    }
    picked.reverse();
    middleSection = `${sectionLead}${picked.join(joiner)}`;
  } else if (characterCard?.firstMessage) {
    middleSection = `Opening voice / hook: ${characterCard.firstMessage.slice(0, Math.min(1200, bodyBudget))}`;
  }

  return [header, middleSection, footer].filter(Boolean).join("\n\n").trim();
}

export const SAMPLE_EXPORT_TRANSCRIPT = `Julian Vance: You stayed after the auction gavel fell. Everyone else cleared the ballroom twenty minutes ago.
You: You left your coat on the balcony rail. I figured you were either coming back for it or vanishing before midnight.
Julian Vance: *He leans against the marble doorframe, rain tapping the glass behind him, a faint smirk tugging at the corner of his mouth.* Always keeping track of my exits. You know the board still thinks we're rivals.
You: Let them think that. Tell me what was inside the envelope you slipped into my pocket before the toast.
Julian Vance: The deed to the bookshop on Mercer Street — and the one promise I never broke. Open it when you're ready to stop pretending we're enemies.`;
