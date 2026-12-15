import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { renderBlocks } from "../src/custom/engine.ts";
import { BlocksDefinitionSchema, ModeSchema } from "../src/custom/schema.ts";
import { checkScore } from "../src/index.ts";
import { midiToFrequency } from "../src/pitch.ts";
import { createRng } from "../src/rng.ts";
import { fixtureSamples } from "./sample-fixture.ts";

const RATE = 48000;
type ModeInput = Record<string, unknown>;

/** One raw note of a modes block (plus any shaping blocks) at `midi`: what the engine renders before level, ramp and fades. */
function raw(modes: ModeInput[], { midi = 69, scale = 1, lowRingsLonger = 0, shaping = [] as object[] } = {}) {
  const definition = BlocksDefinitionSchema.parse({ blocks: [{ modes, lowRingsLonger }, ...shaping] });
  const input = {
    midi,
    frequency: midiToFrequency(midi),
    velocity: 1,
    hold: 1,
    variant: undefined,
    sampleRate: RATE,
    rng: createRng(5),
    samples: fixtureSamples,
  };
  return renderBlocks(definition, input, scale);
}
const hash = (x: Float32Array) =>
  createHash("sha256")
    .update(new Uint8Array(x.buffer, x.byteOffset, x.byteLength))
    .digest("hex");
/** RMS in dB of 20 ms centred on `t`. */
function levelDb(x: Float32Array, t: number): number {
  const a = Math.max(0, Math.round((t - 0.01) * RATE));
  const b = Math.min(x.length, Math.round((t + 0.01) * RATE));
  let sum = 0;
  for (let i = a; i < b; i++) sum += (x[i] ?? 0) ** 2;
  return 10 * Math.log10(sum / Math.max(1, b - a) + 1e-30);
}
/** Time of the loudest 20 ms frame, seconds. */
function peakTime(x: Float32Array): number {
  let best = -Infinity;
  let at = 0;
  for (let t = 0.01; t < x.length / RATE - 0.01; t += 0.01) {
    const v = levelDb(x, t);
    if (v > best) [best, at] = [v, t];
  }
  return at;
}

describe("per-mode attack", () => {
  it("is an optional 0–1 s field of a mode", () => {
    const base = { ratio: 1, level: 1, decay: 1 };
    expect(ModeSchema.safeParse(base).success).toBe(true);
    expect(ModeSchema.safeParse({ ...base, attack: 0 }).success).toBe(true);
    expect(ModeSchema.safeParse({ ...base, attack: 1 }).success).toBe(true);
    expect(ModeSchema.safeParse({ ...base, attack: 1.01 }).success).toBe(false);
    expect(ModeSchema.safeParse({ ...base, attack: -0.1 }).success).toBe(false);
    expect(ModeSchema.safeParse({ ...base, attack: "slow" }).success).toBe(false);
  });

  it("reports an invalid attack in a score as an error naming it", () => {
    const score = {
      format: "jinglescript/1",
      tempo: 120,
      length: { seconds: 2 },
      instruments: { bell: { blocks: [{ modes: [{ ratio: 1, level: 1, decay: 1, attack: 2 }] }] } },
      tracks: [{ instrument: "bell", notes: [{ at: 0, pitch: "C5" }] }],
    };
    const result = checkScore(score);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result.errors)).toContain("attack");
  });

  it("leaves modes with no attack, or an attack of 0, exactly as they were", () => {
    const plain = [
      { ratio: 1, level: 1, decay: 2 },
      { ratio: 2.76, level: 0.4, decay: 0.8 },
    ];
    expect(hash(raw(plain.map((m) => ({ ...m, attack: 0 }))).out)).toBe(hash(raw(plain).out));
  });

  it("rises from silence to its level at `attack`, then decays over `decay` counted from the peak", () => {
    const x = raw([{ ratio: 1, level: 1, decay: 2, attack: 0.3 }]).out;
    expect(Math.abs(peakTime(x) - 0.3)).toBeLessThanOrEqual(0.03);
    const peak = levelDb(x, 0.3);
    expect(levelDb(x, 0.03)).toBeLessThan(peak - 15); // a tenth of the way up
    expect(levelDb(x, 0.15)).toBeLessThan(peak - 3);
    // 2 s is -60 dB counted from the peak: 1 s after it, about -30 dB.
    expect(levelDb(x, 1.3)).toBeGreaterThan(peak - 33);
    expect(levelDb(x, 1.3)).toBeLessThan(peak - 27);
  });

  it("acts on its own mode only: the sum of modes is the sum of their separate notes", () => {
    const steady = { ratio: 1, level: 1, decay: 3 };
    const swell = { ratio: 2.76, level: 0.6, decay: 2, attack: 0.5 };
    const together = raw([steady, swell]).out;
    const a = raw([steady]).out;
    const b = raw([swell]).out;
    expect(together).toHaveLength(a.length); // the longest mode sets the note's length
    // The swelling mode alone is a shorter note (it ends at attack + decay); compare where both exist.
    for (let i = 0; i < b.length; i += 97) expect(together[i] ?? 0).toBeCloseTo((a[i] ?? 0) + (b[i] ?? 0), 5);
    expect(Math.abs(peakTime(b) - 0.5)).toBeLessThanOrEqual(0.03);
  });

  it("counts the attack in the note's length, within the 10 s cap", () => {
    const without = raw([{ ratio: 1, level: 1, decay: 0.5 }]).out.length;
    const swell = raw([{ ratio: 1, level: 1, decay: 0.5, attack: 1 }]).out.length;
    expect(swell - without).toBe(RATE);
    const capped = raw([{ ratio: 1, level: 1, decay: 12, attack: 1 }]);
    expect(capped.cut).toBe(true);
    expect(capped.out).toHaveLength(10 * RATE);
  });

  it("keeps the ring-longer factor and the decay scale on the decay alone", () => {
    const modes = [{ ratio: 1, level: 1, decay: 1, attack: 0.2 }];
    for (const options of [
      { midi: 36, lowRingsLonger: 1 },
      { midi: 84, lowRingsLonger: 1 },
      { midi: 69, scale: 2 },
    ]) {
      expect(Math.abs(peakTime(raw(modes, options).out) - 0.2)).toBeLessThanOrEqual(0.03);
    }
    expect(raw(modes, { midi: 36, lowRingsLonger: 1 }).out.length).toBeGreaterThan(raw(modes, { midi: 60, lowRingsLonger: 1 }).out.length);
  });

  it("skips a partial past the frequency limit as before, with or without an attack", () => {
    const low = [{ ratio: 1, level: 1, decay: 1 }];
    const high = (extra: object) => [...low, { ratio: 40, level: 0.5, decay: 1, ...extra }];
    const c7 = { midi: 96 }; // ×40 is far over Nyquist
    expect(hash(raw(high({}), c7).out)).toBe(hash(raw(low, c7).out));
    // A skipped partial still counts toward the note's length (as it always did), so with an attack the
    // note is longer by that much silence; the sound itself is the same.
    const swelling = raw(high({ attack: 0.3 }), c7).out;
    const plain = raw(low, c7).out;
    expect(swelling.length - plain.length).toBe(Math.round(0.3 * RATE));
    expect(hash(swelling.subarray(0, plain.length))).toBe(hash(plain));
    // What follows is only the first mode's tail, already at -60 dB (0.001) when the plain note ends.
    expect(swelling.subarray(plain.length).every((v) => Math.abs(v) < 0.0011)).toBe(true);
  });

  it("works under a pitch glide, stays finite, and renders the same twice", () => {
    const modes = [
      { ratio: 1, level: 1, decay: 1, attack: 0.1 },
      { ratio: 3, level: 0.3, decay: 0.5 },
    ];
    const shaping = [{ pitchEnv: { from: 12, to: 0, time: 0.2 } }];
    const a = raw(modes, { midi: 60, shaping }).out;
    expect(a.every(Number.isFinite)).toBe(true);
    expect(hash(a)).toBe(hash(raw(modes, { midi: 60, shaping }).out));
    expect(Math.abs(peakTime(a) - 0.1)).toBeLessThanOrEqual(0.06);
  });
});
