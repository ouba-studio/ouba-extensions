/* Pure, deterministic client-side engine for Ouba's Free Multi-Voice Story & Fanfic Audiobook Studio.
 *
 * Zero server cost, zero external dependencies:
 * - Splits pasted stories, AO3/EPUB chapters, and rescued AI chats into ordered multi-voice segments
 *   (Narrator + distinct Character voices — separating *action prose* from spoken dialogue!).
 * - Assigns natural Kokoro-82M neural voices per speaker with customizable casting.
 * - Encodes 24 kHz mono Float32 PCM segments into downloadable .wav audiobook files with natural pauses.
 * - Builds a vivid continuation prompt so listeners can jump into any chapter interactively in Ouba.
 */

import { parseExportText, type ParsedConversation } from "./chat-export-parser";

export interface KokoroVoicePreset {
  id: string;
  label: string;
  accent: "US" | "UK";
  gender: "female" | "male";
  vibe: string;
}

export const KOKORO_VOICES: readonly KokoroVoicePreset[] = [
  { id: "af_heart", label: "Heart (Warm Narrator)", accent: "US", gender: "female", vibe: "Warm, intimate literary narration" },
  { id: "af_bella", label: "Bella (Expressive Female)", accent: "US", gender: "female", vibe: "Expressive romance heroine" },
  { id: "af_nicole", label: "Nicole (Soft Whisper)", accent: "US", gender: "female", vibe: "Soft, close late-night tone" },
  { id: "af_sky", label: "Sky (Bright Female)", accent: "US", gender: "female", vibe: "Clear, lively character voice" },
  { id: "bf_emma", label: "Emma (British Female)", accent: "UK", gender: "female", vibe: "Crisp British period/fantasy" },
  { id: "bf_isabella", label: "Isabella (Velvet British)", accent: "UK", gender: "female", vibe: "Poised dark-romance tone" },
  { id: "am_adam", label: "Adam (Deep Male Lead)", accent: "US", gender: "male", vibe: "Deep, brooding rival / lead" },
  { id: "am_michael", label: "Michael (Warm Male)", accent: "US", gender: "male", vibe: "Steady, grounded male lead" },
  { id: "am_fenrir", label: "Fenrir (Intense Male)", accent: "US", gender: "male", vibe: "Dramatic fantasy / thriller" },
  { id: "bm_george", label: "George (British Male)", accent: "UK", gender: "male", vibe: "Refined British narrator / duke" },
  { id: "bm_fable", label: "Fable (Dramatic British)", accent: "UK", gender: "male", vibe: "Theatrical audiobook voice" },
  { id: "bm_lewis", label: "Lewis (Low British Male)", accent: "UK", gender: "male", vibe: "Low, measured slow-burn lead" },
] as const;

export const DEFAULT_NARRATOR_VOICE = "af_heart";
const CHARACTER_VOICE_CYCLE = [
  "am_adam",
  "af_bella",
  "bm_george",
  "bf_emma",
  "am_michael",
  "af_sky",
  "bm_lewis",
  "bf_isabella",
] as const;

export interface AudioSpeaker {
  key: string;
  label: string;
  role: "narrator" | "character";
  segmentCount: number;
  wordCount: number;
  defaultVoiceId: string;
}

export interface AudioSegment {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  speakerKey: string;
  speakerLabel: string;
  role: "narrator" | "character";
  text: string;
  wordCount: number;
}

export interface ParsedAudiobookScript {
  title: string;
  mode: "prose" | "chat";
  chapters: Array<{ index: number; title: string; segmentCount: number; wordCount: number }>;
  speakers: AudioSpeaker[];
  segments: AudioSegment[];
  totalWords: number;
  estimatedMinutes: number;
}

const MAX_SEGMENT_CHARS = 380;

function countWords(text: string): number {
  const m = text.trim().match(/\S+/g);
  return m ? m.length : 0;
}

function normalizeSpeakerKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "character";
}

/** Chunk long prose paragraphs into natural sentence-aligned audio segments <= MAX_SEGMENT_CHARS. */
export function splitIntoSpeechChunks(text: string, maxChars: number = MAX_SEGMENT_CHARS): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean.match(/[^.!?…]+(?:[.!?…]+["”’']?|$)/g) ?? [clean];
  const chunks: string[] = [];
  let buf = "";

  for (const rawSentence of sentences) {
    const s = rawSentence.trim();
    if (!s) continue;
    if (buf && buf.length + 1 + s.length > maxChars) {
      chunks.push(buf);
      buf = "";
    }
    if (s.length <= maxChars) {
      buf = buf ? `${buf} ${s}` : s;
    } else {
      // Split unusually long run-on sentences on commas/semicolons or word boundaries.
      const subParts = s.split(/(?<=[,;—])\s+/);
      for (const part of subParts) {
        if (buf && buf.length + 1 + part.length > maxChars) {
          chunks.push(buf);
          buf = "";
        }
        if (part.length <= maxChars) {
          buf = buf ? `${buf} ${part}` : part;
        } else {
          const words = part.split(/\s+/);
          for (const w of words) {
            if (buf && buf.length + 1 + w.length > maxChars) {
              chunks.push(buf);
              buf = w;
            } else {
              buf = buf ? `${buf} ${w}` : w;
            }
          }
        }
      }
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

/** Split an AI roleplay turn into *narrated action* vs. spoken character dialogue so each gets its own voice. */
export function splitRoleplayTurn(text: string): Array<{ kind: "narrator" | "dialogue"; text: string }> {
  const pieces: Array<{ kind: "narrator" | "dialogue"; text: string }> = [];
  const regex = /(\*[^*\n]{2,600}\*)/g;
  let lastIndex = 0;

  for (const match of text.matchAll(regex)) {
    const idx = match.index ?? 0;
    const before = text.slice(lastIndex, idx).trim();
    if (before) pieces.push({ kind: "dialogue", text: before.replace(/^["“]|["”]$/g, "").trim() });
    const action = match[1].slice(1, -1).trim();
    if (action) pieces.push({ kind: "narrator", text: action });
    lastIndex = idx + match[0].length;
  }

  const tail = text.slice(lastIndex).trim();
  if (tail) pieces.push({ kind: "dialogue", text: tail.replace(/^["“]|["”]$/g, "").trim() });

  return pieces.filter((p) => p.text.length > 0);
}

const DIALOGUE_VERB =
  "(?:said|asked|whispered|murmured|replied|snapped|muttered|sighed|laughed|growled|called|answered|breathed|added|teased|warned|promised|exclaimed|continued|shouted|insisted|admitted|hissed|drawled|stammered|chuckled|grinned|smirked)";
const SPEAKER_AFTER_RE = new RegExp(
  `^[,\\s]*(?:([A-Z][a-z]{1,18})\\s+${DIALOGUE_VERB}\\b|${DIALOGUE_VERB}\\s+([A-Z][a-z]{1,18})\\b)`,
);
const SPEAKER_BEFORE_RE = new RegExp(
  `\\b([A-Z][a-z]{1,18})\\s+${DIALOGUE_VERB}[^.!?\\n]{0,40}[:,]?\\s*$`,
);
const PRONOUN_NON_NAMES = new Set([
  "He", "She", "They", "You", "We", "It", "The", "Then", "When", "After", "Before", "Still", "Just", "Even", "Only", "Her", "His", "Their", "My", "Our", "That", "This",
]);

const ACTION_BEAT_RE = /(?:^|[.!?]\s+)([A-Z][a-z]{1,18})\s+[a-z]{2,18}[^.!?]{0,90}[.!?]?\s*$/;

function inferQuotedSpeaker(
  beforeQuote: string,
  afterQuote: string,
  knownCharacters: string[],
  lastSpeaker: string | null,
): string {
  const afterMatch = afterQuote.match(SPEAKER_AFTER_RE);
  const afterName = afterMatch?.[1] || afterMatch?.[2];
  if (afterName && !PRONOUN_NON_NAMES.has(afterName)) return afterName;

  const beforeMatch = beforeQuote.match(SPEAKER_BEFORE_RE);
  const beforeName = beforeMatch?.[1];
  if (beforeName && !PRONOUN_NON_NAMES.has(beforeName)) return beforeName;

  // Handle prose action beats immediately preceding dialogue (e.g. "Elena turned slowly. 'Were you followed?'").
  const actionMatch = beforeQuote.trim().match(ACTION_BEAT_RE);
  const actionName = actionMatch?.[1];
  if (actionName && !PRONOUN_NON_NAMES.has(actionName)) return actionName;

  // Check pronoun cues when there are two active characters in the scene.
  if (knownCharacters.length >= 2 && lastSpeaker) {
    const other = knownCharacters.find((c) => c !== lastSpeaker);
    if (other && /^\s*(?:he|she|they)\s+/i.test(afterQuote)) {
      return other;
    }
  }

  return lastSpeaker || "Lead Character";
}

function finalizeScript(
  title: string,
  mode: "prose" | "chat",
  rawChapters: Array<{ index: number; title: string }>,
  segments: AudioSegment[],
): ParsedAudiobookScript {
  const speakerMap = new Map<string, AudioSpeaker>();
  let charVoiceCursor = 0;

  for (const seg of segments) {
    const existing = speakerMap.get(seg.speakerKey);
    if (existing) {
      existing.segmentCount += 1;
      existing.wordCount += seg.wordCount;
    } else {
      const voiceId =
        seg.role === "narrator"
          ? DEFAULT_NARRATOR_VOICE
          : CHARACTER_VOICE_CYCLE[charVoiceCursor++ % CHARACTER_VOICE_CYCLE.length];
      speakerMap.set(seg.speakerKey, {
        key: seg.speakerKey,
        label: seg.speakerLabel,
        role: seg.role,
        segmentCount: 1,
        wordCount: seg.wordCount,
        defaultVoiceId: voiceId,
      });
    }
  }

  const speakers = [...speakerMap.values()].sort((a, b) => {
    if (a.role === "narrator" && b.role !== "narrator") return -1;
    if (b.role === "narrator" && a.role !== "narrator") return 1;
    return b.wordCount - a.wordCount;
  });

  const chapters = rawChapters.map((ch) => {
    const chSegs = segments.filter((s) => s.chapterIndex === ch.index);
    return {
      index: ch.index,
      title: ch.title,
      segmentCount: chSegs.length,
      wordCount: chSegs.reduce((sum, s) => sum + s.wordCount, 0),
    };
  });

  const totalWords = segments.reduce((sum, s) => sum + s.wordCount, 0);
  const estimatedMinutes = Math.max(1, Math.round((totalWords / 155) * 10) / 10);

  return { title, mode, chapters, speakers, segments, totalWords, estimatedMinutes };
}

/** Convert a parsed AI chat conversation into a multi-voice audio drama script (Narrator + Characters). */
export function conversationToAudioScript(conversation: ParsedConversation): ParsedAudiobookScript {
  const segments: AudioSegment[] = [];
  let segSeq = 0;

  for (const msg of conversation.messages) {
    const parts = splitRoleplayTurn(msg.text);
    for (const part of parts) {
      const role = part.kind === "narrator" ? "narrator" : "character";
      const speakerLabel = role === "narrator" ? "Narrator" : msg.sender;
      const speakerKey = role === "narrator" ? "narrator" : normalizeSpeakerKey(msg.sender);
      for (const chunk of splitIntoSpeechChunks(part.text)) {
        segments.push({
          id: `seg-${++segSeq}`,
          chapterIndex: 0,
          chapterTitle: conversation.title,
          speakerKey,
          speakerLabel,
          role,
          text: chunk,
          wordCount: countWords(chunk),
        });
      }
    }
  }

  return finalizeScript(
    conversation.title,
    "chat",
    [{ index: 0, title: conversation.title }],
    segments,
  );
}

/** Parse pasted stories, fanfiction, EPUB chapters, or chat transcripts into a multi-voice script. */
export function parseStoryToAudioScript(options: {
  title?: string;
  rawText?: string;
  chapters?: ReadonlyArray<{ title: string; text: string }>;
  conversation?: ParsedConversation;
  forceMode?: "auto" | "prose" | "chat";
}): ParsedAudiobookScript {
  if (options.conversation && options.conversation.messages.length > 0 && options.forceMode !== "prose") {
    return conversationToAudioScript(options.conversation);
  }

  const rawText = (options.rawText ?? "").trim();

  // Auto-detect structured chat transcripts when no multi-chapter book was supplied.
  if (
    (!options.chapters || options.chapters.length === 0) &&
    rawText &&
    options.forceMode !== "prose"
  ) {
    const maybeChat = parseExportText(rawText);
    const conv = maybeChat.conversations[0];
    const hasExplicitSpeakers =
      conv &&
      conv.messages.length >= 2 &&
      conv.messages.some((m) => m.role === "user") &&
      conv.messages.some((m) => m.role === "character");
    if (options.forceMode === "chat" && conv) {
      return conversationToAudioScript(conv);
    }
    if (hasExplicitSpeakers) {
      return conversationToAudioScript(conv);
    }
  }

  // Split plain text by explicit chapter headings or `---` dividers when chapters weren't provided.
  const chaptersInput: Array<{ title: string; text: string }> =
    options.chapters && options.chapters.length > 0
      ? options.chapters.map((c) => ({ title: c.title, text: c.text }))
      : splitRawTextIntoChapters(rawText, options.title || "Chapter 1");

  const segments: AudioSegment[] = [];
  let segSeq = 0;
  const knownCharacters: string[] = [];
  let lastSpeaker: string | null = null;

  chaptersInput.forEach((chapter, chapterIndex) => {
    const paragraphs = chapter.text
      .replace(/\r\n?/g, "\n")
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    for (const para of paragraphs) {
      // Find quoted dialogue spans ("..." or “...”) and separate them from narration.
      const quoteRe = /["“]([^"”\n]{2,500})["”]/g;
      const matches = [...para.matchAll(quoteRe)];

      if (matches.length === 0) {
        for (const chunk of splitIntoSpeechChunks(para)) {
          segments.push({
            id: `seg-${++segSeq}`,
            chapterIndex,
            chapterTitle: chapter.title,
            speakerKey: "narrator",
            speakerLabel: "Narrator",
            role: "narrator",
            text: chunk,
            wordCount: countWords(chunk),
          });
        }
        continue;
      }

      let cursor = 0;
      for (const m of matches) {
        const start = m.index ?? 0;
        const end = start + m[0].length;
        const before = para.slice(cursor, start).trim();
        const after = para.slice(end, Math.min(para.length, end + 80));
        const dialogueText = m[1].trim();

        if (before) {
          for (const chunk of splitIntoSpeechChunks(before)) {
            segments.push({
              id: `seg-${++segSeq}`,
              chapterIndex,
              chapterTitle: chapter.title,
              speakerKey: "narrator",
              speakerLabel: "Narrator",
              role: "narrator",
              text: chunk,
              wordCount: countWords(chunk),
            });
          }
        }

        if (dialogueText) {
          const speaker = inferQuotedSpeaker(para.slice(0, start), after, knownCharacters, lastSpeaker);
          if (speaker !== "Lead Character" && !knownCharacters.includes(speaker)) {
            knownCharacters.push(speaker);
          }
          lastSpeaker = speaker;
          const speakerKey = normalizeSpeakerKey(speaker);
          for (const chunk of splitIntoSpeechChunks(dialogueText)) {
            segments.push({
              id: `seg-${++segSeq}`,
              chapterIndex,
              chapterTitle: chapter.title,
              speakerKey,
              speakerLabel: speaker,
              role: "character",
              text: chunk,
              wordCount: countWords(chunk),
            });
          }
        }
        cursor = end;
      }

      const tail = para.slice(cursor).trim();
      if (tail) {
        for (const chunk of splitIntoSpeechChunks(tail)) {
          segments.push({
            id: `seg-${++segSeq}`,
            chapterIndex,
            chapterTitle: chapter.title,
            speakerKey: "narrator",
            speakerLabel: "Narrator",
            role: "narrator",
            text: chunk,
            wordCount: countWords(chunk),
          });
        }
      }
    }
  });

  const resolvedTitle =
    options.title?.trim() ||
    (chaptersInput.length === 1 ? chaptersInput[0].title : "Imported Story Audiobook");

  return finalizeScript(
    resolvedTitle,
    "prose",
    chaptersInput.map((c, index) => ({ index, title: c.title })),
    segments,
  );
}

function splitRawTextIntoChapters(raw: string, fallbackTitle: string): Array<{ title: string; text: string }> {
  if (!raw) return [];
  const normalized = raw.replace(/\r\n?/g, "\n").trim();
  const chapterHeadingRe = /^(?:chapter\s+\d+[^\n]*|part\s+\d+[^\n]*|prologue[^\n]*|epilogue[^\n]*)$/gim;
  const headings = [...normalized.matchAll(chapterHeadingRe)];

  if (headings.length >= 2) {
    const out: Array<{ title: string; text: string }> = [];
    for (let i = 0; i < headings.length; i++) {
      const start = headings[i].index ?? 0;
      const bodyStart = start + headings[i][0].length;
      const end = i + 1 < headings.length ? (headings[i + 1].index ?? normalized.length) : normalized.length;
      const body = normalized.slice(bodyStart, end).trim();
      if (body) out.push({ title: headings[i][0].trim(), text: body });
    }
    if (out.length > 0) return out;
  }

  if (headings.length === 1 && (headings[0].index ?? 0) === 0) {
    const body = normalized.slice(headings[0][0].length).trim();
    if (body) return [{ title: headings[0][0].trim(), text: body }];
  }

  return [{ title: fallbackTitle, text: normalized }];
}

/** Stitch mono Float32 PCM segments into a valid downloadable 16-bit PCM WAV file with speaker-switch pauses. */
export function encodeWavFromPcmSegments(
  segments: ReadonlyArray<{ samples: Float32Array; speakerKey: string }>,
  sampleRate: number = 24_000,
): Uint8Array {
  const speakerGap = Math.round(sampleRate * 0.32);
  const sameGap = Math.round(sampleRate * 0.14);

  let totalSamples = 0;
  for (let i = 0; i < segments.length; i++) {
    totalSamples += segments[i].samples.length;
    if (i + 1 < segments.length) {
      totalSamples += segments[i].speakerKey === segments[i + 1].speakerKey ? sameGap : speakerGap;
    }
  }

  const dataByteLength = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < segments.length; i++) {
    const samples = segments[i].samples;
    for (let s = 0; s < samples.length; s++) {
      const clamped = Math.max(-1, Math.min(1, samples[s]));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
    if (i + 1 < segments.length) {
      const gap = segments[i].speakerKey === segments[i + 1].speakerKey ? sameGap : speakerGap;
      offset += gap * 2; // ArrayBuffer is zero-initialized (silence)
    }
  }

  return new Uint8Array(buffer);
}

export const SAMPLE_AUDIOBOOK_STORY = `Chapter 1: The Night Ferry

He steps off the gangway with rain still on his collar, one hand on the rail.

"You held the ferry. The Chiaroscuro never waits," Caelum murmured, glancing back toward the harbour wall.

Niamh doesn't look up from the rope. "It waits for people who pay double. Vael'oryn is four hours out. Who is chasing you?"

"Everyone who can read a star chart," Caelum replied, tossing a brass coin onto the lantern chest. "Cast off now, Niamh, and we decide our next port together."`;
