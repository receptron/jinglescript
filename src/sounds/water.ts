// Water: liquid impacts and underwater ambience. "splash" is a plunge into water with low body
// thump and high spray droplets; "bubbles" is a stream of rising underwater bubble pops.
import { bandpass, highpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addGlide, addNoise, pickVariant, vary } from "./shared.ts";

const VARIANTS = ["splash", "bubbles"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { splash: -1.3, bubbles: 9.9 };

interface BubbleSpec {
  at: number;
  startHz: number;
  endHz: number;
  dur: number;
  amp: number;
}

function addBubblePop(out: Float32Array, spec: BubbleSpec, sampleRate: number): void {
  const start = Math.round(spec.at * sampleRate);
  let phase = 0;
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / sampleRate;
    if (t > spec.dur) break;
    const u = t / spec.dur;
    const f = spec.startHz + (spec.endHz - spec.startHz) * u * u;
    const env = dmath.sin(Math.PI * u) * dmath.exp(-u * 1.4);
    phase += (2 * Math.PI * f) / sampleRate;
    out[i] = (out[i] ?? 0) + spec.amp * env * dmath.sin(phase);
  }
}

function renderSplash(out: Float32Array, sampleRate: number, rng: SynthInput["rng"]): void {
  addGlide(out, { from: vary(190, 0.1, rng), to: 52, glide: 0.055, decay: 0.11, level: 0.65 }, sampleRate);
  addNoise(out, { at: 0.01, decay: 0.16, level: 0.85, filters: [bandpass(vary(950, 0.12, rng), 0.7, sampleRate)] }, rng, sampleRate);
  addNoise(out, { at: 0.03, decay: 0.24, level: 0.55, filters: [highpass(2200, 0.7, sampleRate)] }, rng, sampleRate);
  for (let k = 0; k < 14; k++) {
    const f0 = 420 + rng.next() * 1400;
    addBubblePop(
      out,
      { at: 0.06 + rng.next() * 0.52, startHz: f0, endHz: f0 * (1.35 + rng.next() * 0.45), dur: 0.022 + rng.next() * 0.03, amp: 0.14 + rng.next() * 0.18 },
      sampleRate,
    );
  }
}

function renderBubbles(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  addNoise(out, { decay: seconds * 0.9, level: 0.08, filters: [bandpass(280, 1.1, sampleRate)] }, rng, sampleRate);
  let t = 0.04;
  while (t < seconds - 0.08) {
    const burst = 1 + Math.floor(rng.next() * 3);
    for (let b = 0; b < burst; b++) {
      const at = t + b * (0.025 + rng.next() * 0.045);
      if (at >= seconds - 0.05) break;
      const f0 = 320 + rng.next() * 880;
      addBubblePop(out, { at, startHz: f0, endHz: f0 * (1.45 + rng.next() * 0.55), dur: 0.03 + rng.next() * 0.045, amp: 0.24 + rng.next() * 0.26 }, sampleRate);
    }
    t += 0.09 + rng.next() * 0.22;
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = variant === "splash" ? Math.max(0.9, input.hold) : input.hold;
  const out = buffer(seconds, sampleRate);
  if (variant === "splash") renderSplash(out, sampleRate, rng);
  else renderBubbles(out, seconds, sampleRate, rng);
  return finish(out, { attack: 0.002, endFade: 0.05, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const water: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Water foley (sound effect). Variants "splash" (default, heavy plunge with spray and droplets) and "bubbles" (rising underwater bubble stream). `len` sets its length (default 2.0 s).',
    pitched: false,
    duration: { defaultSeconds: 2.0, maxSeconds: 10 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
