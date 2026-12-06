// Glitch: electronic static and digital corruption for sci-fi, cyberpunk, and meta-horror scenes.
// "static" is radio/TV white-noise burst with intermittent signal dropouts; "data" is stepped
// bitcrushed digital chirps and modem-like bursts.
import { bandpass, biquadFilter, highpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["static", "data"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { static: -2.6, data: -3.2 };

function renderStatic(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const n = out.length;
  const raw = Float64Array.from({ length: n }, () => rng.normal());
  const band = biquadFilter(biquadFilter(raw, highpass(900, 0.7, sampleRate)), bandpass(3200, 0.65, sampleRate));
  // Random signal bursts / crackle dropouts
  let gate = 1;
  let nextToggle = Math.round(0.04 * sampleRate);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    if (t > seconds) break;
    if (i >= nextToggle) {
      gate = rng.next() < 0.25 ? 0.15 : 0.75 + rng.next() * 0.45;
      nextToggle = i + Math.round((0.015 + rng.next() * 0.08) * sampleRate);
    }
    const env = (1 - dmath.exp(-t / 0.01)) * (1 - dmath.exp(-(seconds - t) / 0.025));
    out[i] = (out[i] ?? 0) + 0.55 * env * gate * (band[i] ?? 0);
  }
}

function renderData(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  // Stepped sample-and-hold digital frequency jumps with 3-bit quantization
  const n = out.length;
  let phase = 0;
  let freq = 600;
  let nextHop = 0;
  let hold = 0;
  let holdCount = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    if (t > seconds) break;
    if (i >= nextHop) {
      freq = 240 + Math.floor(rng.next() * 14) * 210;
      nextHop = i + Math.round((0.018 + rng.next() * 0.045) * sampleRate);
    }
    phase += (2 * Math.PI * freq) / sampleRate;
    if (holdCount <= 0) {
      // 3-bit stepped quantization for crisp retro digital grit
      const s = dmath.sin(phase) + 0.4 * dmath.sin(2.5 * phase);
      hold = Math.round(s * 4) / 4;
      holdCount = 6;
    }
    holdCount--;
    const env = (1 - dmath.exp(-t / 0.008)) * (1 - dmath.exp(-(seconds - t) / 0.02));
    out[i] = (out[i] ?? 0) + 0.35 * env * hold;
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);
  if (variant === "static") renderStatic(out, seconds, sampleRate, rng);
  else renderData(out, seconds, sampleRate, rng);
  return finish(out, { attack: 0.002, endFade: 0.03, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const glitch: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Electronic & digital glitches (sound effect) for sci-fi and cyber scenes. Variants "static" (default, radio/TV static bursts) and "data" (bitcrushed stepped digital chirps). `len` sets its length (default 1.5 s).',
    pitched: false,
    duration: { defaultSeconds: 1.5, maxSeconds: 10 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
