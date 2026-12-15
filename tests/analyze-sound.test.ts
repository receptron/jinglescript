import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyzeSound } from "../src/analyze.ts";
import { manage, ManageInputSchema, MANAGE_ACTIONS } from "../src/manage.ts";
import { createMcpServer, MCP_TOOL } from "../src/mcp.ts";
import { parseScore } from "../src/score.ts";
import type { SoundAnalysis } from "../src/analyze.ts";

// Self-contained fixtures: this file needs nothing from examples/. A kick of three layers on A1,
// hit at 0.5 s, with no reverb and no limiter so the engine's own levels reach the analysis.
const ONSET = 0.5;
const kick = (clickGain: number | undefined) => ({
  format: "jinglescript/1",
  tempo: 120,
  length: { seconds: 1.5 },
  seed: 3,
  master: { reverb: "none", limiter: false },
  instruments: {
    body: { blocks: [{ osc: "sine", env: { attack: 0.002, decay: 0.5 } }, { pitchEnv: { from: 24, to: 0, time: 0.08 } }] },
    low: { blocks: [{ osc: "sine", ratio: 0.5, env: { attack: 0.004, decay: 0.35 } }] },
    click: { blocks: [{ noise: "white", burst: 0.004, filter: { type: "bandpass", cutoff: 4000, q: 1 } }] },
    kick: { layers: [{ base: "body" }, { base: "low", gain: -6 }, ...(clickGain === undefined ? [] : [{ base: "click", gain: clickGain }])] },
  },
  tracks: [{ instrument: "kick", notes: [{ at: 1, pitch: "A1", vel: 0.9 }] }],
});

const client = new Client({ name: "test", version: "0" });
beforeAll(async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer("unused-out-dir").connect(serverSide);
  await client.connect(clientSide);
});
afterAll(async () => {
  await client.close();
});

async function analyze(args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name: MCP_TOOL, arguments: { action: "analyzeSound", ...args } });
  const content = Array.isArray(result.content) ? result.content : [];
  const first: unknown = content[0];
  const text = typeof first === "object" && first !== null && "text" in first && typeof first.text === "string" ? first.text : "";
  return { text, isError: result.isError === true };
}

async function window(clickGain: number | undefined, start: number, end: number): Promise<SoundAnalysis> {
  const result = await analyze({ score: kick(clickGain), windowStart: start, windowEnd: end, fundamentalHz: 55 });
  expect(result.isError).toBe(false);
  return JSON.parse(result.text);
}

const band = (a: SoundAnalysis, name: string) => a.bands?.bands.find((b) => b.name === name);
/** Absolute power of the low end (sub + low bands), dBFS. */
const lowEndDbfs = (a: SoundAnalysis): number => 10 * Math.log10(["sub", "low"].reduce((s, n) => s + 10 ** ((band(a, n)?.levelDbfs ?? -200) / 10), 0));

describe("analyzeSound action", () => {
  it("is an action of the one tool, and needs a score", () => {
    expect(MANAGE_ACTIONS).toContain("analyzeSound");
    expect(ManageInputSchema.safeParse({ action: "analyzeSound" }).success).toBe(false);
    expect(ManageInputSchema.safeParse({ action: "analyzeSound", score: kick(undefined), fundamentalHz: 0 }).success).toBe(false);
    expect(ManageInputSchema.safeParse({ action: "analyzeSound", score: kick(undefined), windowStart: -1 }).success).toBe(false);
  });

  it("answers with the window used, the sample rate, the stage and every measurement", async () => {
    const a = await window(-10, 0.4, 1.4);
    expect(a.window).toEqual({ startSeconds: 0.4, endSeconds: 1.4, seconds: 1, samples: 48000 });
    expect(a.sampleRate).toBe(48000);
    expect(a.stage).toMatch(/before encoding/);
    expect(a.level.integratedLufs).not.toBeNull();
    expect(a.spectrum?.fftSize).toBe(4096);
    expect(a.harmonics?.levels).toHaveLength(8);
    expect(a.envelope?.riseSeconds).not.toBeNull();
    expect(a.envelope?.decay20DbSeconds).not.toBeNull();
  });

  it("is repeatable: the same call gives the same text", async () => {
    const args = { score: kick(-10), windowStart: 0.49, windowEnd: 0.53 };
    expect((await analyze(args)).text).toBe((await analyze(args)).text);
  });

  it("does not change what a render produces", async () => {
    const before = await manage({ action: "renderScore", score: kick(-10) });
    await manage({ action: "analyzeSound", score: kick(-10) });
    const after = await manage({ action: "renderScore", score: kick(-10) });
    expect(after.text).toBe(before.text);
  });

  it("rejects bad ranges and bad scores as errors the model can act on", async () => {
    expect((await analyze({ score: kick(-10), windowStart: 1, windowEnd: 0.5 })).text).toMatch(/must be after start/);
    expect((await analyze({ score: kick(-10), windowStart: 5 })).text).toMatch(/not inside the audio/);
    expect((await analyze({ score: kick(-10), windowStart: 0, windowEnd: 45 })).text).toMatch(/at most 30 s/);
    const bad = await analyze({ score: { ...kick(-10), tempo: 5 } });
    expect(bad.isError).toBe(true);
    expect(JSON.parse(bad.text)).toMatchObject({ ok: false });
  });

  it("reads a score from a string and analyzes the library function the same way", async () => {
    const viaManage = JSON.parse((await manage({ action: "analyzeSound", score: JSON.stringify(kick(-10)), windowStart: 0.49, windowEnd: 0.53 })).text);
    const direct = await analyzeSound(parseScore(kick(-10)), { start: 0.49, end: 0.53 });
    expect(viaManage).toMatchObject({ ok: true, window: direct.window, level: direct.level, bands: direct.bands, spectrum: direct.spectrum });
  });
});

describe("end to end: make the kick easier to hear without making its low end louder", () => {
  // The attack is the first 40 ms from just before the onset, the body the 150 ms after it.
  const attack = (g: number | undefined) => window(g, ONSET - 0.01, ONSET + 0.03);
  const body = (g: number | undefined) => window(g, ONSET + 0.03, ONSET + 0.18);

  it("removing the click lowers the attack's high-frequency energy", async () => {
    const without = await attack(undefined);
    const withClick = await attack(-10);
    expect(band(without, "high")?.fraction ?? 0).toBeLessThan(band(withClick, "high")?.fraction ?? 0);
    expect(band(without, "high")?.levelDbfs ?? -Infinity).toBeLessThan(band(withClick, "high")?.levelDbfs ?? -Infinity);
  });

  it("raising the click lifts the attack's highs, leaves the body alone, and does not raise the low end", async () => {
    const [baseline, louder] = [await attack(-10), await attack(-4)];
    expect((band(louder, "high")?.levelDbfs ?? 0) - (band(baseline, "high")?.levelDbfs ?? 0)).toBeGreaterThan(3);
    expect(band(louder, "high")?.fraction ?? 0).toBeGreaterThan(band(baseline, "high")?.fraction ?? 1);
    // Absolute low-end power: each render is scaled as a whole (the click raises the peak), so the
    // low end may fall a little; it must not rise.
    expect(lowEndDbfs(louder)).toBeLessThanOrEqual(lowEndDbfs(baseline) + 0.1);
    expect(lowEndDbfs(louder)).toBeGreaterThan(lowEndDbfs(baseline) - 3);
    // The body after the attack has the same peak frequency in both.
    const [bodyBaseline, bodyLouder] = [await body(-10), await body(-4)];
    expect(bodyLouder.spectrum?.peaks[0]?.frequencyHz).toBe(bodyBaseline.spectrum?.peaks[0]?.frequencyHz);
    expect(Math.abs((bodyBaseline.spectrum?.peaks[0]?.frequencyHz ?? 0) - 55)).toBeLessThanOrEqual(bodyBaseline.spectrum?.binWidthHz ?? 0);
  });

  it("derives absolute band power from mean-square level and the fraction", async () => {
    const a = await attack(-10);
    const ms = 10 ** ((a.level.rmsDbfs ?? 0) / 10);
    for (const b of a.bands?.bands ?? []) {
      if (b.levelDbfs !== null && b.fraction > 0.01) expect(Math.abs(b.levelDbfs - 10 * Math.log10(ms * b.fraction))).toBeLessThanOrEqual(0.2);
    }
  });
});
