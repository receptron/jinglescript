// Engine: motor and exhaust sound for racing games and vehicles.
// "idle" is a low rumbling tick-over; "rev" surges up and settles; "drive" is steady cruising / acceleration.
import { biquadFilter, lowpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["idle", "rev", "drive"] as const;
type Variant = (typeof VARIANTS)[number];
const DEFAULT_HZ = 55; // A1 (~3300 RPM four-stroke firing fundamental)
const CUTOFF: Record<Variant, number> = { idle: 420, rev: 1350, drive: 950 };
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { idle: 0.3, rev: -1.9, drive: -1.5 };

function rpmFactor(variant: Variant, u: number, t: number): number {
  if (variant === "idle") return 0.72 + 0.05 * dmath.sin(2 * Math.PI * 3.8 * t);
  if (variant === "rev") {
    const surge = u < 0.35 ? dmath.sin(((Math.PI / 2) * u) / 0.35) : dmath.exp(-3.2 * (u - 0.35));
    return 0.78 + 1.45 * surge;
  }
  return 1.05 + 0.55 * u + 0.03 * dmath.sin(2 * Math.PI * 5.2 * t);
}

function engineHarmonics(phase: number, f: number, sampleRate: number): number {
  let s = 0;
  for (let k = 1; k <= 10 && partialAllowed(k * f, sampleRate); k++) {
    const w = k % 2 === 0 ? 0.85 : 1.0;
    s += (w * dmath.sin(k * phase)) / dmath.pow(k, 0.8);
  }
  return s * 0.35;
}

function windowEnv(u: number): number {
  const edge = 0.06;
  if (u < edge) return 0.5 - 0.5 * dmath.cos((Math.PI * u) / edge);
  if (u > 1 - edge) return 0.5 - 0.5 * dmath.cos((Math.PI * (1 - u)) / edge);
  return 1;
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const base = input.frequency ?? DEFAULT_HZ;
  const out = buffer(seconds, sampleRate);
  const raw = new Float64Array(out.length);

  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const u = t / seconds;
    const factor = rpmFactor(variant, u, t);
    const f = base * factor;
    const motor = engineHarmonics(phase, f, sampleRate);
    const exhaust = rng.normal() * (0.14 + 0.1 * factor);
    raw[i] = (motor + exhaust) * windowEnv(u);
    phase += (2 * Math.PI * f) / sampleRate;
  }

  const shaped = biquadFilter(raw, lowpass(CUTOFF[variant], 0.9, sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = shaped[i] ?? 0;

  return finish(out, { attack: 0.008, endFade: 0.04, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const engine: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Vehicle engine (sound effect) for racing and driving games. Variants "idle" (default), "rev" (throttle surge) and "drive" (accelerating). Optional `pitch` sets engine tone (default A1); `len` sets its length (default 2.5 s).',
    pitched: false,
    pitchOptional: true,
    defaultFrequency: DEFAULT_HZ,
    duration: { defaultSeconds: 2.5, maxSeconds: 16 },
    sustained: false,
    range: { low: "C1", high: "C3" },
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
