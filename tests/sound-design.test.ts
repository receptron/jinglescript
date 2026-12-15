import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { render } from "../src/render.ts";
import { checkScore, parseScore } from "../src/score.ts";

// The cookbook's scores (docs/sound-design.md): each validates and renders offline, twice, to the same PCM.
const dir = new URL("../examples/sound-design/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));

const pcmHash = (audio: readonly Float32Array[]): string => {
  const hash = createHash("sha256");
  for (const channel of audio) hash.update(new Uint8Array(channel.buffer, channel.byteOffset, channel.byteLength));
  return hash.digest("hex");
};

describe("sound design cookbook scores", () => {
  it("has every recipe's scores", () => {
    for (const stem of ["kick", "kick-no-click", "subbass", "subbass-h2-up", "bell", "bell-short-upper", "keys", "keys-long-burst", "percussion-identical"]) {
      expect(files).toContain(`${stem}.json`);
    }
  });

  it.each(files)("%s validates and renders to identical PCM twice", async (file) => {
    const raw: unknown = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    const check = checkScore(raw);
    expect(check.errors).toEqual([]);
    const first = await render(parseScore(raw));
    const second = await render(parseScore(raw));
    expect(first.audio.every((channel) => channel.every(Number.isFinite))).toBe(true);
    expect(first.timing.notes.length).toBeGreaterThan(0);
    expect(pcmHash(first.audio)).toBe(pcmHash(second.audio));
  });

  it("a recipe's variation changes the audio, and the same seed does not", async () => {
    const load = (name: string) => parseScore(JSON.parse(readFileSync(new URL(name, dir), "utf8")));
    const full = await render(load("kick.json"));
    const again = await render(load("kick.json"));
    const noClick = await render(load("kick-no-click.json"));
    expect(pcmHash(full.audio)).toBe(pcmHash(again.audio));
    expect(pcmHash(full.audio)).not.toBe(pcmHash(noClick.audio));
  });
});
