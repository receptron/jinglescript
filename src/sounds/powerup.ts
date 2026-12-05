// Powerup: a bright rising four-step arpeggio for item pickups, upgrades and level-ups.
// "chime" has warm bell-like overtones; "arcade" is a crisp retro square-like arpeggio.
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["chime", "arcade"] as const;
type Variant = (typeof VARIANTS)[number];
const DEFAULT_ROOT_HZ = 523.25; // C5
/** Major triad + octave (semitones above the root). */
const STEPS = [0, 4, 7, 12] as const;
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity. */
const LEVEL_DB: Record<Variant, number> = { chime: -1.8, arcade: -1.9 };

function toneSample(variant: Variant, phase: number, freq: number, dt: number, decay: number, sampleRate: number): number {
  let s = 0;
  if (variant === "arcade") {
    for (let k = 1; k <= 9 && partialAllowed(k * freq, sampleRate); k += 2) s += dmath.sin(k * phase) / k;
    return s * 0.45;
  }
  if (partialAllowed(freq, sampleRate)) s += dmath.sin(phase);
  if (partialAllowed(2 * freq, sampleRate)) s += 0.35 * dmath.sin(2 * phase) * dmath.exp(-dt / (decay * 0.6));
  if (partialAllowed(3 * freq, sampleRate)) s += 0.15 * dmath.sin(3 * phase) * dmath.exp(-dt / (decay * 0.35));
  return s * 0.5;
}

function addStep(out: Float32Array, variant: Variant, freq: number, startSample: number, decay: number, sampleRate: number): void {
  let phase = 0;
  for (let i = startSample; i < out.length; i++) {
    const dt = (i - startSample) / sampleRate;
    const env = (1 - dmath.exp(-dt / 0.003)) * dmath.exp(-dt / decay);
    out[i] = (out[i] ?? 0) + toneSample(variant, phase, freq, dt, decay, sampleRate) * env;
    phase += (2 * Math.PI * freq) / sampleRate;
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const root = input.frequency ?? DEFAULT_ROOT_HZ;
  const out = buffer(seconds, sampleRate);
  const stepSec = seconds / (STEPS.length + 1.5);

  for (let idx = 0; idx < STEPS.length; idx++) {
    const semi = STEPS[idx] ?? 0;
    const freq = root * dmath.pow(2, semi / 12);
    const startSample = Math.round(idx * stepSec * sampleRate);
    const decay = idx === STEPS.length - 1 ? seconds * 0.42 : stepSec * 1.4;
    addStep(out, variant, freq, startSample, decay, sampleRate);
  }

  return finish(out, { attack: 0.001, endFade: 0.02, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const powerup: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Power-up arpeggio (sound effect) for pickups, healing and level-ups. Variants "chime" (default) and "arcade". Optional `pitch` sets the root note (default C5); `len` sets its length (default 0.55 s).',
    pitched: false,
    pitchOptional: true,
    defaultFrequency: DEFAULT_ROOT_HZ,
    duration: { defaultSeconds: 0.55 },
    sustained: false,
    range: { low: "C4", high: "C6" },
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
