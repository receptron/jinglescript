// Electric piano with tines and magnetic pickups (the kind with a tine and a tonebar per key). Not
// from the prototype: a small physical model, written as a sum of damped sines so it is band-limited
// by construction.
//
// A hammer sets a tine swinging: x(t) = A·e^(−t/τ)·sin(ωt). A pickup sits next to the tine, a little
// off its rest position, and its flux falls off with distance as a bell curve, Φ(x) = 1/(1+(x−x₀)²).
// The output is dΦ/dt. Φ is not a straight line, so the output has harmonics, and the wider the
// swing the more of them: soft notes are close to a sine, hard notes bark. As a Taylor series,
// Φ(x) = Σ cₙxⁿ, and each xⁿ = Aⁿ·e^(−nt/τ)·sinⁿ(ωt) is a handful of harmonics up to the n-th that
// die away n times faster than the fundamental: the bright attack mellows by itself. No sample is
// ever pushed through a nonlinearity, so nothing aliases; a harmonic too close to Nyquist is left
// out.
//
// On top: the tine's own higher bending modes (a clamped bar: 6.27× and 17.55×, short) for the
// "ting" of the attack, and a soft hammer thump.
import { addModes, addNoiseBurst, buffer, finish, partialAllowed, RING_TIME_CONSTANTS } from "./common.ts";
import type { Instrument, SynthInput } from "./types.ts";
import * as dmath from "../dsp/math.ts";

export const VARIANTS = ["classic", "mellow", "bright", "tremolo"] as const;
export type ElectricPianoVariant = (typeof VARIANTS)[number];
const DEFAULT_VARIANT: ElectricPianoVariant = "classic";

/**
 * Where the pickup's axis is, in pickup widths from the tine at rest — how the real instrument is
 * voiced. On the axis (0) only even harmonics would come out, far from it only the fundamental;
 * nearer means more second harmonic and more bark. `level` (dB) matches a C5 at full velocity to
 * the marimba's loudness.
 */
export const VOICINGS: Record<ElectricPianoVariant, { offset: number; tremolo: boolean; level: number }> = {
  classic: { offset: 0.5, tremolo: false, level: 3.3 },
  mellow: { offset: 0.9, tremolo: false, level: 3.9 },
  bright: { offset: 0.35, tremolo: false, level: 4.4 },
  tremolo: { offset: 0.5, tremolo: true, level: 5.1 },
};
/** Terms of the pickup's Taylor series kept: the highest harmonic of the model. */
export const PICKUP_ORDER = 6;
/**
 * How far a C4 tine swings at full velocity, in pickup widths. The series converges for swings
 * below √(1+offset²); cut off at PICKUP_ORDER it is a polynomial pickup curve of that shape.
 */
export const SWING = 0.62;
/** Low tines are longer and swing wider (more bark in the bass), high ones less: swing ∝ (C4/f)^SWING_SLOPE, within SWING_LIMITS. */
const SWING_SLOPE = 0.3;
const SWING_LIMITS = { min: 0.25, max: 0.75 };
/** Time constant of a C4 tine's swing, seconds; ∝ (C4/f)^RING_SLOPE within RING_LIMITS: low notes sing longer. */
export const RING_SECONDS = 1.3;
const RING_SLOPE = 0.4;
const RING_LIMITS = { min: 0.3, max: 2.4 };
/** The tine's second and third bending modes, at full velocity; they scale with velocity squared (a soft touch barely excites them). */
export const TINE_MODES = [
  { ratio: 6.267, level: 0.1, decay: 0.07 },
  { ratio: 17.547, level: 0.03, decay: 0.02 },
];
/** The neoprene hammer tip: a short, soft thump. */
export const THUMP = { seconds: 0.004, level: 0.03 };
export const TREMOLO_HZ = 5;
export const TREMOLO_DEPTH = 0.4;
const C4_HZ = 261.63;
const MIN_SECONDS = 1.5;
const MAX_SECONDS = 6;
const DAMPER_SECONDS = 0.3;
const END_FADE_SECONDS = 0.01;
/** Fades when the key is struck again or released (the felt damper is softer than a piano's). */
const RESTRIKE_SECONDS = 0.06;
const RELEASE_SECONDS = 0.14;
/** cₙ of Φ(x) = 1/(1+(x−x₀)²) = Σ cₙxⁿ: cₙ = −Im(z₀^−(n+1)) with z₀ = x₀ + i. */
function pickupSeries(offset: number, order: number): number[] {
  const norm = offset * offset + 1;
  // 1/z₀
  const invRe = offset / norm;
  const invIm = -1 / norm;
  let re = invRe;
  let im = invIm;
  const series: number[] = [];
  for (let n = 1; n <= order; n++) {
    const nextRe = re * invRe - im * invIm;
    im = re * invIm + im * invRe;
    re = nextRe;
    series.push(-im);
  }
  return series;
}

function binomial(n: number, k: number): number {
  let value = 1;
  for (let i = 1; i <= k; i++) value = (value * (n - k + i)) / i;
  return value;
}

interface Partial {
  harmonic: number;
  /** Amplitudes of sin(kωt) and cos(kωt) at t = 0. */
  sin: number;
  cos: number;
  /** Its envelope is e^(−order·t/τ). */
  order: number;
}

/**
 * dΦ/dt for x = A·e^(−t/τ)·sin(ωt), as partials (the slow change of the envelope is left out of the
 * derivative, and the common factor ω with it). sinⁿ is a sum of sin(kωt) for odd n and of cos(kωt)
 * for even n, k = n, n−2, …; the derivative turns sin(kθ) into k·cos(kθ) and cos(kθ) into −k·sin(kθ).
 */
export function pickupPartials(swing: number, offset: number, order = PICKUP_ORDER): Partial[] {
  const partials: Partial[] = [];
  let power = 1;
  // 2^(n−1)
  let halves = 0.5;
  pickupSeries(offset, order).forEach((coefficient, index) => {
    const n = index + 1;
    power *= swing;
    halves *= 2;
    const half = Math.floor(n / 2);
    for (let j = 0; 2 * j < n; j++) {
      const harmonic = n - 2 * j;
      const sign = (half - j) % 2 === 0 ? 1 : -1;
      const amplitude = (coefficient * power * sign * binomial(n, j) * harmonic) / halves;
      partials.push(n % 2 === 1 ? { harmonic, sin: 0, cos: amplitude, order: n } : { harmonic, sin: -amplitude, cos: 0, order: n });
    }
  });
  return partials;
}

/** Adds level·e^(−t/τ)·(a·sin(wi) + b·cos(wi)): rotation and repeated multiplication, as addDampedSine. */
function addDampedPartial(out: Float32Array, w: number, a: number, b: number, tau: number, sampleRate: number): void {
  const cw = dmath.cos(w);
  const sw = dmath.sin(w);
  const decay = dmath.exp(-1 / (tau * sampleRate));
  let s = 0;
  let c = 1;
  let amp = 1;
  for (let i = 0; i < out.length; i++) {
    out[i] = (out[i] ?? 0) + amp * (a * s + b * c);
    const next = s * cw + c * sw;
    c = c * cw - s * sw;
    s = next;
    amp *= decay;
  }
}

const clamp = (value: number, { min, max }: { min: number; max: number }): number => Math.min(max, Math.max(min, value));

function isVariant(name: string | undefined): name is ElectricPianoVariant {
  return VARIANTS.some((v) => v === name);
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, velocity } = input;
  const voicing = VOICINGS[isVariant(input.variant) ? input.variant : DEFAULT_VARIANT];
  const f = input.frequency ?? C4_HZ;
  const tau = clamp(RING_SECONDS * dmath.pow(C4_HZ / f, RING_SLOPE), RING_LIMITS);
  const reach = clamp(SWING * dmath.pow(C4_HZ / f, SWING_SLOPE), SWING_LIMITS);
  const seconds = Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, RING_TIME_CONSTANTS * tau));
  const out = buffer(seconds, sampleRate);
  // Scaled so the linear term has the same level on every key: only the harmonics differ.
  const scale = 1 / reach;
  for (const partial of pickupPartials(reach * velocity, voicing.offset)) {
    const hz = f * partial.harmonic;
    if (!partialAllowed(hz, sampleRate)) continue;
    addDampedPartial(out, (2 * Math.PI * hz) / sampleRate, partial.sin * scale, partial.cos * scale, tau / partial.order, sampleRate);
  }
  addModes(
    out,
    f,
    TINE_MODES.map((mode) => ({ ...mode, level: mode.level * velocity * velocity })),
    sampleRate,
  );
  addNoiseBurst(out, THUMP.seconds, THUMP.level * velocity, input.rng, sampleRate);
  if (voicing.tremolo) {
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * (1 - (TREMOLO_DEPTH * (1 - dmath.cos((2 * Math.PI * TREMOLO_HZ * i) / sampleRate))) / 2);
  }
  const cut = seconds >= MAX_SECONDS;
  // Velocity is already in the swing (and through it in the tone), so it is not applied again.
  return finish(out, { attack: 0.002, endFade: cut ? DAMPER_SECONDS : END_FADE_SECONDS, gain: dmath.dbToGain(voicing.level) }, sampleRate);
}

export const electricpiano: Instrument = {
  descriptor: {
    kind: "instrument",
    description:
      "Electric piano with tines and pickups, modelled: round and bell-like when played softly, with a growing bark when played hard (vel changes the tone, not only the level). Mellow chords, lo-fi, soul, city pop, calm tech and vlog stings. Variants: classic, mellow (rounder), bright (more bark), tremolo (classic with a 5 Hz tremolo). It has dampers like a piano: a written len releases the key, the track's pedal keeps released notes ringing.",
    pitched: true,
    sustained: false,
    damper: { restrike: RESTRIKE_SECONDS, release: RELEASE_SECONDS },
    range: { low: "E1", high: "C7" },
    variants: VARIANTS,
    transpose: 0,
    synthetic: false,
  },
  synthesize,
};
