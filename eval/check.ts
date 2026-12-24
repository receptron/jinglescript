// Scores scores already on disk: for each request of a set, reads out/eval/<run>/<id>.json and
// checks it as eval/score.ts says. `yarn eval` (eval/run.ts) asks the models and scores in one go;
// this is for scores written some other way (a subagent, by hand).
// Usage: node eval/check.ts <run> [requests file, default requests.json]
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { failedRow, loadRequests, passes, scoreInput, type Request, type Row } from "./score.ts";

const run = process.argv[2] ?? "default";
const dir = join("out", "eval", run);
const requests = await loadRequests(process.argv[3] ?? "requests.json");

async function score(request: Request): Promise<Row> {
  let input: unknown;
  try {
    input = JSON.parse(await readFile(join(dir, `${request.id}.json`), "utf8"));
  } catch (error) {
    return failedRow(request.id, `no readable score (${error instanceof Error ? error.message : String(error)})`);
  }
  return scoreInput(request, input);
}

const rows = await Promise.all(requests.map(score));
const mark = (ok: boolean): string => (ok ? "yes" : "NO");
const table = [
  `| request | valid | cues | clean | detail |`,
  `|---|---|---|---|---|`,
  ...rows.map((r) => `| ${r.id} | ${mark(r.valid)} | ${mark(r.cues)} | ${mark(r.clean)} | ${r.detail} |`),
].join("\n");
const passed = rows.filter(passes).length;
const summary = `${run}: ${passed}/${rows.length} pass (valid ${rows.filter((r) => r.valid).length}, cues ${rows.filter((r) => r.cues).length}, clean ${rows.filter((r) => r.clean).length})`;
await writeFile(join(dir, "results.md"), `${summary}\n\n${table}\n`);
console.log(`${summary}\n\n${table}`);
