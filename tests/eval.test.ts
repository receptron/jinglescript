import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseModel } from "../eval/models.ts";
import { BaselineSchema, compare, extractJson, merge, report, tally, totals, type Attempt } from "../eval/regression.ts";
import { failedRow, RequestsSchema, scoreInput, SetNameSchema, SETS, type Row } from "../eval/score.ts";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const example: unknown = JSON.parse(read("../examples/hatena-marumo-a.json"));

const pass = (id: string): Row => ({ id, valid: true, cues: true, clean: true, detail: "" });
const attempt = (model: string, key: string, first: Row, more: Partial<Attempt> = {}): Attempt => ({ model, key, first, ...more });

describe("the evaluation's requests", () => {
  const sets = SetNameSchema.options.map((set) => ({ set, requests: RequestsSchema.parse(JSON.parse(read(`../eval/${SETS[set]}`))) }));

  it("have ids that are unique within a set", () => {
    for (const { requests } of sets) expect(new Set(requests.map((r) => r.id)).size).toBe(requests.length);
  });

  it("are the ones the baseline counts", () => {
    const baseline = BaselineSchema.parse(JSON.parse(read("../eval/baseline.json")));
    const keys = new Set(sets.flatMap(({ set, requests }) => requests.map((r) => `${set}/${r.id}`)));
    for (const [model, counts] of Object.entries(baseline.models)) {
      expect(() => parseModel(model)).not.toThrow();
      for (const [key, count] of Object.entries(counts)) {
        expect(keys, key).toContain(key);
        expect(count.first).toBeLessThanOrEqual(count.repaired);
        expect(count.repaired).toBeLessThanOrEqual(count.runs);
      }
    }
  });
});

describe("scoreInput", () => {
  it("passes a score that has the asked cue and renders cleanly", async () => {
    const row = await scoreInput({ id: "hatena", request: "", cues: [1.5] }, example);
    expect(row).toMatchObject({ valid: true, cues: true, clean: true });
  });

  it("says which cue is missing", async () => {
    const row = await scoreInput({ id: "hatena", request: "", cues: [1.5, 9] }, example);
    expect(row).toMatchObject({ valid: true, cues: false });
    expect(row.detail).toContain("missing cues at 9 s");
  });

  it("gives the check's errors for a score that is not valid", async () => {
    const row = await scoreInput({ id: "broken", request: "", cues: [] }, { format: "jinglescript/1" });
    expect(row.valid).toBe(false);
    expect(row.detail).not.toBe("");
  });
});

describe("extractJson", () => {
  it("reads the object out of a fenced or explained reply", () => {
    expect(extractJson('Here it is:\n```json\n{"a": {"b": 1}}\n```\nEnjoy.')).toEqual({ a: { b: 1 } });
  });

  it("throws for a reply with no object, or one that does not parse", () => {
    expect(() => extractJson("I cannot do that.")).toThrow("no JSON object");
    expect(() => extractJson('{"a": 1,}')).toThrow("does not parse");
  });
});

describe("parseModel", () => {
  it("splits at the first colon, so a model id may hold one", () => {
    expect(parseModel("codex:a:b")).toEqual({ name: "codex:a:b", provider: "codex", id: "a:b" });
  });

  it("names the providers when one is unknown or missing", () => {
    expect(() => parseModel("haiku")).toThrow("provider:model");
    expect(() => parseModel("mistral:large")).toThrow("claude, codex, antigravity");
  });
});

describe("the tally and the baseline", () => {
  const invalid = failedRow("b", "tempo: required");
  const attempts = [
    attempt("claude:haiku", "basic/a", pass("a")),
    attempt("claude:haiku", "basic/a", pass("a")),
    attempt("claude:haiku", "basic/b", invalid, { repaired: pass("b") }),
    attempt("claude:haiku", "effects/c", invalid, { repaired: invalid }),
    attempt("claude:haiku", "effects/d", failedRow("d", "not reached"), { error: "quota" }),
  ];
  const counts = tally(attempts)["claude:haiku"] ?? {};

  it("counts first-try and repaired passes, and leaves out a model that was not reached", () => {
    expect(counts).toEqual({
      "basic/a": { runs: 2, first: 2, repaired: 2 },
      "basic/b": { runs: 1, first: 0, repaired: 1 },
      "effects/c": { runs: 1, first: 0, repaired: 0 },
    });
    expect(totals(counts)).toEqual({
      all: { runs: 4, first: 2, repaired: 3 },
      basic: { runs: 3, first: 2, repaired: 3 },
      effects: { runs: 1, first: 0, repaired: 0 },
    });
  });

  it("compares only the requests both runs asked, by rate", () => {
    const before = {
      "basic/a": { runs: 3, first: 2, repaired: 3 },
      "basic/b": { runs: 2, first: 1, repaired: 2 },
      "effects/c": { runs: 1, first: 0, repaired: 0 },
      "lyrics/gone": { runs: 1, first: 1, repaired: 1 },
    };
    const now = { ...counts, "notation/new": { runs: 1, first: 1, repaired: 1 } };
    expect(compare(before, now)).toEqual({
      baseline: { runs: 6, first: 3, repaired: 5 },
      now: { runs: 4, first: 2, repaired: 3 },
      worse: [{ key: "basic/b", firstTry: "1/2 → 0/1" }],
      better: [{ key: "basic/a", firstTry: "2/3 → 2/2" }],
      onlyNow: ["notation/new"],
      onlyBaseline: ["lyrics/gone"],
    });
  });

  it("merges a run into the baseline request by request", () => {
    const one = { runs: 1, first: 1, repaired: 1 };
    const none = { runs: 1, first: 0, repaired: 0 };
    expect(merge({ a: { "basic/x": one, "basic/y": one }, b: { "basic/x": one } }, { a: { "basic/y": none }, c: { "basic/x": none } })).toEqual({
      a: { "basic/x": one, "basic/y": none },
      b: { "basic/x": one },
      c: { "basic/x": none },
    });
  });

  it("reports the table, the failures, what was not reached and the changes", () => {
    const baseline = {
      version: "1.0.0",
      date: "2026-01-01",
      guideChars: 1,
      schemaChars: 1,
      models: { "claude:haiku": { "basic/b": { runs: 1, first: 1, repaired: 1 } } },
    };
    const text = report(attempts, ["basic", "effects", "lyrics"], baseline);
    expect(text).toContain("| claude:haiku | 2/4 (3/4) | 2/3 (3/3) | 0/1 (0/1) | – |");
    expect(text).toContain("| claude:haiku | basic/b | NO | NO | NO | pass | tempo: required |");
    expect(text).toContain("| claude:haiku | effects/c | NO | NO | NO | NO: tempo: required | tempo: required |");
    expect(text).toContain("- claude:haiku effects/d: quota");
    expect(text).toContain("- claude:haiku: first try 1/1 → 0/1; 1 worse, 0 better; 2 requests in only one of the two runs.");
    expect(text).toContain("  - worse: basic/b (1/1 → 0/1)");
    expect(report(attempts, ["basic"])).toContain("No baseline");
  });
});
