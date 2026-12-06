// Magic: shimmering spells, healing chords and warp sweeps for RPGs, puzzles and sci-fi games.
// "cast" is a sparkling rising shimmer; "heal" is a warm resonant chord swell; "warp" is a phase-swept teleport.
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["cast", "heal", "warp"] as const;
type Variant = (typeof VARIANTS)[number];
const DEFAULT_HZ = 523.25; // C5
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { cast: -1.4, heal: 1.7, warp: -4.7 };

function renderCast(out: Float32Array, seconds: number, root: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const sparkles = 12;
  const intervals = [0, 2, 4, 7, 9, 12, 14, 16, 19, 24];
  for (let s = 0; s < sparkles; s++) {
    const startSec = (s / sparkles) * seconds * 0.65;
    const start = Math.round(startSec * sampleRate);
    const semi = intervals[s % intervals.length] ?? 0;
    const freq = root * dmath.pow(2, semi / 12) * (0.995 + rng.next() * 0.01);
    const decay = seconds * 0.28;
    for (let i = start; i < out.length; i++) {
      const t = (i - start) / sampleRate;
      const env = (1 - dmath.exp(-t / 0.004)) * dmath.exp(-t / decay);
      let v = 0;
      if (partialAllowed(freq, sampleRate)) v += dmath.sin(2 * Math.PI * freq * t);
      if (partialAllowed(2 * freq, sampleRate)) v += 0.3 * dmath.sin(4 * Math.PI * freq * t);
      out[i] = (out[i] ?? 0) + 0.25 * env * v;
    }
  }
}

function renderHeal(out: Float32Array, seconds: number, root: number, sampleRate: number): void {
  // Warm major-ninth shimmer chord swelling smoothly.
  const semis = [0, 4, 7, 11, 14];
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const u = t / seconds;
    const env = dmath.sin(Math.PI * dmath.pow(u, 0.65));
    let s = 0;
    for (let idx = 0; idx < semis.length; idx++) {
      const f = root * dmath.pow(2, (semis[idx] ?? 0) / 12);
      const trem = 0.75 + 0.25 * dmath.sin(2 * Math.PI * (4.5 + idx * 0.7) * t);
      if (partialAllowed(f, sampleRate)) s += trem * dmath.sin(2 * Math.PI * f * t);
    }
    out[i] = (s / semis.length) * env;
  }
}

function renderWarp(out: Float32Array, seconds: number, root: number, sampleRate: number): void {
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const u = t / seconds;
    const sweep = dmath.pow(3.2, u) * (1 + 0.12 * dmath.sin(2 * Math.PI * 16 * t));
    const f = root * 0.5 * sweep;
    const env = dmath.sin(Math.PI * u);
    let s = 0;
    if (partialAllowed(f, sampleRate)) s += dmath.sin(phase);
    if (partialAllowed(2 * f, sampleRate)) s += 0.35 * dmath.sin(2 * phase);
    out[i] = s * env * 0.7;
    phase += (2 * Math.PI * f) / sampleRate;
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const root = input.frequency ?? DEFAULT_HZ;
  const out = buffer(seconds, sampleRate);

  if (variant === "cast") renderCast(out, seconds, root, sampleRate, rng);
  else if (variant === "heal") renderHeal(out, seconds, root, sampleRate);
  else renderWarp(out, seconds, root, sampleRate);

  return finish(out, { attack: 0.005, endFade: 0.04, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const magic: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Magic and teleport effects (sound effect) for RPGs and fantasy games. Variants "cast" (default, sparkling shimmer), "heal" (warm chord swell) and "warp" (teleport sweep). Optional `pitch` sets the root note (default C5); `len` sets its length (default 1.0 s).',
    pitched: false,
    pitchOptional: true,
    defaultFrequency: DEFAULT_HZ,
    duration: { defaultSeconds: 1.0, maxSeconds: 6 },
    sustained: false,
    range: { low: "C4", high: "C6" },
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
