import { describe, expect, it } from "vitest";
import { demoScore } from "../src/demo.ts";
import { parseScore, render } from "../src/index.ts";

describe.each(["shakuhachi", "shamisen"] as const)("the %s demo", (name) => {
  it("is a valid score", () => {
    expect(() => parseScore(demoScore(name))).not.toThrow();
  });

  it("renders to audible audio", async () => {
    const score = parseScore(demoScore(name));
    const rendered = await render(score, { sampleRate: 44100 });
    const peak = rendered.audio.reduce((m, ch) => ch.reduce((p, v) => Math.max(p, Math.abs(v)), m), 0);
    expect(peak).toBeGreaterThan(0.01);
  });
});

describe("the shakuhachi demo ending", () => {
  it("is a single note, not a chord", () => {
    const score = demoScore("shakuhachi") as { tracks: { notes: Record<string, unknown>[] }[] };
    const notes = score.tracks[0]?.notes ?? [];
    expect(notes.some((n) => "chord" in n)).toBe(false);
    expect(notes[notes.length - 1]).toMatchObject({ pitch: "G4" });
  });
});
