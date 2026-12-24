// Asking a model for a score: one system prompt, one message, one reply as text. A model is named
// "provider:model", and each provider is a command-line agent the user is signed in to, so a run
// is on their subscriptions and needs no API key: claude (Claude Code), codex (Codex) and
// antigravity (`agy`). Each runs in an empty folder and is kept from acting: Claude Code with no
// tools, settings or system prompt but ours; Codex read-only; Antigravity in plan mode. Codex and
// Antigravity keep their own system prompt, and get ours at the head of the message.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

export const PROVIDERS = ["claude", "codex", "antigravity"] as const;
export type Provider = (typeof PROVIDERS)[number];

export interface Model {
  /** As given: "provider:model". */
  name: string;
  provider: Provider;
  id: string;
}

export interface Prompt {
  system: string;
  user: string;
}

// A score takes a minute or two; an agent CLI that hangs is given up on (and asked once more).
const REPLY_TIMEOUT_MS = 300_000;

const isProvider = (name: string): name is Provider => PROVIDERS.some((p) => p === name);

/** "claude:haiku" → the provider and the model's id there. */
export function parseModel(name: string): Model {
  const colon = name.indexOf(":");
  const provider = name.slice(0, Math.max(0, colon));
  const id = name.slice(colon + 1);
  if (!isProvider(provider) || id === "")
    throw new Error(`model "${name}": write it as provider:model, with a provider of ${PROVIDERS.join(", ")} (e.g. claude:haiku).`);
  return { name, provider, id };
}

const ClaudeReplySchema = z.object({ result: z.string(), is_error: z.boolean().optional() });

/** Runs a command with text on its stdin and returns its stdout. */
function run(command: string, args: readonly string[], input: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"], timeout: REPLY_TIMEOUT_MS });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      const text = Buffer.concat(out).toString("utf8");
      if (code === 0) resolve(text);
      else reject(new Error(`${command} exited with ${code ?? "a signal"}: ${(Buffer.concat(err).toString("utf8") || text).slice(0, 500)}`));
    });
    child.stdin.end(input);
  });
}

let folder: Promise<string> | undefined;

/** One empty folder for the run: no project for an agent to read. */
const emptyFolder = (): Promise<string> => (folder ??= mkdtemp(join(tmpdir(), "jinglescript-eval-")));

/** The Claude Code CLI as a plain model: no tools, no MCP servers, no settings or CLAUDE.md (an empty folder), nothing saved. */
async function askClaude(id: string, { system, user }: Prompt): Promise<string> {
  const folder = await emptyFolder();
  const systemFile = join(folder, "system.txt");
  await writeFile(systemFile, system);
  const args = [
    "-p",
    "--model",
    id,
    "--system-prompt-file",
    systemFile,
    "--tools",
    "",
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--no-session-persistence",
  ];
  const reply = ClaudeReplySchema.parse(JSON.parse(await run("claude", [...args, "--output-format", "json"], user, folder)));
  if (reply.is_error === true) throw new Error(`claude: ${reply.result.slice(0, 500)}`);
  return reply.result;
}

/** An agent CLI has no system prompt of ours to set, so it gets both parts as its one message. */
const asOneMessage = ({ system, user }: Prompt): string => `${system}\n\n# Request\n\n${user}`;

/** The Codex CLI: read-only, in an empty folder, without the user's config or rules, nothing saved. Its own system prompt stays. */
async function askCodex(id: string, prompt: Prompt): Promise<string> {
  const folder = await emptyFolder();
  const last = join(folder, `${randomUUID()}.txt`);
  const args = ["exec", "-m", id, "-s", "read-only", "--skip-git-repo-check", "--ephemeral", "--ignore-rules", "--ignore-user-config", "-o", last, "-"];
  await run("codex", args, asOneMessage(prompt), folder);
  return readFile(last, "utf8");
}

const AntigravityReplySchema = z.object({ status: z.string(), response: z.string() });

/** The Antigravity CLI (`agy`): plan mode (it may not edit), in an empty folder. Its own system prompt stays. */
async function askAntigravity(id: string, prompt: Prompt): Promise<string> {
  const folder = await emptyFolder();
  // agy takes the prompt attached to the flag, not from stdin.
  const args = [`-p=${asOneMessage(prompt)}`, "--model", id, "--mode", "plan", "--output-format", "json"];
  const reply = AntigravityReplySchema.parse(JSON.parse(await run("agy", args, "", folder)));
  if (reply.status !== "SUCCESS") throw new Error(`agy: ${reply.status}: ${reply.response.slice(0, 500)}`);
  return reply.response;
}

const ASK: Record<Provider, (id: string, prompt: Prompt) => Promise<string>> = { claude: askClaude, codex: askCodex, antigravity: askAntigravity };

/** The model's reply to one message, as text. Throws when the model is not reached. */
export const ask = (model: Model, prompt: Prompt): Promise<string> => ASK[model.provider](model.id, prompt);
