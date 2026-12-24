// The arithmetic of the evaluation as a regression test: what a model's reply holds, how many
// requests passed, and what changed against the baseline kept in eval/baseline.json. No network
// and no files here, so tests/eval.test.ts covers it.
import { z } from "zod";
import { passes, type Row } from "./score.ts";

/** One request asked of one model once: the first reply and, where that was no valid score, the reply after one repair round. */
export interface Attempt {
  model: string;
  /** "<set>/<request id>". */
  key: string;
  first: Row;
  repaired?: Row;
  /** The model was not reached (network, quota, a missing key): no reply to judge, so it is not counted. */
  error?: string;
}

const CountSchema = z.strictObject({
  runs: z.int().min(1).describe("Times the request was asked."),
  first: z.int().min(0).describe("Times the first reply passed."),
  repaired: z.int().min(0).describe("Times it passed after at most one repair round."),
});
export type Count = z.infer<typeof CountSchema>;
const CountsSchema = z.record(z.string(), CountSchema);
export type Counts = z.infer<typeof CountsSchema>;

export const BaselineSchema = z.strictObject({
  version: z.string().describe("The package version the baseline was run on."),
  date: z.string(),
  guideChars: z.int().describe("Length of the authoring guide the models were given."),
  schemaChars: z.int().describe("Length of the JSON Schema they were given."),
  models: z.record(z.string(), CountsSchema).describe('Per model ("provider:model"), per "<set>/<request id>".'),
});
export type Baseline = z.infer<typeof BaselineSchema>;

/** The score in a model's reply: the outermost JSON object, whatever is written around it. Throws when there is none. */
export function extractJson(reply: string): unknown {
  const from = reply.indexOf("{");
  const to = reply.lastIndexOf("}");
  if (from < 0 || to < from) throw new Error("the reply has no JSON object");
  try {
    return JSON.parse(reply.slice(from, to + 1));
  } catch (error) {
    throw new Error(`the reply's JSON does not parse (${error instanceof Error ? error.message : String(error)})`, { cause: error });
  }
}

/** Counts per model and request; attempts where the model was not reached are left out. */
export function tally(attempts: readonly Attempt[]): Record<string, Counts> {
  const models: Record<string, Counts> = {};
  for (const attempt of attempts) {
    if (attempt.error !== undefined) continue;
    const counts = (models[attempt.model] ??= {});
    const count = (counts[attempt.key] ??= { runs: 0, first: 0, repaired: 0 });
    count.runs += 1;
    if (passes(attempt.first)) count.first += 1;
    if (passes(attempt.repaired ?? attempt.first)) count.repaired += 1;
  }
  return models;
}

/** The baseline's counts with this run's in place of them, request by request. */
export function merge(baseline: Record<string, Counts>, now: Record<string, Counts>): Record<string, Counts> {
  const models = { ...baseline };
  for (const [model, counts] of Object.entries(now)) models[model] = { ...models[model], ...counts };
  return models;
}

const setOf = (key: string): string => key.slice(0, Math.max(0, key.indexOf("/")));

/** The counts summed per set, and under "all". */
export function totals(counts: Counts): Record<string, Count> {
  const sums: Record<string, Count> = { all: { runs: 0, first: 0, repaired: 0 } };
  for (const [key, count] of Object.entries(counts)) {
    for (const name of ["all", setOf(key)]) {
      const sum = (sums[name] ??= { runs: 0, first: 0, repaired: 0 });
      sum.runs += count.runs;
      sum.first += count.first;
      sum.repaired += count.repaired;
    }
  }
  return sums;
}

export interface Change {
  key: string;
  /** "2/3 → 0/3": first-try passes over runs, baseline then now. */
  firstTry: string;
}

export interface Comparison {
  /** First-try passes over runs, on the requests both runs asked. */
  baseline: Count;
  now: Count;
  worse: Change[];
  better: Change[];
  /** Requests only one of the two runs asked: not compared. */
  onlyNow: string[];
  onlyBaseline: string[];
}

/** What changed for one model, on the requests both the baseline and this run asked. */
export function compare(baseline: Counts, now: Counts): Comparison {
  const shared = Object.keys(now).filter((key) => baseline[key] !== undefined);
  const pick = (counts: Counts): Counts => Object.fromEntries(shared.flatMap((key) => (counts[key] === undefined ? [] : [[key, counts[key]]])));
  const changes = shared.flatMap((key) => {
    const [before, after] = [baseline[key], now[key]];
    if (before === undefined || after === undefined) return [];
    // Cross-multiplied, so 2/3 against 1/2 compares exactly.
    const difference = after.first * before.runs - before.first * after.runs;
    return difference === 0 ? [] : [{ key, firstTry: `${before.first}/${before.runs} → ${after.first}/${after.runs}`, difference }];
  });
  const strip = ({ key, firstTry }: Change): Change => ({ key, firstTry });
  const empty: Count = { runs: 0, first: 0, repaired: 0 };
  return {
    baseline: totals(pick(baseline)).all ?? empty,
    now: totals(pick(now)).all ?? empty,
    worse: changes.filter((c) => c.difference < 0).map(strip),
    better: changes.filter((c) => c.difference > 0).map(strip),
    onlyNow: Object.keys(now).filter((key) => baseline[key] === undefined),
    onlyBaseline: Object.keys(baseline).filter((key) => now[key] === undefined),
  };
}

const share = (count: Count | undefined, of: "first" | "repaired"): string => (count === undefined ? "" : `${count[of]}/${count.runs}`);

/** The run as Markdown: a table of passes per model and set, every reply that did not pass, and the changes against the baseline. */
export function report(attempts: readonly Attempt[], sets: readonly string[], baseline?: Baseline): string {
  const models = tally(attempts);
  const lines = [
    "First-try passes, and passes after at most one repair round (in brackets), over the times asked.",
    "",
    `| model | all | ${sets.join(" | ")} |`,
    `|---|---|${sets.map(() => "---|").join("")}`,
  ];
  for (const [model, counts] of Object.entries(models)) {
    const sums = totals(counts);
    const cell = (name: string): string => (sums[name] === undefined ? "–" : `${share(sums[name], "first")} (${share(sums[name], "repaired")})`);
    lines.push(`| ${model} | ${cell("all")} | ${sets.map(cell).join(" | ")} |`);
  }
  const failed = attempts.filter((a) => a.error === undefined && !passes(a.first));
  if (failed.length > 0) {
    lines.push(
      "",
      "## Did not pass on the first try",
      "",
      "| model | request | valid | asked for | clean | after repair | detail |",
      "|---|---|---|---|---|---|---|",
    );
    const mark = (ok: boolean): string => (ok ? "yes" : "NO");
    for (const { model, key, first, repaired } of failed) {
      const after = repaired === undefined ? "–" : afterRepair(repaired);
      lines.push(`| ${model} | ${key} | ${mark(first.valid)} | ${mark(first.cues)} | ${mark(first.clean)} | ${after} | ${first.detail} |`);
    }
  }
  const unreached = attempts.filter((a) => a.error !== undefined);
  if (unreached.length > 0) {
    lines.push("", "## Not reached (not counted)", "", ...unreached.map((a) => `- ${a.model} ${a.key}: ${a.error ?? ""}`));
  }
  lines.push("", "## Against the baseline", "");
  if (baseline === undefined) lines.push("No baseline (eval/baseline.json): `yarn eval --save` writes one.");
  else
    lines.push(
      `Baseline: ${baseline.version}, ${baseline.date}.`,
      "",
      ...Object.entries(models).flatMap(([model, counts]) => comparisonLines(model, baseline.models[model], counts)),
    );
  return `${lines.join("\n")}\n`;
}

const afterRepair = (row: Row): string => (passes(row) ? "pass" : `NO: ${row.detail}`);

function comparisonLines(model: string, before: Counts | undefined, now: Counts): string[] {
  if (before === undefined) return [`- ${model}: not in the baseline.`];
  const c = compare(before, now);
  const list = (label: string, changes: readonly Change[]): string[] => changes.map((change) => `  - ${label}: ${change.key} (${change.firstTry})`);
  const uncompared = c.onlyNow.length + c.onlyBaseline.length;
  const apart = uncompared > 0 ? `; ${uncompared} requests in only one of the two runs` : "";
  return [
    `- ${model}: first try ${share(c.baseline, "first")} → ${share(c.now, "first")}; ${c.worse.length} worse, ${c.better.length} better${apart}.`,
    ...list("worse", c.worse),
    ...list("better", c.better),
  ];
}
