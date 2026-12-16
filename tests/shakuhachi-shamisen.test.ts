import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildInstruments } from "../src/custom/instruments.ts";
import { BlocksDefinitionSchema } from "../src/custom/schema.ts";
import { checkScore, parseScore, render } from "../src/index.ts";
import { INSTRUMENT_NAMES, INSTRUMENTS } from "../src/instruments/index.ts";
import * as shakuhachiModule from "../src/instruments/shakuhachi.ts";
import * as shamisenModule from "../src/instruments/shamisen.ts";
import { midiToFrequency, pitchToMidi } from "../src/pitch.ts";
import { createRng } from "../src/rng.ts";

const RATE = 48000;
const { shakuhachi, shamisen } = INSTRUMENTS;

const play = (name: "shakuhachi" | "shamisen", pitch: string, variant: string | undefined, hold = 1, seed = 7): Float32Array => {
  const midi = pitchToMidi(pitch) ?? 60;
  return INSTRUMENTS[name].synthesize({ midi, frequency: midiToFrequency(midi), velocity: 0.8, hold, variant, sampleRate: RATE, rng: createRng(seed) });
};

const GROUPS = [
  { name: "shakuhachi", module: shakuhachiModule, defaults: "mid", range: { low: "D4", high: "D6" }, sustained: true, midi: 74 },
  { name: "shamisen", module: shamisenModule, defaults: "mid", range: { low: "C3", high: "C6" }, sustained: false, midi: 50 },
] as const;

describe.each(GROUPS)("$name", ({ name, module, defaults, range, sustained }) => {
  const { descriptor } = INSTRUMENTS[name];

  it("is registered with its variants, a musical default first, and its range", () => {
    expect(INSTRUMENT_NAMES).toContain(name);
    expect(descriptor.kind).toBe("instrument");
    expect(descriptor.pitched).toBe(true);
    expect(descriptor.sustained).toBe(sustained);
    expect(descriptor.range).toEqual(range);
    expect(descriptor.variants).toEqual(module.VARIANTS);
    expect(descriptor.variants[0]).toBeDefined();
    expect(module.DEFAULT_VARIANT).toBe(defaults);
    expect(descriptor.variants).toContain(defaults);
    expect(descriptor.transpose).toBe(0);
  });

  it("plays its default variant when a note names none", () => {
    expect(play(name, range.low, undefined)).toEqual(play(name, range.low, defaults));
  });

  it("gives every variant its own sound", () => {
    const notes = descriptor.variants.map((variant) => play(name, "A4", variant));
    for (const [i, a] of notes.entries()) {
      for (const b of notes.slice(i + 1)) expect(a).not.toEqual(b);
    }
  });

  it.each(module.VARIANTS)("variant %s is the block definition it is written as, through the block engine", (variant) => {
    const definition = BlocksDefinitionSchema.parse(Object.entries(module.DEFINITIONS).find(([key]) => key === variant)?.[1]);
    const { table, issues } = buildInstruments({ custom: definition });
    expect(issues).toEqual([]);
    const custom = table.get("custom");
    for (const pitch of [range.low, "A4", range.high]) {
      for (const seed of [7, 3]) {
        const built = play(name, pitch, variant, 1.3, seed);
        const midi = pitchToMidi(pitch) ?? 60;
        const same = custom?.synthesize({
          midi,
          frequency: midiToFrequency(midi),
          velocity: 0.8,
          hold: 1.3,
          variant: undefined,
          sampleRate: RATE,
          rng: createRng(seed),
        });
        expect(built).toEqual(same);
      }
    }
  });

  it("is accepted by a score with each variant, and a made-up variant is refused with the list", () => {
    const score = (variant: string) => ({
      format: "jinglescript/1",
      tempo: 60,
      length: { seconds: 3 },
      tracks: [{ instrument: name, notes: [{ at: 0, pitch: range.low, variant }] }],
    });
    for (const variant of descriptor.variants) expect(checkScore(score(variant)).errors).toEqual([]);
    const errors = checkScore(score("nope")).errors;
    expect(JSON.stringify(errors)).toContain(descriptor.variants.join(", "));
  });

  it("has no custom-instrument name clash: a score may not redefine it", () => {
    const { issues } = buildInstruments({ [name]: BlocksDefinitionSchema.parse({ blocks: [{ osc: "sine" }] }) });
    expect(issues.length).toBeGreaterThan(0);
  });
});

describe("shakuhachi holds for len, shamisen rings out", () => {
  it.each(shakuhachiModule.VARIANTS)("shakuhachi %s is as long as it is held (plus its release)", (variant) => {
    const short = play("shakuhachi", "A4", variant, 0.8);
    const long = play("shakuhachi", "A4", variant, 2.8);
    expect((long.length - short.length) / RATE).toBeCloseTo(2, 2);
  });

  it.each(shamisenModule.VARIANTS)("shamisen %s ignores len", (variant) => {
    expect(play("shamisen", "A3", variant, 0.3)).toEqual(play("shamisen", "A3", variant, 3));
    expect(shamisen.descriptor.sustained).toBe(false);
    expect(shakuhachi.descriptor.sustained).toBe(true);
  });
});

describe("examples/tsukimachi.json", () => {
  const raw: unknown = JSON.parse(readFileSync(new URL("../examples/tsukimachi.json", import.meta.url), "utf8"));
  const score = parseScore(raw);

  it("uses the built-ins, with the inhale and the breath tail kept as custom effects", () => {
    expect(Object.keys(score.instruments ?? {})).toEqual(["inhale", "breathTail"]);
    const used = new Set(score.tracks.map((t) => t.instrument));
    expect(used).toEqual(new Set(["inhale", "shakuhachi", "shamisen", "breathTail"]));
  });

  it("keeps the approved score's tracks, mix, cues and seed", () => {
    expect(score.seed).toBe(1108);
    expect(score.tempo).toBe(60);
    expect(score.master).toMatchObject({ reverb: "hall", loudness: -16, fadeOut: 1, limiter: true });
    expect(Object.keys(score.cues ?? {})).toEqual(["shamisenEnters", "answer1", "answer2", "unison", "final"]);
    expect(score.tracks.map((t) => t.name)).toEqual([
      "inhale",
      "shaku-open",
      "shaku-mid",
      "shaku-short",
      "shaku-long",
      "shaku-burst",
      "shaku-end",
      "breath-tail",
      "shamisen-low",
      "shamisen-mid",
      "shamisen-high",
      "shamisen-hit",
    ]);
  });

  it("uses every variant of both instruments", () => {
    const variants = (instrument: string) =>
      new Set(
        score.tracks.filter((t) => t.instrument === instrument).flatMap((t) => t.notes.map((n) => (Array.isArray(n.variant) ? n.variant[0] : n.variant))),
      );
    expect(variants("shakuhachi")).toEqual(new Set(shakuhachiModule.VARIANTS));
    expect(variants("shamisen")).toEqual(new Set(shamisenModule.VARIANTS));
  });

  it("renders to a finite 36 s mix", async () => {
    const { audio, sampleRate } = await render(score);
    expect(audio[0].every(Number.isFinite)).toBe(true);
    expect(audio[0].length / sampleRate).toBeCloseTo(36, 1);
  });
});

// The shamisen's sawari is a partial at 1.007x the fundamental (12.1 cents sharp, kept as approved), and a
// peak finder on the whole tone lands on it in the upper register. So the string's tuning is tested on
// the string block alone, and the sawari is asserted on the whole tone.
describe("shamisen tuning", () => {
  /** Strongest frequency within ±60 cents of `f` over 0.25–0.75 s, in cents from it (windowed DFT). */
  const strongest = (x: Float32Array, f: number, step: number): number => {
    const a = Math.round(0.25 * RATE);
    const b = a + Math.round(0.5 * RATE);
    let best = 0;
    let bestCents = 0;
    for (let cents = -60; cents <= 60; cents += step) {
      const g = f * 2 ** (cents / 1200);
      let re = 0;
      let im = 0;
      for (let i = a; i < b; i++) {
        const w = (0.5 - 0.5 * Math.cos((2 * Math.PI * (i - a)) / (b - a))) * (x[i] ?? 0);
        re += w * Math.cos((2 * Math.PI * g * i) / RATE);
        im += w * Math.sin((2 * Math.PI * g * i) / RATE);
      }
      if (Math.hypot(re, im) > best) {
        best = Math.hypot(re, im);
        bestCents = cents;
      }
    }
    return bestCents;
  };
  const SAWARI_CENTS = 1200 * Math.log2(1.007);

  const stringOnly = (variant: (typeof shamisenModule.VARIANTS)[number], midi: number): Float32Array => {
    const block = shamisenModule.DEFINITIONS[variant].blocks.find((b) => "string" in b);
    const { table, issues } = buildInstruments({ stringOnly: BlocksDefinitionSchema.parse({ blocks: [block] }) });
    expect(issues).toEqual([]);
    const instrument = table.get("stringOnly");
    if (instrument === undefined) throw new Error("string-only instrument was not built");
    return instrument.synthesize({ midi, frequency: midiToFrequency(midi), velocity: 0.8, hold: 1, variant: undefined, sampleRate: RATE, rng: createRng(7) });
  };

  it.each(shamisenModule.VARIANTS)("the string of %s plays in tune (±10 cents) from C3 to C6", (variant) => {
    for (const midi of [48, 60, 72, 84]) {
      expect(Math.abs(strongest(stringOnly(variant, midi), midiToFrequency(midi), 0.5))).toBeLessThanOrEqual(10);
    }
  });

  it.each(shamisenModule.VARIANTS)("the whole C6 of %s peaks at the sawari, 1.007x (12.1 cents), within 1.5 cents", (variant) => {
    const x = play("shamisen", "C6", variant);
    expect(Math.abs(strongest(x, midiToFrequency(84), 0.25) - SAWARI_CENTS)).toBeLessThanOrEqual(1.5);
  });
});
