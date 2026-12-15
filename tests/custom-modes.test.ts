import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderBlocks } from "../src/custom/engine.ts";
import { BlocksDefinitionSchema, ModeSchema } from "../src/custom/schema.ts";
import { checkScore, parseScore, render } from "../src/index.ts";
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

describe("the swelling, shimmering bell (examples/bell-modes)", () => {
  const dir = new URL("../examples/bell-modes/", import.meta.url);
  const load = (name: string): unknown => JSON.parse(readFileSync(new URL(name, dir), "utf8"));

  it.each(["bell-layers-baseline.json", "bell-per-mode.json", "bell-steady.json"])("%s validates and renders to identical PCM twice", async (name) => {
    const raw = load(name);
    expect(checkScore(raw).errors).toEqual([]);
    const [a, b] = [await render(parseScore(raw)), await render(parseScore(raw))];
    expect(a.audio.every((channel) => channel.every(Number.isFinite))).toBe(true);
    expect(hash(a.audio[0] ?? new Float32Array())).toBe(hash(b.audio[0] ?? new Float32Array()));
  });

  it("the per-mode form is one instrument where the layered baseline needs three", () => {
    const count = (name: string): number => Object.keys((load(name) as { instruments: object }).instruments).length;
    expect(count("bell-per-mode.json")).toBe(1);
    expect(count("bell-layers-baseline.json")).toBe(3);
  });

  it("the swell and shimmer change the audio against the steady control", async () => {
    const [swell, steady] = [await render(parseScore(load("bell-per-mode.json"))), await render(parseScore(load("bell-steady.json")))];
    expect(hash(swell.audio[0] ?? new Float32Array())).not.toBe(hash(steady.audio[0] ?? new Float32Array()));
  });
});

describe("per-mode tremolo", () => {
  const base = { ratio: 1, level: 1, decay: 4 };

  it("is an optional { rate, depth } object on a mode, with the lfo block's defaults", () => {
    expect(ModeSchema.parse({ ...base, tremolo: {} }).tremolo).toEqual({ rate: 5.5, depth: 0.25 });
    expect(ModeSchema.parse({ ...base, tremolo: { rate: 5, depth: 0.15 } }).tremolo).toEqual({ rate: 5, depth: 0.15 });
    for (const tremolo of [{ rate: 0.09 }, { rate: 41 }, { depth: -0.1 }, { depth: 1.1 }, { rate: "fast" }, { speed: 5 }, 3]) {
      expect(ModeSchema.safeParse({ ...base, tremolo }).success).toBe(false);
    }
  });

  it("reports an invalid tremolo in a score as an error naming it", () => {
    const score = {
      format: "jinglescript/1",
      tempo: 120,
      length: { seconds: 2 },
      instruments: { bell: { blocks: [{ modes: [{ ...base, tremolo: { depth: 2 } }] }] } },
      tracks: [{ instrument: "bell", notes: [{ at: 0, pitch: "C5" }] }],
    };
    const result = checkScore(score);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result.errors)).toContain("tremolo");
  });

  it("with depth 0 changes nothing", () => {
    expect(hash(raw([{ ...base, tremolo: { rate: 7, depth: 0 } }]).out)).toBe(hash(raw([base]).out));
  });

  it("dips the level of its partial by `depth` at `rate`, starting at full level", () => {
    const x = raw([{ ...base, tremolo: { rate: 5, depth: 1 } }]).out;
    const plain = raw([base]).out;
    // 5 Hz: the dips are at 0.1 s, 0.3 s …, the crests at 0, 0.2 s …
    expect(Math.abs((x[10] ?? 0) - (plain[10] ?? 0))).toBeLessThan(1e-4);
    expect(levelDb(x, 0.1)).toBeLessThan(levelDb(plain, 0.1) - 20);
    expect(Math.abs(levelDb(x, 0.2) - levelDb(plain, 0.2))).toBeLessThan(1);
    // A depth of 0.15 shimmers by about 1.4 dB (1 - 0.15 = 0.85).
    const shimmer = raw([{ ...base, tremolo: { rate: 5, depth: 0.15 } }]).out;
    expect(levelDb(plain, 0.1) - levelDb(shimmer, 0.1)).toBeGreaterThan(1);
    expect(levelDb(plain, 0.1) - levelDb(shimmer, 0.1)).toBeLessThan(1.7);
  });

  it("modulates only its own partial: the others are the same as without it", () => {
    const steady = { ratio: 1, level: 1, decay: 3 };
    const shimmer = { ratio: 2.76, level: 0.6, decay: 2, tremolo: { rate: 6, depth: 0.5 } };
    const together = raw([steady, shimmer]).out;
    const a = raw([steady]).out;
    const b = raw([shimmer]).out;
    for (let i = 0; i < b.length; i += 89) expect(together[i] ?? 0).toBeCloseTo((a[i] ?? 0) + (b[i] ?? 0), 5);
    expect(hash(a)).toBe(hash(raw([steady]).out));
    expect(hash(b)).not.toBe(hash(raw([{ ...shimmer, tremolo: undefined }]).out));
  });

  it("composes with the mode's own attack, and with the whole sound's lfo tremolo", () => {
    const both = raw([{ ...base, attack: 0.3, tremolo: { rate: 5, depth: 0.15 } }]).out;
    // The 5 Hz dip falls on 0.3 s, so the loudest frame is a crest beside it: within half a period.
    expect(Math.abs(peakTime(both) - 0.3)).toBeLessThanOrEqual(0.1);
    expect(levelDb(both, 0.05)).toBeLessThan(levelDb(both, 0.4) - 10);
    const lfo = [{ lfo: "tremolo", rate: 3, depth: 0.5 }];
    const global = raw([base], { shaping: lfo }).out;
    const stacked = raw([{ ...base, tremolo: { rate: 6, depth: 0.5 } }], { shaping: lfo }).out;
    expect(hash(stacked)).not.toBe(hash(global));
    expect(hash(global)).toBe(hash(raw([base], { shaping: lfo }).out)); // the global path is untouched
    expect(levelDb(stacked, 0.1)).toBeLessThan(levelDb(global, 0.1) + 0.1);
  });

  it("does not change the note's length, and a skipped partial stays skipped", () => {
    expect(raw([{ ...base, tremolo: { rate: 5, depth: 0.5 } }]).out).toHaveLength(raw([base]).out.length);
    const low = [{ ratio: 1, level: 1, decay: 1 }];
    const high = [...low, { ratio: 40, level: 0.5, decay: 1, tremolo: { rate: 5, depth: 0.5 } }];
    expect(hash(raw(high, { midi: 96 }).out)).toBe(hash(raw(low, { midi: 96 }).out));
  });

  it("stays bounded and finite over the longest note at the fastest rate, under a glide", () => {
    const fast = raw([{ ratio: 1, level: 1, decay: 15, tremolo: { rate: 40, depth: 1 } }]);
    expect(fast.out).toHaveLength(10 * RATE);
    expect(fast.out.every(Number.isFinite)).toBe(true);
    expect(fast.out.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThanOrEqual(1.0001);
    const glide = raw([{ ...base, tremolo: { rate: 8, depth: 0.4 } }], { shaping: [{ pitchEnv: { from: 7, to: 0, time: 0.3 } }] }).out;
    expect(glide.every(Number.isFinite)).toBe(true);
    expect(hash(glide)).toBe(hash(raw([{ ...base, tremolo: { rate: 8, depth: 0.4 } }], { shaping: [{ pitchEnv: { from: 7, to: 0, time: 0.3 } }] }).out));
  });
});
