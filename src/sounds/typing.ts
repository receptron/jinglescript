// Typing: mechanical keystrokes for office, detective, and text-scroll scenes. "keyboard" is a
// rapid tactile computer keyboard burst; "typewriter" is heavy vintage keys ending with a carriage
// return ding.
import { bandpass, highpass, lowpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addNoise, pickVariant, vary } from "./shared.ts";

const VARIANTS = ["keyboard", "typewriter"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { keyboard: 13.6, typewriter: 4.8 };

function addPlasticKey(out: Float32Array, at: number, rng: SynthInput["rng"], sampleRate: number): void {
  // Dry plastic keycap bottom-out: dull low-mid thock + wideband brief snap (no resonant metal ping)
  addNoise(out, { at, decay: 0.0055, level: 0.75, filters: [bandpass(vary(720, 0.18, rng), 0.75, sampleRate)] }, rng, sampleRate);
  addNoise(out, { at, decay: 0.0022, level: 0.55, filters: [highpass(1600, 0.7, sampleRate), lowpass(4400, 0.7, sampleRate)] }, rng, sampleRate);
  // Subtle key-up return click 22-38 ms later
  const upAt = at + 0.022 + rng.next() * 0.016;
  addNoise(out, { at: upAt, decay: 0.003, level: 0.24, filters: [bandpass(vary(1250, 0.2, rng), 0.8, sampleRate)] }, rng, sampleRate);
}

function addKeyClick(out: Float32Array, at: number, isHeavy: boolean, rng: SynthInput["rng"], sampleRate: number): void {
  if (!isHeavy) {
    addPlasticKey(out, at, rng, sampleRate);
    return;
  }
  const f = vary(2200, 0.15, rng);
  addNoise(out, { at, decay: 0.008, level: 0.9, filters: [bandpass(f, 2.0, sampleRate)] }, rng, sampleRate);
  // Low mechanical clunk of a typewriter keybar
  addNoise(out, { at: at + 0.003, decay: 0.015, level: 0.55, filters: [bandpass(420, 1.8, sampleRate)] }, rng, sampleRate);
}

function addCarriageBell(out: Float32Array, at: number, sampleRate: number): void {
  const start = Math.round(at * sampleRate);
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / sampleRate;
    if (t > 0.7) break;
    const env = (1 - dmath.exp(-t / 0.0015)) * dmath.exp(-t / 0.18);
    const s = dmath.sin(2 * Math.PI * 2460 * t) + 0.45 * dmath.sin(2 * Math.PI * 6620 * t);
    out[i] = (out[i] ?? 0) + 0.42 * env * s;
  }
}

function renderKeyboard(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  let t = 0.03;
  while (t < seconds - 0.05) {
    addKeyClick(out, t, false, rng, sampleRate);
    // Occasional slightly longer pause between words
    const pause = rng.next() < 0.18 ? 0.12 + rng.next() * 0.1 : 0.045 + rng.next() * 0.065;
    t += pause;
  }
}

function renderTypewriter(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const stopAt = Math.max(0.25, seconds - 0.55);
  let t = 0.04;
  while (t < stopAt) {
    addKeyClick(out, t, true, rng, sampleRate);
    t += 0.095 + rng.next() * 0.085;
  }
  // Carriage return bell + slide zip
  const bellAt = Math.min(seconds - 0.4, stopAt + 0.06);
  if (bellAt > 0.1) {
    addCarriageBell(out, bellAt, sampleRate);
    addNoise(out, { at: bellAt + 0.12, decay: 0.1, level: 0.25, filters: [highpass(2600, 0.8, sampleRate)] }, rng, sampleRate);
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);
  if (variant === "keyboard") renderKeyboard(out, seconds, sampleRate, rng);
  else renderTypewriter(out, seconds, sampleRate, rng);
  return finish(out, { attack: 0.001, endFade: 0.04, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const typing: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Typing & keystrokes (sound effect) for office, detective, and dialogue scenes. Variants "keyboard" (default, rapid mechanical keys) and "typewriter" (vintage clack with carriage-return bell). `len` sets its length (default 2.0 s).',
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
