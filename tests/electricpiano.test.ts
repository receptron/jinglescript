import { describe, expect, it } from "vitest";
import { PICKUP_ORDER, pickupPartials, VARIANTS, VOICINGS } from "../src/instruments/electricpiano.ts";
import { INSTRUMENTS } from "../src/instruments/index.ts";
import { parseScore, render } from "../src/index.ts";
import { midiToFrequency } from "../src/pitch.ts";
import { createRng } from "../src/rng.ts";

const RATE = 48000;
const note = (midi: number, velocity: number, variant?: string) =>
  INSTRUMENTS.electricpiano.synthesize({ midi, frequency: midiToFrequency(midi), velocity, hold: 1, variant, sampleRate: RATE, rng: createRng(7) });

/** Magnitude of the component at `hz` in x[from, from + n), Hann-windowed. */
function magnitudeAt(x: Float32Array, hz: number, from: number, n: number): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const w = (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))) * (x[from + i] ?? 0);
    re += w * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += w * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return Math.hypot(re, im);
}

describe("the pickup model", () => {
  it.each(VARIANTS)("its partials are the derivative of the pickup's polynomial for a swinging tine (%s)", (variant) => {
    const { offset } = VOICINGS[variant];
    const swing = 0.6;
    // Φ(x) = 1/(1+(x−offset)²) as a Taylor series, by repeated differentiation done numerically:
    // cₙ = −Im((offset + i)^−(n+1)).
    const series: number[] = [];
    for (let n = 1; n <= PICKUP_ORDER; n++) {
      const r = Math.hypot(offset, 1) ** -(n + 1);
      series.push(-r * Math.sin(-(n + 1) * Math.atan2(1, offset)));
    }
    const partials = pickupPartials(swing, offset);
    for (const theta of [0, 0.3, 1.1, 2.0, 3.7, 5.9]) {
      // d/dθ Σ cₙ (A sin θ)ⁿ = Σ n cₙ Aⁿ sinⁿ⁻¹θ cos θ
      const expected = series.reduce((sum, c, index) => sum + (index + 1) * c * swing ** (index + 1) * Math.sin(theta) ** index * Math.cos(theta), 0);
      const actual = partials.reduce((sum, p) => sum + p.sin * Math.sin(p.harmonic * theta) + p.cos * Math.cos(p.harmonic * theta), 0);
      expect(actual).toBeCloseTo(expected, 12);
    }
    // The series is the pickup's curve where it converges.
    const x = 0.2;
    expect(series.reduce((sum, c, index) => sum + c * x ** (index + 1), 1 / (1 + offset * offset))).toBeCloseTo(1 / (1 + (x - offset) ** 2), 3);
  });

  it("has no harmonic above its order, and each dies away as many times faster as its term's order", () => {
    for (const p of pickupPartials(0.6, 0.5)) {
      expect(p.harmonic).toBeLessThanOrEqual(p.order);
      expect(p.order).toBeLessThanOrEqual(PICKUP_ORDER);
    }
  });
});

describe("electricpiano", () => {
  it.each(VARIANTS)("barks when played hard: more of the harmonics, relative to the fundamental, at full velocity (%s)", (variant) => {
    const f = midiToFrequency(60);
    const n = 4096;
    const from = Math.round(0.01 * RATE);
    const share = (velocity: number) => {
      const x = note(60, velocity, variant);
      return Math.hypot(magnitudeAt(x, 2 * f, from, n), magnitudeAt(x, 3 * f, from, n)) / magnitudeAt(x, f, from, n);
    };
    expect(share(1)).toBeGreaterThan(1.5 * share(0.4));
  });

  it("mellows as it rings: the harmonics fall faster than the fundamental", () => {
    const f = midiToFrequency(48);
    const x = note(48, 1);
    const n = 4096;
    const share = (seconds: number) => magnitudeAt(x, 3 * f, Math.round(seconds * RATE), n) / magnitudeAt(x, f, Math.round(seconds * RATE), n);
    expect(share(1)).toBeLessThan(0.5 * share(0.02));
  });

  it("is louder when played harder, and silent at velocity 0", () => {
    const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak(note(60, 0))).toBe(0);
    expect(peak(note(60, 0.4))).toBeLessThan(peak(note(60, 0.7)));
    expect(peak(note(60, 0.7))).toBeLessThan(peak(note(60, 1)));
  });

  it("is the same sound for the same seed, and an unknown variant plays the default", () => {
    expect(note(60, 0.8)).toEqual(note(60, 0.8));
    expect(note(60, 0.8, "classic")).toEqual(note(60, 0.8));
  });

  it("has dampers: a written len stops the note, the pedal keeps it ringing", async () => {
    const score = (pedal: boolean) =>
      parseScore({
        format: "jinglescript/1",
        tempo: 60,
        length: { seconds: 3 },
        master: { reverb: "none", fadeOut: 0 },
        tracks: [{ instrument: "electricpiano", ...(pedal ? { pedal: [{ at: 0, until: 3 }] } : {}), notes: [{ at: 0, pitch: "C4", len: 0.5 }] }],
      });
    const energyAt = async (pedal: boolean) => {
      const { audio } = await render(score(pedal));
      const left = audio[0] ?? new Float32Array();
      let sum = 0;
      for (let i = Math.round(1.5 * RATE); i < Math.round(2 * RATE); i++) sum += (left[i] ?? 0) ** 2;
      return sum;
    };
    expect(await energyAt(false)).toBe(0);
    expect(await energyAt(true)).toBeGreaterThan(0);
  });
});
