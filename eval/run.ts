// The LLM evaluation as a regression test: asks each model for a score for every request of the
// sets in eval/, giving it only what an outside LLM gets (getAuthoringGuide() and getSchema()),
// scores the replies (eval/score.ts), and reports what changed against eval/baseline.json.
// A reply that is no valid score gets one repair round with what `check` says, as PLAN.md has it.
//
//   yarn eval                                   the default models, every set, once each
//   yarn eval --models claude:haiku,codex:gpt-6.3-astra --sets basic,effects --repeat 3
//   yarn eval --only clock-chime,laser          requests whose id contains one of these
//   yarn eval --save                            also writes this run as the new baseline
//
// Scores, replies and the report go to out/eval/<name>/ (git-ignored). Needs network and uses the
// subscriptions' quota, so it is not part of `yarn test`.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { getAuthoringGuide, getSchema } from "../src/index.ts";
import { PACKAGE_VERSION as VERSION } from "../src/version.ts";
import { ask, parseModel, type Model, type Prompt } from "./models.ts";
import { BaselineSchema, extractJson, merge, report, tally, type Attempt, type Baseline } from "./regression.ts";
import { failedRow, loadRequests, scoreInput, SetNameSchema, SETS, type Request, type Row, type SetName } from "./score.ts";

// The newest model of each subscription (2026-12-23). The baseline also keeps claude:haiku, the small model that shows a weak guide first.
const DEFAULT_MODELS = "claude:fable,codex:gpt-6.3-astra,antigravity:gemini-4-neon-high";
const BASELINE_URL = new URL("baseline.json", import.meta.url);

const { values } = parseArgs({
  options: {
    models: { type: "string", default: DEFAULT_MODELS },
    sets: { type: "string", default: SetNameSchema.options.join(",") },
    repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "4" },
    only: { type: "string" },
    name: { type: "string" },
    save: { type: "boolean", default: false },
  },
});

const list = (text: string): string[] =>
  text
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
const count = (text: string, what: string): number => {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${what} ${text}: a whole number from 1.`);
  return n;
};

const models = list(values.models).map(parseModel);
const sets = list(values.sets).map((name) => SetNameSchema.parse(name));
const repeat = count(values.repeat, "repeat");
const only = values.only === undefined ? undefined : list(values.only);
const date = new Date().toISOString();
const dir = join("out", "eval", values.name ?? date.slice(0, 16).replace(/[:T]/g, "-"));

const guide = getAuthoringGuide();
const schema = JSON.stringify(getSchema());
const system = [
  "You write JingleScript scores: JSON that a renderer turns into a short jingle with a timing map.",
  "Below are the authoring guide and the JSON Schema of a score. Answer each request with one complete score, as a single JSON object and nothing else: no explanation, no code fence.",
  "",
  "# Authoring guide",
  "",
  guide,
  "",
  "# JSON Schema",
  "",
  schema,
].join("\n");

interface Job {
  model: Model;
  set: SetName;
  request: Request;
  /** 1 for the first time the request is asked. */
  round: number;
}

const slug = (text: string): string => text.replace(/[^a-zA-Z0-9.]+/g, "-");
const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Scores one reply and keeps it: the reply as written, and the score where it holds one. */
async function judge(job: Job, reply: string, suffix: string): Promise<Row> {
  const folder = join(dir, slug(job.model.name), job.set);
  const round = repeat > 1 ? `.${job.round}` : "";
  const file = `${job.request.id}${round}${suffix}`;
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, `${file}.reply.txt`), reply);
  let input: unknown;
  try {
    input = extractJson(reply);
  } catch (error) {
    return failedRow(job.request.id, describe(error));
  }
  await writeFile(join(folder, `${file}.json`), `${JSON.stringify(input, null, 2)}\n`);
  try {
    return await scoreInput(job.request, input);
  } catch (error) {
    // Valid by `check` and still not renderable: the library's fault or the score's, and a failure either way.
    return { id: job.request.id, valid: true, cues: false, clean: false, detail: `did not render (${describe(error)})` };
  }
}

/** Asks, and once more when the model was not reached: the agent CLIs fail now and then for no reason of ours. */
async function askTwice(model: Model, prompt: Prompt): Promise<string> {
  try {
    return await ask(model, prompt);
  } catch {
    return ask(model, prompt);
  }
}

async function attempt(job: Job): Promise<Attempt> {
  const base = { model: job.model.name, key: `${job.set}/${job.request.id}` };
  try {
    const reply = await askTwice(job.model, { system, user: job.request.request });
    const first = await judge(job, reply, "");
    if (first.valid) return { ...base, first };
    const user = [
      job.request.request,
      "",
      "Your answer was:",
      "",
      reply,
      "",
      `It is not a valid score. \`jinglescript check\` says: ${first.detail}`,
      "",
      "Answer again with the corrected score, complete, as a single JSON object and nothing else.",
    ].join("\n");
    return { ...base, first, repaired: await judge(job, await askTwice(job.model, { system, user }), ".repaired") };
  } catch (error) {
    return { ...base, first: failedRow(job.request.id, "not reached"), error: describe(error) };
  }
}

/** Runs the jobs a few at a time, in order. */
async function pool<T, R>(items: readonly T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      const item = items[index];
      if (item !== undefined) results[index] = await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
  return results;
}

async function readBaseline(): Promise<Baseline | undefined> {
  let text: string;
  try {
    text = await readFile(BASELINE_URL, "utf8");
  } catch {
    return undefined;
  }
  return BaselineSchema.parse(JSON.parse(text));
}

const jobs: Job[] = [];
for (const set of sets) {
  const requests = (await loadRequests(SETS[set])).filter((r) => only === undefined || only.some((part) => r.id.includes(part)));
  for (const model of models) for (const request of requests) for (let round = 1; round <= repeat; round++) jobs.push({ model, set, request, round });
}
if (jobs.length === 0) throw new Error("No request matches.");

console.error(`${jobs.length} requests to ${models.map((m) => m.name).join(", ")} (guide ${guide.length} chars, schema ${schema.length} chars) → ${dir}`);
let done = 0;
const attempts = await pool(jobs, count(values.concurrency, "concurrency"), async (job) => {
  const result = await attempt(job);
  done += 1;
  console.error(`${done}/${jobs.length} ${result.model} ${result.key}: ${result.error ?? result.first.detail}`.slice(0, 200));
  return result;
});

const baseline = await readBaseline();
const text = `# LLM evaluation, JingleScript ${VERSION}, ${date}\n\n${report(attempts, sets, baseline)}`;
await mkdir(dir, { recursive: true });
await writeFile(join(dir, "results.md"), text);
await writeFile(join(dir, "results.json"), `${JSON.stringify(attempts, null, 2)}\n`);
console.log(text);

if (values.save) {
  // Only what this run asked is replaced: other models, and a model's other requests, stay as they were.
  const kept: Baseline = {
    version: VERSION,
    date,
    guideChars: guide.length,
    schemaChars: schema.length,
    models: merge(baseline?.models ?? {}, tally(attempts)),
  };
  await writeFile(BASELINE_URL, `${JSON.stringify(kept, null, 2)}\n`);
  console.error("Wrote eval/baseline.json.");
}
