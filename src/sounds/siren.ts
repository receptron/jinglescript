// Siren: emergency vehicle signals for city nights, chases, and suspense. "ambulance" is the
// iconic Japanese two-tone pi-po siren (960 / 770 Hz); "police" is a rising-and-falling wail.
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["ambulance", "police"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { ambulance: -2.1, police: -1.1 };

function renderAmbulance(out: Float32Array, seconds: number, sampleRate: number): void {
  // Japanese "pi-po" alternating 960 Hz / 770 Hz every 0.65s with smooth portamento transition
  let phase = 0;
  let freq = 960;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    if (t > seconds) break;
    const env = (1 - dmath.exp(-t / 0.04)) * (1 - dmath.exp(-(seconds - t) / 0.08));
    const target = Math.floor(t / 0.65) % 2 === 0 ? 960 : 770;
    freq += (target - freq) * (1 - dmath.exp(-1 / (0.015 * sampleRate)));
    phase += (2 * Math.PI * freq) / sampleRate;
    const s = dmath.sin(phase) + 0.32 * dmath.sin(2 * phase) + 0.14 * dmath.sin(3 * phase);
    out[i] = (out[i] ?? 0) + 0.38 * env * s;
  }
}

function renderPolice(out: Float32Array, seconds: number, sampleRate: number): void {
  // Classic two-tone Hi-Lo police siren (670 Hz / 510 Hz) with crisp horn-speaker harmonics
  let phase = 0;
  let freq = 670;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    if (t > seconds) break;
    const env = (1 - dmath.exp(-t / 0.03)) * (1 - dmath.exp(-(seconds - t) / 0.07));
    const target = Math.floor(t / 0.52) % 2 === 0 ? 670 : 510;
    freq += (target - freq) * (1 - dmath.exp(-1 / (0.008 * sampleRate)));
    phase += (2 * Math.PI * freq) / sampleRate;
    // Electronic horn-speaker timbre (distinct from a pure sine wave, lower & bolder than ambulance)
    const s = dmath.sin(phase) + 0.32 * dmath.sin(3 * phase) + 0.16 * dmath.sin(5 * phase) + 0.12 * dmath.sin(2 * phase);
    out[i] = (out[i] ?? 0) + 0.34 * env * s;
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);
  if (variant === "ambulance") renderAmbulance(out, seconds, sampleRate);
  else renderPolice(out, seconds, sampleRate);
  return finish(out, { attack: 0.005, endFade: 0.06, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const siren: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Emergency vehicle sirens (sound effect) for city nights and chases. Variants "ambulance" (default, Japanese two-tone pi-po) and "police" (two-tone Hi-Lo patrol siren). `len` sets its length (default 2.6 s).',
    pitched: false,
    duration: { defaultSeconds: 2.6, maxSeconds: 12 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
