// Screech: tire squeal, drifting rubber and gravel slip for racing games.
// "tires" is a sharp tarmac squeal; "skid" is broader rubber scrub; "gravel" is loose dirt sliding.
import { bandpass, biquadFilter, sweptFilter } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["tires", "skid", "gravel"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { tires: 3.4, skid: 2.6, gravel: -1.2 };

function envOf(u: number): number {
  const rise = u < 0.08 ? u / 0.08 : 1;
  const fall = u > 0.65 ? (1 - u) / 0.35 : 1;
  return rise * fall;
}

function renderGravel(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const raw = Float64Array.from({ length: out.length }, (_, i) => rng.normal() * envOf(i / out.length));
  const bed = biquadFilter(raw, bandpass(1400, 0.7, sampleRate));
  // Scattered pebble hits.
  const hits = Math.max(12, Math.round(seconds * 45));
  const pebbles = new Float64Array(out.length);
  for (let h = 0; h < hits; h++) {
    const start = Math.floor(rng.next() * Math.max(1, out.length - Math.round(0.015 * sampleRate)));
    const len = Math.round(0.004 * sampleRate);
    const amp = 0.7 * (0.4 + 0.6 * rng.next()) * envOf(start / out.length);
    for (let j = 0; j < len && start + j < out.length; j++) {
      pebbles[start + j] = (pebbles[start + j] ?? 0) + rng.normal() * amp * dmath.exp(-j / (0.0014 * sampleRate));
    }
  }
  const crisp = biquadFilter(pebbles, bandpass(3100, 1.1, sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = (bed[i] ?? 0) * 0.65 + (crisp[i] ?? 0) * 0.9;
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  if (variant === "gravel") {
    renderGravel(out, seconds, sampleRate, rng);
  } else {
    const sharp = variant === "tires";
    const n1 = Float64Array.from({ length: out.length }, () => rng.normal());
    const n2 = Float64Array.from({ length: out.length }, () => rng.normal());
    const f1 = sharp ? 2150 : 1250;
    const f2 = sharp ? 3050 : 1950;
    const q = sharp ? 14.0 : 5.5;
    const b1 = sweptFilter(n1, "bandpass", (t) => f1 * (1 - 0.14 * (t / seconds) + 0.03 * dmath.sin(2 * Math.PI * 11 * t)), q, sampleRate);
    const b2 = sweptFilter(n2, "bandpass", (t) => f2 * (1 - 0.12 * (t / seconds) - 0.025 * dmath.sin(2 * Math.PI * 8.5 * t)), q * 0.85, sampleRate);
    for (let i = 0; i < out.length; i++) {
      out[i] = ((b1[i] ?? 0) + (b2[i] ?? 0) * 0.65) * envOf(i / out.length);
    }
  }

  return finish(out, { attack: 0.005, endFade: 0.03, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const screech: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Tire screech and slip (sound effect) for racing and action games. Variants "tires" (default, sharp squeal), "skid" (rubber drift) and "gravel" (dirt slide). `len` sets its length (default 1.2 s).',
    pitched: false,
    duration: { defaultSeconds: 1.2, maxSeconds: 8 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: false,
  },
  synthesize,
};
