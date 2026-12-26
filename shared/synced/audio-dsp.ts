/* Pure, zero-dependency browser-local audio DSP engine for Ouba Labs Audiobook Studio.
 *
 * Runs identically for live Web Audio playback AND offline 3-stem .wav export:
 * - Real audible delivery shaping:
 *   - whispered: high-pass + breath-band presence shelf + speech-envelope-modulated breath air
 *   - urgent: silence trim + upper-mid presence punch
 *   - warm: close-mic chest proximity shelf + silky top-end roll-off + subtle warmth saturation
 *   - dramatic: deeper low weight + procedural multi-tap chamber reverb tail
 * - Room-matched acoustics tied to the selected Place ambience (Stone Castle, Hearth, Library, etc.)
 * - Local trait-based Custom Voice Design prompt parser (maps descriptive cues to Kokoro voice + DSP)
 */

export type LineDeliveryId = "neutral" | "whispered" | "urgent" | "warm" | "dramatic";

export type RoomAcousticKind = "dry" | "intimate" | "wood_room" | "cathedral" | "open_air";

export interface CustomVoiceDspProfile {
  label?: string;
  voiceId: string;
  voiceLabel: string;
  speed: number;
  delivery: LineDeliveryId;
  pitchFactor?: number; // e.g. 0.78 drops pitch ~4.3 semitones for dragon depth
  warmthDb: number;
  airDb: number;
  grit: number; // 0..1 subtle vocal rasp / harmonic grit
  metallic?: boolean; // short 11ms clockwork brass comb resonator
  roomOverride?: RoomAcousticKind;
  summary: string;
}

/** Real playable DSP profiles for the 5 Voice Company archetypes so "Cast this voice" genuinely shapes audio in the Studio! */
export const CAST_ARCHETYPE_PROFILES: Record<string, CustomVoiceDspProfile> = {
  vampire: {
    label: "Lord Cassian",
    voiceId: "bm_lewis",
    voiceLabel: "Lewis (British)",
    speed: 0.92,
    delivery: "warm",
    pitchFactor: 0.94,
    warmthDb: 4.5,
    airDb: 0.5,
    grit: 0.15,
    roomOverride: "wood_room",
    summary: "Lord Cassian · low nocturnal British",
  },
  dragon: {
    label: "Vaelor the Ember",
    voiceId: "bm_lewis",
    voiceLabel: "Lewis (Deep Dragon)",
    speed: 0.94,
    delivery: "dramatic",
    pitchFactor: 0.78,
    warmthDb: 7.0,
    airDb: -1.0,
    grit: 0.55,
    roomOverride: "cathedral",
    summary: "Vaelor the Ember · deep cavern dragon",
  },
  fae: {
    label: "Auren of the Court",
    voiceId: "bm_fable",
    voiceLabel: "Fable (British)",
    speed: 0.96,
    delivery: "neutral",
    pitchFactor: 1.03,
    warmthDb: -0.5,
    airDb: 4.0,
    grit: 0,
    roomOverride: "wood_room",
    summary: "Auren of the Court · silver airy court",
  },
  detective: {
    label: "Inspector Hale",
    voiceId: "bm_george",
    voiceLabel: "George (British)",
    speed: 0.98,
    delivery: "urgent",
    pitchFactor: 1.0,
    warmthDb: -1.0,
    airDb: 2.5,
    grit: 0.1,
    roomOverride: "dry",
    summary: "Inspector Hale · crisp noir baritone",
  },
  automaton: {
    label: "Archivist Unit 09",
    voiceId: "am_michael",
    voiceLabel: "Michael (Clockwork)",
    speed: 1.02,
    delivery: "neutral",
    pitchFactor: 1.0,
    warmthDb: -2.0,
    airDb: 3.0,
    grit: 0.2,
    metallic: true,
    roomOverride: "dry",
    summary: "Archivist Unit 09 · brass clockwork",
  },
};

export function roomKindForAmbience(ambienceId: string | undefined): RoomAcousticKind {
  switch (ambienceId) {
    case "amb-castle":
    case "amb-greathall":
      return "cathedral";
    case "amb-library":
    case "amb-rain":
    case "amb-tavern":
      return "wood_room";
    case "amb-fireside":
    case "amb-diner":
    case "amb-penthouse":
    case "amb-train":
      return "intimate";
    case "amb-forest":
    case "amb-night":
    case "amb-shore":
      return "open_air";
    default:
      return "dry";
  }
}

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function designBiquad(
  type: "highpass" | "lowpass" | "lowshelf" | "highshelf" | "peaking" | "bandpass",
  sampleRate: number,
  freq: number,
  q: number,
  gainDb: number = 0,
): BiquadCoeffs {
  const clampedFreq = Math.max(20, Math.min(sampleRate * 0.45, freq));
  const w0 = (2 * Math.PI * clampedFreq) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * Math.max(0.1, q));
  const A = Math.pow(10, gainDb / 40);

  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  if (type === "highpass") {
    b0 = (1 + cosW0) / 2;
    b1 = -(1 + cosW0);
    b2 = (1 + cosW0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  } else if (type === "lowpass") {
    b0 = (1 - cosW0) / 2;
    b1 = 1 - cosW0;
    b2 = (1 - cosW0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  } else if (type === "bandpass") {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  } else if (type === "peaking") {
    b0 = 1 + alpha * A;
    b1 = -2 * cosW0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosW0;
    a2 = 1 - alpha / A;
  } else if (type === "lowshelf") {
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha);
    b1 = 2 * A * (A - 1 - (A + 1) * cosW0);
    b2 = A * (A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha);
    a0 = A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha;
    a1 = -2 * (A - 1 + (A + 1) * cosW0);
    a2 = A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha;
  } else if (type === "highshelf") {
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha);
    b1 = -2 * A * (A - 1 + (A + 1) * cosW0);
    b2 = A * (A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha);
    a0 = A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha;
    a1 = 2 * (A - 1 - (A + 1) * cosW0);
    a2 = A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha;
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

function applyBiquadInPlace(buf: Float32Array, c: BiquadCoeffs): void {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const { b0, b1, b2, a1, a2 } = c;
  for (let i = 0; i < buf.length; i++) {
    const x0 = buf[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    buf[i] = y0;
  }
}

/** Trim excessive leading/trailing dead air for snappy Urgent delivery. */
function trimSilence(samples: Float32Array, sampleRate: number, threshold = 0.012): Float32Array {
  const pad = Math.round(sampleRate * 0.035);
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < threshold) start++;
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) < threshold) end--;
  if (end <= start) return new Float32Array(samples);
  const s = Math.max(0, start - pad);
  const e = Math.min(samples.length, end + pad);
  return samples.slice(s, e);
}

/** Deterministic fast PRNG so breath noise is consistent and reproducible across renders/tests. */
function nextNoise(state: { seed: number }): number {
  let t = (state.seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
}

/** Acoustic whisper transform: strips voiced chest rumble, lifts breathy sibilance, and layers envelope-tracked breath air. */
function applyWhisperTransform(buf: Float32Array, sampleRate: number): void {
  // 1. Track speech loudness envelope BEFORE filtering so breath follows real syllables cleanly.
  const env = new Float32Array(buf.length);
  const attack = Math.exp(-1 / (sampleRate * 0.008));
  const release = Math.exp(-1 / (sampleRate * 0.055));
  let cur = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    cur = a > cur ? attack * cur + (1 - attack) * a : release * cur + (1 - release) * a;
    env[i] = cur;
  }

  // 2. Strip low voiced fundamental (< 380 Hz) and attenuate mid-bass (< 750 Hz), lift breath air (> 2.4 kHz).
  applyBiquadInPlace(buf, designBiquad("highpass", sampleRate, 380, 0.75));
  applyBiquadInPlace(buf, designBiquad("lowshelf", sampleRate, 720, 0.7, -9.5));
  applyBiquadInPlace(buf, designBiquad("highshelf", sampleRate, 2400, 0.7, 6.5));

  // 3. Synthesize band-shaped breath air modulated by the speech envelope (zero hiss during silence).
  const noise = new Float32Array(buf.length);
  const rng = { seed: 1337 };
  for (let i = 0; i < buf.length; i++) {
    noise[i] = nextNoise(rng) * Math.min(1, env[i] * 2.2);
  }
  applyBiquadInPlace(noise, designBiquad("bandpass", sampleRate, 2400, 0.9));
  applyBiquadInPlace(noise, designBiquad("highpass", sampleRate, 850, 0.7));

  // 4. Blend soft intimate voice + modulated breath air with gentle soft-clip intimacy.
  for (let i = 0; i < buf.length; i++) {
    const mixed = buf[i] * 0.62 + noise[i] * 0.42;
    buf[i] = Math.tanh(mixed * 1.45) * 0.72;
  }
}

/** Lightweight Schroeder multi-tap chamber reverb (4 parallel comb filters + 2 series allpass diffusers). */
function applyChamberReverb(
  input: Float32Array,
  sampleRate: number,
  wetMix: number,
  decay: number,
  tailSeconds: number,
): Float32Array {
  if (wetMix <= 0.005) return input;
  const tailSamples = Math.round(sampleRate * tailSeconds);
  const totalLen = input.length + tailSamples;
  const wet = new Float32Array(totalLen);

  // Prime-ish delay times in ms scaled cleanly to sampleRate
  const combMs = [29.7, 37.1, 41.1, 43.7];
  const combDelays = combMs.map((ms) => Math.max(32, Math.round((ms / 1000) * sampleRate)));
  const damp = 0.28;

  for (let c = 0; c < combDelays.length; c++) {
    const dLen = combDelays[c];
    const delayBuf = new Float32Array(dLen);
    let idx = 0;
    let lpState = 0;
    const fb = Math.min(0.88, decay - c * 0.018);

    for (let i = 0; i < totalLen; i++) {
      const dryIn = i < input.length ? input[i] : 0;
      const delayed = delayBuf[idx];
      lpState = delayed * (1 - damp) + lpState * damp;
      delayBuf[idx] = dryIn + lpState * fb;
      wet[i] += delayed * 0.25;
      idx++;
      if (idx >= dLen) idx = 0;
    }
  }

  // Two short allpass diffusers for smooth, non-metallic chamber reflections
  const apMs = [5.1, 1.7];
  for (const ms of apMs) {
    const dLen = Math.max(16, Math.round((ms / 1000) * sampleRate));
    const apBuf = new Float32Array(dLen);
    let idx = 0;
    const g = 0.5;
    for (let i = 0; i < totalLen; i++) {
      const inp = wet[i];
      const delayed = apBuf[idx];
      const out = -inp * g + delayed;
      apBuf[idx] = inp + delayed * g;
      wet[i] = out;
      idx++;
      if (idx >= dLen) idx = 0;
    }
  }

  // Warm the reverb tail slightly so it sits behind the vocal cleanly
  applyBiquadInPlace(wet, designBiquad("lowpass", sampleRate, 4400, 0.7));
  applyBiquadInPlace(wet, designBiquad("highpass", sampleRate, 180, 0.7));

  const out = new Float32Array(totalLen);
  const dryMix = 1 - wetMix * 0.22;
  for (let i = 0; i < totalLen; i++) {
    const dry = i < input.length ? input[i] : 0;
    out[i] = Math.tanh((dry * dryMix + wet[i] * wetMix) * 1.05);
  }
  return out;
}

/** Simple high-quality linear-interpolated pitch resample (factor < 1 = deeper/slower, e.g. 0.78 = dragon bass). */
function applyPitchResample(input: Float32Array, factor: number): Float32Array {
  if (Math.abs(factor - 1) < 0.015 || input.length < 4) return input;
  const clamped = Math.max(0.68, Math.min(1.25, factor));
  const outLen = Math.max(1, Math.round(input.length / clamped));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * clamped;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

/** Short 11ms brass comb resonator for clockwork/automaton voices. */
function applyMetallicResonance(buf: Float32Array, sampleRate: number): void {
  const delay = Math.max(16, Math.round(sampleRate * 0.011));
  const ring = new Float32Array(delay);
  let idx = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = x + ring[idx] * 0.32;
    ring[idx] = y;
    buf[i] = Math.tanh(y * 0.92);
    idx = (idx + 1) % delay;
  }
  applyBiquadInPlace(buf, designBiquad("highpass", sampleRate, 220, 0.7));
  applyBiquadInPlace(buf, designBiquad("peaking", sampleRate, 1850, 1.5, 4.0));
}

/** Continuous C1 soft limiter above 0.85 preventing clipping without waveform discontinuity. */
export function softLimitSample(s: number): number {
  const abs = Math.abs(s);
  if (abs <= 0.85) return s;
  return Math.sign(s) * (0.85 + 0.15 * Math.tanh((abs - 0.85) / 0.15));
}

/** Process mono Float32 PCM through real delivery + room acoustics + optional custom voice shaping. */
export function processVoicePcm(
  samples: Float32Array,
  sampleRate: number,
  options: {
    delivery: LineDeliveryId;
    room?: RoomAcousticKind;
    customProfile?: Pick<
      CustomVoiceDspProfile,
      "warmthDb" | "airDb" | "grit" | "pitchFactor" | "metallic" | "roomOverride"
    > | null;
  },
): Float32Array {
  if (samples.length === 0) return samples;
  const { delivery, customProfile } = options;
  const room = customProfile?.roomOverride ?? options.room ?? "dry";

  let work = delivery === "urgent" ? trimSilence(samples, sampleRate) : new Float32Array(samples);

  // 0. Optional pitch-depth shift (e.g. Vaelor dragon bass / Cassian deep baritone)
  if (customProfile?.pitchFactor && Math.abs(customProfile.pitchFactor - 1) >= 0.015) {
    work = applyPitchResample(work, customProfile.pitchFactor);
  }

  // 1. Delivery-specific real acoustic transformation
  if (delivery === "whispered") {
    applyWhisperTransform(work, sampleRate);
  } else if (delivery === "urgent") {
    applyBiquadInPlace(work, designBiquad("highpass", sampleRate, 130, 0.7));
    applyBiquadInPlace(work, designBiquad("peaking", sampleRate, 2400, 1.1, 4.5));
    for (let i = 0; i < work.length; i++) {
      work[i] = Math.tanh(work[i] * 1.24) * 0.96;
    }
  } else if (delivery === "warm") {
    applyBiquadInPlace(work, designBiquad("lowshelf", sampleRate, 190, 0.7, 5.5));
    applyBiquadInPlace(work, designBiquad("highshelf", sampleRate, 4600, 0.7, -5.0));
    for (let i = 0; i < work.length; i++) {
      work[i] = Math.tanh(work[i] * 1.15) * 0.94;
    }
  } else if (delivery === "dramatic") {
    applyBiquadInPlace(work, designBiquad("lowshelf", sampleRate, 145, 0.7, 4.0));
    applyBiquadInPlace(work, designBiquad("peaking", sampleRate, 2900, 1.0, 2.5));
    work = applyChamberReverb(work, sampleRate, 0.3, 0.74, 0.55);
  }

  // 2. Optional Custom Voice Design / Archetype tonal shaping
  if (customProfile) {
    if (customProfile.metallic) {
      applyMetallicResonance(work, sampleRate);
    }
    if (Math.abs(customProfile.warmthDb) > 0.25) {
      applyBiquadInPlace(work, designBiquad("lowshelf", sampleRate, 180, 0.7, customProfile.warmthDb));
    }
    if (Math.abs(customProfile.airDb) > 0.25) {
      applyBiquadInPlace(work, designBiquad("highshelf", sampleRate, 3200, 0.7, customProfile.airDb));
    }
    if (customProfile.grit > 0.05) {
      const drive = 1 + customProfile.grit * 1.4;
      for (let i = 0; i < work.length; i++) {
        // Subtle asymmetric tube warmth/rasp
        const x = work[i] * drive;
        work[i] = (Math.tanh(x + 0.08 * x * x) / Math.tanh(drive)) * 0.94;
      }
    }
  }

  // 3. Room-matched Place acoustics (skipped when delivery already has heavy whisper closeness unless cathedral)
  if (room === "cathedral") {
    work = applyChamberReverb(work, sampleRate, delivery === "dramatic" ? 0.2 : 0.28, 0.79, 0.65);
  } else if (room === "wood_room" && delivery !== "whispered") {
    work = applyChamberReverb(work, sampleRate, 0.13, 0.58, 0.28);
  } else if (room === "intimate" && delivery !== "whispered" && delivery !== "warm") {
    applyBiquadInPlace(work, designBiquad("lowshelf", sampleRate, 210, 0.7, 2.5));
    work = applyChamberReverb(work, sampleRate, 0.07, 0.45, 0.16);
  } else if (room === "open_air" && delivery !== "whispered") {
    applyBiquadInPlace(work, designBiquad("highshelf", sampleRate, 3600, 0.7, 1.5));
    work = applyChamberReverb(work, sampleRate, 0.09, 0.5, 0.22);
  }

  for (let i = 0; i < work.length; i++) {
    work[i] = softLimitSample(work[i]);
  }

  return work;
}

/** Parse a natural-language Custom Voice Design prompt into a real playable Kokoro voice + DSP profile. */
export function parseVoiceDesignPrompt(rawPrompt: string): CustomVoiceDspProfile {
  const text = rawPrompt.trim().toLowerCase();
  const isBritish = /\b(british|uk|english|london|posh|duke|duchess|lord|lady|victorian|regency|scottish|irish)\b/.test(text);
  const isFemale = /\b(woman|female|girl|heroine|lady|duchess|queen|witch|fae|she|her|princess|soprano)\b/.test(text);
  const isMale = /\b(man|male|boy|captain|duke|lord|king|villain|baritone|bass|brooding|he|him|detective|knight|pirate|old man)\b/.test(text);
  const isDeepTone = /\b(deep|low|resonant|husky|velvet)\b/.test(text);
  const isWhisper = /\b(whisper|breathy|asmr|hushed|secret|soft|quiet|ghost)\b/.test(text);
  const isUrgent = /\b(urgent|fast|nervous|sharp|quick|breathless|panicked|excited|snappy)\b/.test(text);
  const isDramatic = /\b(dramatic|theatrical|epic|booming|villain|dragon|ancient|royal|haunting|echo)\b/.test(text);
  const isWarm = /\b(warm|velvet|cozy|tender|gentle|intimate|soothing|midnight|calm)\b/.test(text);
  const isRaspy = /\b(cracked|raspy|gravel|gritty|weathered|rough|hoarse|smoky|old|aged|captain)\b/.test(text);
  const isSlow = /\b(unhurried|slow|measured|lazy|drawl|tired|weary|old|ancient)\b/.test(text);
  const isBright = /\b(bright|young|lively|cheerful|crisp|clear|playful)\b/.test(text);

  let voiceId = "bm_lewis";
  let voiceLabel = "Lewis (British)";

  if (isFemale && !isMale) {
    if (isWhisper) {
      voiceId = "af_nicole";
      voiceLabel = "Nicole (Soft Whisper)";
    } else if (isBritish) {
      voiceId = isWarm || isDramatic ? "bf_isabella" : "bf_emma";
      voiceLabel = voiceId === "bf_isabella" ? "Isabella (Velvet British)" : "Emma (British)";
    } else if (isBright) {
      voiceId = "af_sky";
      voiceLabel = "Sky (Bright)";
    } else if (isWarm) {
      voiceId = "af_heart";
      voiceLabel = "Heart (Warm)";
    } else {
      voiceId = "af_bella";
      voiceLabel = "Bella (Expressive)";
    }
  } else if (isBritish) {
    if (isDramatic) {
      voiceId = "bm_fable";
      voiceLabel = "Fable (Theatrical British)";
    } else if (isRaspy || isSlow) {
      voiceId = "bm_lewis";
      voiceLabel = "Lewis (Low British)";
    } else {
      voiceId = "bm_george";
      voiceLabel = "George (Refined British)";
    }
  } else if (isDramatic || isRaspy) {
    voiceId = "am_fenrir";
    voiceLabel = "Fenrir (Intense)";
  } else if (isWhisper && !isMale) {
    voiceId = "af_nicole";
    voiceLabel = "Nicole (Soft Whisper)";
  } else if (isWarm && !isMale) {
    voiceId = "af_heart";
    voiceLabel = "Heart (Warm)";
  } else if (isWarm) {
    voiceId = "am_michael";
    voiceLabel = "Michael (Warm)";
  } else {
    voiceId = "am_adam";
    voiceLabel = "Adam (Deep Lead)";
  }

  const delivery: LineDeliveryId = isWhisper
    ? "whispered"
    : isDramatic
      ? "dramatic"
      : isUrgent
        ? "urgent"
        : isWarm
          ? "warm"
          : "neutral";

  const speed = isSlow ? 0.86 : isUrgent ? 1.15 : isDramatic ? 0.89 : isWhisper ? 0.9 : 0.98;
  const warmthDb = isWarm || isRaspy || isDeepTone ? 4.0 : isBright ? -1.5 : 1.0;
  const airDb = isWhisper || isBright ? 4.0 : isRaspy ? 2.5 : 0;
  const grit = isRaspy ? 0.65 : isDramatic ? 0.25 : 0;

  const traits: string[] = [];
  if (delivery !== "neutral") traits.push(delivery);
  if (isRaspy) traits.push("weathered grit");
  if (isSlow) traits.push("unhurried");
  if (isBright) traits.push("crisp");
  if (traits.length === 0) traits.push("balanced studio tone");

  return {
    voiceId,
    voiceLabel,
    speed,
    delivery,
    warmthDb,
    airDb,
    grit,
    summary: `${voiceLabel} · ${traits.join(" · ")}`,
  };
}
