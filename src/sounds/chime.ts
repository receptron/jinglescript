// Chime: iconic Japanese & everyday bell signals for sound novels and slice-of-life scenes.
// "windbell" is a glass/metal furin swaying in the breeze; "crossing" is a railway crossing bell
// ("kan-kan-kan"); "school" is the classic four-note Westminster chime.
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["windbell", "crossing", "school"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { windbell: -5.1, crossing: 0.6, school: -1.4 };

const BELL_MODES = [
  { ratio: 1, level: 1.0, decay: 1.0 },
  { ratio: 2.756, level: 0.45, decay: 0.55 },
  { ratio: 5.404, level: 0.22, decay: 0.3 },
] as const;

function addBellStrike(out: Float32Array, startSec: number, freq: number, decaySec: number, amp: number, sampleRate: number): void {
  const start = Math.round(startSec * sampleRate);
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / sampleRate;
    if (t > decaySec * 5) break;
    const attack = 1 - dmath.exp(-t / 0.002);
    let s = 0;
    for (const mode of BELL_MODES) {
      const f = freq * mode.ratio;
      if (partialAllowed(f, sampleRate)) s += mode.level * dmath.exp(-t / (decaySec * mode.decay)) * dmath.sin(2 * Math.PI * f * t);
    }
    out[i] = (out[i] ?? 0) + amp * attack * s;
  }
}

function renderWindbell(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const base = 1880 + rng.next() * 240;
  let t = 0.08;
  while (t < seconds - 0.35) {
    const f = base * (0.98 + rng.next() * 0.04);
    addBellStrike(out, t, f, 0.55, 0.45 + rng.next() * 0.35, sampleRate);
    t += 0.28 + rng.next() * 0.65;
  }
}

function renderCrossing(out: Float32Array, seconds: number, sampleRate: number): void {
  // Classic Japanese railway crossing: paired slightly-detuned bell tones at ~120 strikes/min.
  let t = 0.05;
  while (t < seconds - 0.25) {
    addBellStrike(out, t, 710, 0.24, 0.45, sampleRate);
    addBellStrike(out, t, 765, 0.22, 0.38, sampleRate);
    t += 0.48;
  }
}

function renderSchool(out: Float32Array, seconds: number, sampleRate: number): void {
  // Westminster chime phrase: F4, A4, G4, C4.
  const notes = [349.23, 440.0, 392.0, 261.63];
  const step = Math.min(0.65, (seconds - 0.4) / notes.length);
  for (let i = 0; i < notes.length; i++) {
    const freq = notes[i] ?? 440;
    addBellStrike(out, 0.08 + i * step, freq, i === notes.length - 1 ? 1.1 : 0.65, 0.55, sampleRate);
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  if (variant === "windbell") renderWindbell(out, seconds, sampleRate, rng);
  else if (variant === "crossing") renderCrossing(out, seconds, sampleRate);
  else renderSchool(out, seconds, sampleRate);

  return finish(out, { attack: 0.002, endFade: 0.05, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const chime: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Everyday bell chimes (sound effect) for slice-of-life and Japanese sound novels. Variants "windbell" (default, furin), "crossing" (railway crossing bell) and "school" (Westminster school chime). `len` sets its length (default 3.0 s).',
    pitched: false,
    duration: { defaultSeconds: 3.0, maxSeconds: 12 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
