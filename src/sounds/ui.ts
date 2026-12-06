// UI: clean tactile feedback sounds for menus, dialogue boxes, and HUDs. "select" is a crisp cursor
// tick; "confirm" is a bright two-note chime; "cancel" is a soft muted back-step; "error" is a
// short low double-buzz.
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addGlide, pickVariant } from "./shared.ts";

const VARIANTS = ["select", "confirm", "cancel", "error"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { select: 6.0, confirm: 1.4, cancel: 3.7, error: 1.8 };

function addTone(out: Float32Array, at: number, freq: number, decay: number, amp: number, sampleRate: number): void {
  const start = Math.round(at * sampleRate);
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / sampleRate;
    if (t > decay * 6) break;
    const env = (1 - dmath.exp(-t / 0.002)) * dmath.exp(-t / decay);
    let s = dmath.sin(2 * Math.PI * freq * t);
    if (partialAllowed(freq * 2, sampleRate)) s += 0.25 * dmath.exp(-t / (decay * 0.5)) * dmath.sin(4 * Math.PI * freq * t);
    out[i] = (out[i] ?? 0) + amp * env * s;
  }
}

function renderSelect(out: Float32Array, sampleRate: number): void {
  addGlide(out, { from: 1320, to: 880, glide: 0.012, decay: 0.032, level: 0.75 }, sampleRate);
  addTone(out, 0, 1760, 0.018, 0.28, sampleRate);
}

function renderConfirm(out: Float32Array, sampleRate: number): void {
  // Crisp rising fifth (C6 -> G6)
  addTone(out, 0, 1046.5, 0.075, 0.55, sampleRate);
  addTone(out, 0.065, 1567.98, 0.14, 0.65, sampleRate);
}

function renderCancel(out: Float32Array, sampleRate: number): void {
  // Soft descending step
  addGlide(out, { from: 520, to: 370, glide: 0.04, decay: 0.065, level: 0.55 }, sampleRate);
  addGlide(out, { at: 0.055, from: 370, to: 260, glide: 0.045, decay: 0.08, level: 0.48 }, sampleRate);
}

function renderError(out: Float32Array, sampleRate: number): void {
  // Two short raspy buzzes (165 Hz + 196 Hz dissonant pair)
  const hits = [0, 0.115];
  for (const at of hits) {
    const start = Math.round(at * sampleRate);
    for (let i = start; i < out.length; i++) {
      const t = (i - start) / sampleRate;
      if (t > 0.095) break;
      const env = (1 - dmath.exp(-t / 0.003)) * (1 - dmath.exp(-(0.095 - t) / 0.008));
      const a = dmath.sin(2 * Math.PI * 165 * t) + 0.5 * dmath.sin(2 * Math.PI * 330 * t) + 0.35 * dmath.sin(2 * Math.PI * 495 * t);
      const b = dmath.sin(2 * Math.PI * 196 * t) + 0.45 * dmath.sin(2 * Math.PI * 392 * t);
      out[i] = (out[i] ?? 0) + 0.32 * env * (a + 0.8 * b);
    }
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = variant === "confirm" ? 0.6 : 0.45;
  const out = buffer(seconds, sampleRate);
  if (variant === "select") renderSelect(out, sampleRate);
  else if (variant === "confirm") renderConfirm(out, sampleRate);
  else if (variant === "cancel") renderCancel(out, sampleRate);
  else renderError(out, sampleRate);
  return finish(out, { attack: 0.001, endFade: 0.02, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const ui: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'UI & menu feedback (sound effect). Variants "select" (default, crisp cursor tick), "confirm" (rising two-tone chime), "cancel" (soft back-step) and "error" (low double-buzz).',
    pitched: false,
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
