// Alarm: warning and alert signals for danger, low health or shipboard emergencies.
// "siren" sweeps smoothly up and down; "beep" is rapid urgent pulses; "klaxon" is a harsh horn blast.
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["siren", "beep", "klaxon"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity. */
const LEVEL_DB: Record<Variant, number> = { siren: -10.0, beep: -8.8, klaxon: -3.5 };

function pulseEnvelope(cycle: number, duty: number, edge: number): number {
  if (cycle >= duty) return 0;
  if (cycle < edge) return cycle / edge;
  if (cycle > duty - edge) return (duty - cycle) / edge;
  return 1;
}

function sirenSample(t: number, phase: number, sampleRate: number): { s: number; f: number } {
  const lfo = 0.5 - 0.5 * dmath.cos(2 * Math.PI * 1.8 * t);
  const f = 520 + 460 * lfo;
  let s = 0;
  if (partialAllowed(f, sampleRate)) s += dmath.sin(phase);
  if (partialAllowed(2 * f, sampleRate)) s += 0.25 * dmath.sin(2 * phase);
  if (partialAllowed(3 * f, sampleRate)) s += 0.12 * dmath.sin(3 * phase);
  return { s, f };
}

function beepSample(t: number, phase: number, sampleRate: number): { s: number; f: number } {
  const f = 1320;
  const env = pulseEnvelope((t * 4) % 1, 0.55, 0.04);
  if (env === 0) return { s: 0, f };
  let s = 0;
  for (let k = 1; k <= 7 && partialAllowed(k * f, sampleRate); k += 2) s += dmath.sin(k * phase) / k;
  return { s: s * env, f };
}

function klaxonSample(t: number, phase: number, sampleRate: number): { s: number; f: number } {
  const f = 310 * (1 + 0.015 * dmath.sin(2 * Math.PI * 24 * t));
  const env = pulseEnvelope((t * 2) % 1, 0.72, 0.03);
  if (env === 0) return { s: 0, f };
  let s = 0;
  for (let k = 1; k <= 12 && partialAllowed(k * f, sampleRate); k++) {
    s += (dmath.sin(k * phase) / dmath.pow(k, 0.75)) * (k % 2 === 1 ? 1 : 0.6);
  }
  return { s: s * 0.45 * env, f };
}

const VOICES: Record<Variant, (t: number, phase: number, sampleRate: number) => { s: number; f: number }> = {
  siren: sirenSample,
  beep: beepSample,
  klaxon: klaxonSample,
};

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const voice = VOICES[variant];
  const out = buffer(input.hold, sampleRate);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const { s, f } = voice(i / sampleRate, phase, sampleRate);
    out[i] = s;
    phase += (2 * Math.PI * f) / sampleRate;
  }
  return finish(out, { attack: 0.005, endFade: 0.02, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const alarm: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Warning alarm (sound effect) for danger, alerts and emergencies. Variants "siren" (default), "beep" and "klaxon". `len` sets its length (default 1.0 s).',
    pitched: false,
    duration: { defaultSeconds: 1.0 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
