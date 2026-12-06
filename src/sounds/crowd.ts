// Crowd: background murmur of people for city streets and coffee shops in sound novels.
// "street" is open urban bustle; "cafe" is cosy indoor chatter with occasional ceramic cup clinks.
import { bandpass, biquadFilter, lowpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["street", "cafe"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { street: 14.2, cafe: 21.9 };

/** Typical vowel formant centres (F1, F2) in Hz for unintelligible crowd babble. */
const VOWELS: readonly [number, number][] = [
  [500, 1400],
  [350, 2100],
  [700, 1150],
  [450, 950],
  [600, 1750],
];

function windowEnv(u: number): number {
  const edge = 0.1;
  if (u < edge) return 0.5 - 0.5 * dmath.cos((Math.PI * u) / edge);
  if (u > 1 - edge) return 0.5 - 0.5 * dmath.cos((Math.PI * (1 - u)) / edge);
  return 1;
}

/** Synthesises one short indistinct spoken syllable into `out`. */
function addSyllable(out: Float32Array, startSec: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const start = Math.round(startSec * sampleRate);
  const dur = 0.09 + rng.next() * 0.14;
  const len = Math.round(dur * sampleRate);
  if (start >= out.length || len <= 8) return;

  const pitch = 115 + rng.next() * 145;
  const drop = 0.92 + rng.next() * 0.14;
  const vowel = VOWELS[Math.floor(rng.next() * VOWELS.length)] ?? [500, 1400];
  const amp = 0.08 + rng.next() * 0.14;

  const src = new Float64Array(len);
  let nextPulse = 0;
  for (let j = 0; j < len; j++) {
    const u = j / len;
    const env = dmath.sin(Math.PI * u);
    const f = pitch * (1 + (drop - 1) * u);
    let x = rng.normal() * 0.12;
    if (j >= nextPulse) {
      x += 0.9 + 0.2 * rng.next();
      nextPulse = j + sampleRate / f;
    }
    src[j] = x * env;
  }

  const f1 = biquadFilter(src, bandpass(vowel[0] * (0.9 + 0.2 * rng.next()), 4.5, sampleRate));
  const f2 = biquadFilter(src, bandpass(vowel[1] * (0.9 + 0.2 * rng.next()), 5.5, sampleRate));
  for (let j = 0; j < len && start + j < out.length; j++) {
    out[start + j] = (out[start + j] ?? 0) + amp * ((f1[j] ?? 0) * 0.8 + (f2[j] ?? 0) * 0.45);
  }
}

/** Occasional delicate ceramic cup-and-saucer clinks for a coffee-shop interior. */
function addCupClinks(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const count = Math.max(1, Math.round(seconds * 0.5));
  for (let c = 0; c < count; c++) {
    const start = Math.floor((0.3 + rng.next() * Math.max(0.2, seconds - 0.7)) * sampleRate);
    const len = Math.round(0.11 * sampleRate);
    const f1 = 2600 + rng.next() * 700;
    const f2 = f1 * 1.62;
    const amp = 0.035 + rng.next() * 0.025;
    for (let j = 0; j < len && start + j < out.length; j++) {
      const t = j / sampleRate;
      const env = (1 - dmath.exp(-t / 0.001)) * dmath.exp(-t / 0.018);
      let s = 0;
      if (partialAllowed(f1, sampleRate)) s += dmath.sin(2 * Math.PI * f1 * t);
      if (partialAllowed(f2, sampleRate)) s += 0.5 * dmath.sin(2 * Math.PI * f2 * t);
      out[start + j] = (out[start + j] ?? 0) + amp * env * s;
    }
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const cafe = variant === "cafe";
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  // Dense overlapping syllables from many voices at varied pitches and formants.
  const syllables = Math.max(24, Math.round(seconds * (cafe ? 26 : 42)));
  for (let s = 0; s < syllables; s++) {
    addSyllable(out, rng.next() * Math.max(0.1, seconds - 0.15), sampleRate, rng);
  }

  // Soft low-passed room tone (cafe) or distant outdoor traffic air (street).
  const bedRaw = Float64Array.from({ length: out.length }, () => rng.normal());
  const bed = biquadFilter(bedRaw, lowpass(cafe ? 340 : 520, 0.7, sampleRate));
  const bedWeight = cafe ? 0.18 : 0.34;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + (bed[i] ?? 0) * bedWeight;

  // Gentle softening filter so the chatter sits naturally in the background.
  const soft = biquadFilter(out, lowpass(cafe ? 2800 : 3400, 0.7, sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = soft[i] ?? 0;

  if (cafe) addCupClinks(out, seconds, sampleRate, rng);
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * windowEnv(i / out.length);

  return finish(out, { attack: 0.02, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const crowd: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Crowd ambience (sound effect) for city streets and indoor venues. Variants "street" (default, urban bustle) and "cafe" (coffee-shop chatter with subtle cup clinks). `len` sets its length (default 4.0 s).',
    pitched: false,
    duration: { defaultSeconds: 4.0, maxSeconds: 30 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
