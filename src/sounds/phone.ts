// Phone: telephone and smartphone alerts for modern & mystery sound novels. "ring" is a classic
// dual-bell landline ring; "vibrate" is a smartphone buzzing on a wooden desk; "dial" is a
// sequence of DTMF touch-tone beeps.
import { bandpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addNoise, pickVariant } from "./shared.ts";

const VARIANTS = ["ring", "vibrate", "dial"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { ring: -0.5, vibrate: 3.1, dial: -0.6 };

const DTMF_PAIRS: readonly (readonly [number, number])[] = [
  [697, 1209],
  [697, 1336],
  [770, 1209],
  [770, 1477],
  [852, 1336],
  [941, 1336],
];

function renderRing(out: Float32Array, seconds: number, sampleRate: number): void {
  const n = out.length;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    if (t > seconds) break;
    const cycle = t % 1.8;
    if (cycle > 1.0) continue;
    const gate = (1 - dmath.exp(-cycle / 0.008)) * (1 - dmath.exp(-(1.0 - cycle) / 0.012));
    const clapper = 0.55 + 0.45 * dmath.sin(2 * Math.PI * 20 * t);
    const gongA = dmath.sin(2 * Math.PI * 1980 * t) + 0.55 * dmath.sin(2 * Math.PI * 2640 * t);
    const gongB = dmath.sin(2 * Math.PI * 2240 * t) + 0.45 * dmath.sin(2 * Math.PI * 3560 * t);
    out[i] = (out[i] ?? 0) + 0.3 * gate * (clapper * gongA + (1 - clapper) * gongB);
  }
}

function renderVibrate(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const n = out.length;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    if (t > seconds) break;
    const cycle = t % 1.0;
    if (cycle > 0.45) continue;
    const env = (1 - dmath.exp(-cycle / 0.015)) * (1 - dmath.exp(-(0.45 - cycle) / 0.02));
    const motor =
      dmath.sin(2 * Math.PI * 155 * t) +
      0.65 * dmath.sin(2 * Math.PI * 310 * t) +
      0.35 * dmath.sin(2 * Math.PI * 465 * t) +
      0.18 * dmath.sin(2 * Math.PI * 620 * t);
    const wobble = 0.88 + 0.12 * dmath.sin(2 * Math.PI * 29 * t);
    out[i] = (out[i] ?? 0) + 0.32 * env * wobble * motor;
  }
  for (let t = 0.02; t < seconds; t += 1.0) {
    addNoise(out, { at: t, decay: 0.16, level: 0.18, filters: [bandpass(520, 2.2, sampleRate)] }, rng, sampleRate);
  }
}

function renderDial(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const step = 0.22;
  const toneLen = 0.11;
  for (let at = 0.04; at + toneLen < seconds; at += step) {
    const pair = DTMF_PAIRS[Math.floor(rng.next() * DTMF_PAIRS.length)] ?? [697, 1209];
    const [f1, f2] = pair;
    const start = Math.round(at * sampleRate);
    for (let i = start; i < out.length; i++) {
      const t = (i - start) / sampleRate;
      if (t > toneLen) break;
      const env = (1 - dmath.exp(-t / 0.004)) * (1 - dmath.exp(-(toneLen - t) / 0.006));
      out[i] = (out[i] ?? 0) + 0.35 * env * (dmath.sin(2 * Math.PI * f1 * t) + dmath.sin(2 * Math.PI * f2 * t));
    }
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);
  if (variant === "ring") renderRing(out, seconds, sampleRate);
  else if (variant === "vibrate") renderVibrate(out, seconds, sampleRate, rng);
  else renderDial(out, seconds, sampleRate, rng);
  return finish(out, { attack: 0.002, endFade: 0.04, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const phone: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Telephone & mobile cues (sound effect) for modern & mystery sound novels. Variants "ring" (default, twin-bell landline), "vibrate" (smartphone buzz on desk) and "dial" (DTMF touch-tone beeps). `len` sets its length (default 2.2 s).',
    pitched: false,
    duration: { defaultSeconds: 2.2, maxSeconds: 10 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
