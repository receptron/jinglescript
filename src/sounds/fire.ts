// Fire: warm crackling flames for fireplaces, inns and campfires.
// "hearth" is a cosy indoor fire; "campfire" has fuller flame roar and sharper wood pops.
import { bandpass, biquadFilter, highpass, lowpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["hearth", "campfire"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { hearth: -2.5, campfire: -5.2 };

function windowEnv(u: number): number {
  const edge = 0.1;
  if (u < edge) return 0.5 - 0.5 * dmath.cos((Math.PI * u) / edge);
  if (u > 1 - edge) return 0.5 - 0.5 * dmath.cos((Math.PI * (1 - u)) / edge);
  return 1;
}

/** Organic non-periodic brown-noise flame rumble modulated by low-passed random flicker. */
function renderFlameBed(out: Float32Array, outdoor: boolean, sampleRate: number, rng: SynthInput["rng"]): void {
  const brown = new Float64Array(out.length);
  const flickerRaw = new Float64Array(out.length);
  let acc = 0;
  for (let i = 0; i < out.length; i++) {
    acc = 0.992 * acc + rng.normal() * 0.12;
    brown[i] = acc;
    flickerRaw[i] = rng.normal();
  }
  const flicker = biquadFilter(flickerRaw, lowpass(outdoor ? 4.5 : 2.8, 0.7, sampleRate));
  const warm = biquadFilter(biquadFilter(brown, highpass(35, 0.7, sampleRate)), lowpass(outdoor ? 280 : 190, 0.7, sampleRate));
  for (let i = 0; i < out.length; i++) {
    const mod = Math.max(0.25, 0.75 + 14.0 * (flicker[i] ?? 0));
    out[i] = (warm[i] ?? 0) * mod * (outdoor ? 1.15 : 0.95);
  }
}

/** Short crisp ember crackles and occasional louder dry-wood snaps. */
function addCrackles(out: Float32Array, seconds: number, outdoor: boolean, sampleRate: number, rng: SynthInput["rng"]): void {
  const fine = new Float64Array(out.length);
  const snaps = new Float64Array(out.length);
  const count = Math.max(18, Math.round(seconds * (outdoor ? 42 : 24)));
  for (let p = 0; p < count; p++) {
    const start = Math.floor(rng.next() * Math.max(1, out.length - Math.round(0.015 * sampleRate)));
    // Power-law amplitude: many tiny ember ticks, a few louder wood snaps.
    const r = rng.next();
    const loud = r * r * r;
    if (r > 0.84) {
      const len = Math.round((0.0018 + rng.next() * 0.0025) * sampleRate);
      for (let j = 0; j < len && start + j < out.length; j++) {
        snaps[start + j] = (snaps[start + j] ?? 0) + rng.normal() * (0.45 + 0.8 * loud) * dmath.exp(-j / (0.0009 * sampleRate));
      }
    } else {
      const len = Math.round((0.0004 + rng.next() * 0.0009) * sampleRate);
      for (let j = 0; j < len && start + j < out.length; j++) {
        fine[start + j] = (fine[start + j] ?? 0) + rng.normal() * (0.12 + 0.55 * loud) * dmath.exp(-j / (0.00035 * sampleRate));
      }
    }
  }
  const hiCrackle = biquadFilter(fine, bandpass(4600, 0.9, sampleRate));
  const midSnap = biquadFilter(snaps, bandpass(1650, 1.1, sampleRate));
  for (let i = 0; i < out.length; i++) {
    out[i] = (out[i] ?? 0) + (hiCrackle[i] ?? 0) * 1.1 + (midSnap[i] ?? 0) * 0.9;
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const outdoor = variant === "campfire";
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  renderFlameBed(out, outdoor, sampleRate, rng);
  addCrackles(out, seconds, outdoor, sampleRate, rng);
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * windowEnv(i / out.length);

  return finish(out, { attack: 0.02, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const fire: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Crackling fire ambience (sound effect) for fireplaces, inns and campfires. Variants "hearth" (default, cosy) and "campfire" (livelier crackles). `len` sets its length (default 4.0 s).',
    pitched: false,
    duration: { defaultSeconds: 4.0, maxSeconds: 30 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: false,
  },
  synthesize,
};
