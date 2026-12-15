import { describe, expect, it } from "vitest";
import { analyzeRendered, AnalysisRangeError } from "../src/analyze.ts";
import { analyzePcm, FFT_SIZE, PcmInputError } from "../src/dsp/analysis.ts";

const RATE = 48000;
const BIN = RATE / FFT_SIZE;
const TWO_PI = 2 * Math.PI;

/** `seconds` of audio, one channel, from a function of time. */
const signal = (seconds: number, f: (t: number) => number, rate = RATE): Float32Array =>
  Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => f(i / rate));
const sine = (hz: number, amplitude: number) => (t: number) => amplitude * Math.sin(TWO_PI * hz * t);

function numbersIn(value: unknown): number[] {
  if (typeof value === "number") return [value];
  if (Array.isArray(value)) return value.flatMap(numbersIn);
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(numbersIn);
  return [];
}

describe("analyzePcm", () => {
  it("answers silence with nulls and a reason, never NaN", () => {
    const r = analyzePcm([new Float32Array(RATE), new Float32Array(RATE)], RATE);
    expect(r.level).toEqual({ truePeakDbtp: null, samplePeakDbfs: null, rmsDbfs: null, crestDb: null, integratedLufs: null });
    expect(r.spectrum).toBeNull();
    expect(r.bands).toBeNull();
    expect(r.envelope).toBeNull();
    expect(Object.keys(r.notes)).toEqual(expect.arrayContaining(["level", "spectrum", "envelope"]));
  });

  it("finds a bin-centred sine within one bin, at its level, with its energy in one band", () => {
    const hz = 100 * BIN; // 1171.875 Hz
    const x = signal(1, sine(hz, 0.5));
    const r = analyzePcm([x, x], RATE);
    const peak = r.spectrum?.peaks[0];
    expect(peak?.relativeDb).toBe(0);
    expect(Math.abs((peak?.frequencyHz ?? 0) - hz)).toBeLessThanOrEqual(BIN);
    expect(r.level.rmsDbfs).toBeCloseTo(-9.0, 0); // 0.5 / sqrt 2
    expect(r.level.crestDb).toBeCloseTo(3.0, 0);
    expect(r.level.samplePeakDbfs).toBeCloseTo(-6.0, 0);
    expect(r.level.integratedLufs).not.toBeNull();
    expect(r.spectrum?.binWidthHz).toBe(Math.round(BIN * 10) / 10);
    const mid = r.bands?.bands.find((b) => b.name === "mid");
    expect(mid?.fraction).toBeGreaterThan(0.999);
    expect(r.bands?.bands.reduce((s, b) => s + b.fraction, 0)).toBeCloseTo(1, 3);
    // The band's own level is the window's level when it holds all the energy.
    expect(mid?.levelDbfs).toBeCloseTo(r.level.rmsDbfs ?? 0, 0);
  });

  it("measures a known harmonic mixture relative to the first harmonic", () => {
    const f0 = 16 * BIN; // 187.5 Hz
    const x = signal(1, (t) => sine(f0, 0.4)(t) + sine(2 * f0, 0.2)(t) + sine(3 * f0, 0.1)(t));
    const r = analyzePcm([x, x], RATE, { fundamentalHz: f0 });
    const levels = r.harmonics?.levels ?? [];
    expect(levels).toHaveLength(8);
    expect(levels[0]?.relativeDb).toBe(0);
    expect(levels[1]?.relativeDb).toBeCloseTo(-6.0, 0);
    expect(levels[2]?.relativeDb).toBeCloseTo(-12.0, 0);
    expect(levels[3]?.relativeDb ?? 0).toBeLessThan(-60);
    expect(r.spectrum?.peaks.map((p) => Math.round(p.frequencyHz / f0))).toEqual([1, 2, 3]);
  });

  it("flags harmonics it cannot resolve, a missing fundamental, and harmonics above Nyquist", () => {
    const short = signal(0.03, sine(55, 0.5));
    const unresolved = analyzePcm([short], RATE, { fundamentalHz: 55 });
    expect(unresolved.harmonics).toBeNull();
    expect(unresolved.notes["harmonics"]).toMatch(/Unresolved/);
    expect(unresolved.spectrum?.fftSize).toBe(1024);
    expect(unresolved.notes["spectrum.resolution"]).toMatch(/Coarse/);

    const x = signal(1, sine(100 * BIN, 0.5));
    expect(analyzePcm([x], RATE, { fundamentalHz: 300 }).notes["harmonics"]).toMatch(/missing/);

    const high = analyzePcm([signal(1, sine(5000, 0.5))], RATE, { fundamentalHz: 5000 });
    const levels = high.harmonics?.levels ?? [];
    expect(levels.find((l) => l.n === 5)?.status).toBe("above-nyquist");
    expect(levels.find((l) => l.n === 5)?.relativeDb).toBeNull();
  });

  it("keeps the spectrum of opposite-polarity stereo (powers are averaged, not summed)", () => {
    const hz = 200 * BIN;
    const left = signal(1, sine(hz, 0.4));
    const right = left.map((v) => -v);
    const stereo = analyzePcm([left, right], RATE);
    const mono = analyzePcm([left], RATE);
    expect(stereo.spectrum).toEqual(mono.spectrum);
    expect(stereo.bands).toEqual(mono.bands);
    expect(stereo.level.rmsDbfs).toBe(mono.level.rmsDbfs);
  });

  it("reports an envelope's rise and the time to fall 20 dB", () => {
    const attack = 0.02;
    const tau = 0.05; // -20 dB after tau * ln 10 = 0.1151 s
    const x = signal(1, (t) => {
      if (t < 0.01) return 0;
      const u = t - 0.01;
      const gain = u < attack ? u / attack : Math.exp(-(u - attack) / tau);
      return gain * Math.sin(TWO_PI * 1000 * t);
    });
    const r = analyzePcm([x, x], RATE);
    const frame = r.envelope?.frameSeconds ?? 0;
    expect(Math.abs((r.envelope?.riseSeconds ?? 0) - 0.8 * attack)).toBeLessThanOrEqual(frame);
    expect(Math.abs((r.envelope?.decay20DbSeconds ?? 0) - tau * Math.LN10)).toBeLessThanOrEqual(frame);
    expect(Math.abs((r.envelope?.peakTimeSeconds ?? 0) - (0.01 + attack))).toBeLessThanOrEqual(frame);
  });

  it("says why a truncated hit has no decay time, and why an onset in the first frame has no rise", () => {
    const hit = signal(0.04, (t) => Math.exp(-t / 0.5) * Math.sin(TWO_PI * 1000 * t));
    const r = analyzePcm([hit], RATE);
    expect(r.envelope?.decay20DbSeconds).toBeNull();
    expect(r.notes["envelope.decay20DbSeconds"]).toMatch(/cut off by the window/);
    expect(r.envelope?.riseSeconds).toBeNull();
    expect(r.notes["envelope.riseSeconds"]).toMatch(/Start the window a little before the onset/);
  });

  it("answers a window too short for a spectrum or loudness with nulls and reasons", () => {
    const r = analyzePcm([signal(100 / RATE, sine(1000, 0.5))], RATE);
    expect(r.level.rmsDbfs).not.toBeNull();
    expect(r.level.integratedLufs).toBeNull();
    expect(r.notes["level.integratedLufs"]).toMatch(/gating block/);
    expect(r.spectrum).toBeNull();
    expect(r.notes["spectrum"]).toMatch(/at least 256/);
    expect(r.envelope).toBeNull();
  });

  it("splits bands at 80, 250, 2000 and 8000 Hz, bounded by Nyquist", () => {
    const wide = analyzePcm([signal(1, sine(1000, 0.5))], RATE);
    expect(wide.bands?.edgesHz).toEqual([0, 80, 250, 2000, 8000, 24000]);
    const narrow = analyzePcm([signal(1, sine(1000, 0.5), 8000)], 8000);
    expect(narrow.bands?.edgesHz).toEqual([0, 80, 250, 2000, 4000]);
    expect(narrow.bands?.bands.map((b) => b.name)).toEqual(["sub", "low", "mid", "high"]);
  });

  it("is repeatable, finite, and bounded to eight peaks", () => {
    const noisy = signal(1, (t) => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].reduce((s, k) => s + sine(300 * k * 1.37, 0.05)(t), 0));
    const a = analyzePcm([noisy, noisy], RATE, { fundamentalHz: 411 });
    const b = analyzePcm([noisy, noisy], RATE, { fundamentalHz: 411 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(numbersIn(a).every(Number.isFinite)).toBe(true);
    expect(a.spectrum?.peaks.length).toBeLessThanOrEqual(8);
  });
});

describe("analyzeRendered windows", () => {
  const audio = [signal(2, sine(1000, 0.5)), signal(2, sine(1000, 0.5))];

  it("reports the window actually used, clamping an end past the audio", () => {
    const r = analyzeRendered(audio, RATE, { start: 0.5, end: 5 });
    expect(r.window).toEqual({ startSeconds: 0.5, endSeconds: 2, seconds: 1.5, samples: 72000 });
    expect(r.sampleRate).toBe(RATE);
    expect(r.stage).toMatch(/master output/);
  });

  it("rejects invalid ranges", () => {
    expect(() => analyzeRendered(audio, RATE, { start: -1 })).toThrow(AnalysisRangeError);
    expect(() => analyzeRendered(audio, RATE, { start: 1, end: 1 })).toThrow(/after start/);
    expect(() => analyzeRendered(audio, RATE, { start: 3 })).toThrow(/not inside the audio/);
    expect(() => analyzeRendered(audio, RATE, { end: Number.NaN })).toThrow(/finite/);
    expect(() => analyzeRendered(audio, RATE, { start: 0, end: 31 })).toThrow(/at most 30 s/);
    expect(() => analyzeRendered(audio, RATE, { fundamentalHz: 0 })).toThrow(/positive frequency/);
  });
});

describe("PCM validation", () => {
  const ok = () => signal(0.5, sine(440, 0.5));
  const both = [analyzePcm, analyzeRendered] as const;

  it.each(both)("rejects malformed channels", (analyze) => {
    expect(() => analyze([], RATE)).toThrow(PcmInputError);
    expect(() => analyze([ok(), ok(), ok()], RATE)).toThrow(/1 or 2 channels/);
    expect(() => analyze([ok(), signal(0.4, sine(440, 0.5))], RATE)).toThrow(/equal lengths/);
    expect(() => analyze([new Float32Array(0)], RATE)).toThrow(/no samples/);
    expect(() => analyze([Array.from(ok()) as unknown as Float32Array], RATE)).toThrow(/Float32Array/);
    expect(() => analyze(null as unknown as Float32Array[], RATE)).toThrow(PcmInputError);
  });

  it.each(both)("rejects invalid sample rates", (analyze) => {
    for (const rate of [0, -48000, 7999, 192001, 44100.5, Number.NaN, Number.POSITIVE_INFINITY, "48000" as unknown as number]) {
      expect(() => analyze([ok()], rate)).toThrow(/sampleRate/);
    }
  });

  it.each(both)("rejects nonfinite samples", (analyze) => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const channel = ok();
      channel[100] = bad;
      expect(() => analyze([ok(), channel], RATE)).toThrow(/not finite/);
    }
  });

  it("rejects an invalid fundamentalHz in analyzePcm", () => {
    for (const hz of [0, -55, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => analyzePcm([ok()], RATE, { fundamentalHz: hz })).toThrow(/fundamentalHz/);
    }
  });

  it("keeps a one-sample window at a non-zero duration", () => {
    const r = analyzeRendered([signal(1, sine(440, 0.5))], RATE, { start: 0.5, end: 0.5 + 1 / RATE + 1e-9 });
    expect(r.window.samples).toBe(1);
    expect(r.window.seconds).toBeGreaterThan(0);
  });
});
