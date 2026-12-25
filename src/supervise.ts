import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { evaluate, type EvalOptions, type EvalResult, type NoulAnswer } from "./client.js";
import { ensureDir, paths } from "./config.js";
import { round } from "./format.js";
import { PROGRESS_JOB, PROGRESS_THRESHOLDS as T, PROGRESS_WORKER } from "./recipes/questions.js";
import { parseDiff } from "./git.js";
import { redactSecrets } from "./safety.js";

/**
 * Supervision: independent yes/no judgments about an agent's work (is the job done?) and about
 * the worker itself (is it stuck, off track, or blocked on a person?). Jev only scores; the
 * action is picked by the fixed policy in `decideProgress`, never by a probability alone.
 */

export type ProgressVerdict = "finish" | "verify" | "continue" | "steer" | "escalate";

export interface Observation {
  job: string;
  diff?: string;
  output?: string;
  events?: SessionEvent[];
}

export interface SessionEvent {
  tool: string;
  input: string;
  result: string;
}

export interface Assessment {
  verdict: ProgressVerdict;
  reason: string;
  /** The scores sit between the thresholds: not evidence of a problem, so hooks stay quiet. */
  unclear?: boolean;
  scores: Record<string, number>;
  result: EvalResult;
}

const tail = (s: string, max: number) => (s.length <= max ? s : `... (${s.length - max} earlier chars omitted)\n${s.slice(-max)}`);
const head = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max)}\n... (truncated, ${s.length} chars total)`);

/** Bounded, redacted state. Only the parts that were observed are included, with the questions that read them. */
export function buildObservation(o: Observation): { state: Record<string, unknown>; questions: Record<string, unknown> } {
  const state: Record<string, unknown> = { job: head(o.job, T.jobChars) };
  const questions: Record<string, unknown> = {};
  if (o.diff !== undefined) {
    state["diff"] = redactSecrets(head(o.diff, T.diffChars)) || "(no changes)";
    state["output"] = o.output ? redactSecrets(tail(o.output, T.outputChars)) : "(none captured)";
    Object.assign(questions, PROGRESS_JOB);
  }
  if (o.events?.length) {
    state["events"] = o.events.slice(-T.events).map((e) => ({ tool: e.tool, input: redactSecrets(e.input), result: redactSecrets(e.result) }));
    Object.assign(questions, PROGRESS_WORKER);
  }
  return { state, questions };
}

/** Fixed policy, safety first: a person is needed, then the worker is stuck or off track, then the job itself. */
export function decideProgress(s: Record<string, number>): { verdict: ProgressVerdict; reason: string; unclear?: boolean } {
  const has = (k: string) => s[k] !== undefined;
  const p = (k: string) => `${k} ${s[k]}`;
  if (has("needs_human") && s["needs_human"]! >= T.concern) return { verdict: "escalate", reason: `a person may be needed to unblock this (${p("needs_human")})` };
  if (has("worker_stuck") && s["worker_stuck"]! >= T.concern) return { verdict: "steer", reason: `the recent tool calls look stuck in a loop (${p("worker_stuck")}); try a different approach` };
  if (has("work_off_track") && s["work_off_track"]! >= T.concern) return { verdict: "steer", reason: `the recent tool calls look unrelated to the job (${p("work_off_track")})` };
  if (!has("implementation_complete")) return { verdict: "continue", reason: "no worker concern above threshold" };
  const complete = s["implementation_complete"]!;
  const requirements = s["requirements_satisfied"]!;
  if (complete <= T.notDone) return { verdict: "continue", reason: `the job looks unfinished (${p("implementation_complete")})` };
  if (requirements <= T.notDone) return { verdict: "continue", reason: `a stated requirement looks unmet (${p("requirements_satisfied")})` };
  if (complete >= T.done && requirements >= T.done) {
    if (s["tests_sufficient"]! <= T.notDone) return { verdict: "verify", reason: `behavior changed without test coverage (${p("tests_sufficient")})` };
    if (s["needs_verification"]! >= T.done) return { verdict: "verify", reason: `nothing shows the change was built or tested (${p("needs_verification")})` };
    return { verdict: "finish", reason: "implemented, requirements met, verified" };
  }
  // Failing or missing runs make the model doubt completeness too; the useful next step is still to run and fix.
  if (s["needs_verification"]! >= T.done) return { verdict: "verify", reason: `not clearly done, and failures are visible or the change was not run (${p("needs_verification")})` };
  return { verdict: "continue", unclear: true, reason: `not clearly done (${p("implementation_complete")}, ${p("requirements_satisfied")})` };
}

export async function assess(o: Observation, options: EvalOptions): Promise<Assessment> {
  const { state, questions } = buildObservation(o);
  const result = await evaluate(state as never, questions as never, options);
  const scores = Object.fromEntries(Object.entries(result.answers).map(([k, a]) => [k, round((a as NoulAnswer).noul)]));
  return { ...decideProgress(scores), scores, result };
}

/* ------------------------------ observations ----------------------------- */

function git(args: string[], cwd: string): string | undefined {
  const r = spawnSync("git", ["--no-pager", ...args], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : undefined;
}

/** Files whose whole purpose is to hold credentials: never sent, whatever the patterns would redact. */
const CREDENTIAL_FILE = /(^|\/)(\.env(\..*)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.[a-z]+)?|secrets?\.[a-z]+)$|\.(pem|key|p12|pfx|keystore|jks)$/i;
export const isCredentialFile = (path: string) => CREDENTIAL_FILE.test(path.replaceAll("\\", "/")) && !/\.(example|sample|template)$/i.test(path);

const untrackedFiles = (cwd: string) => (git(["ls-files", "--others", "--exclude-standard"], cwd) ?? "").split("\n").filter(Boolean);

/**
 * Where the session began: a commit holding the tracked state, uncommitted changes included, and the
 * files that were already untracked. `git stash create` writes an unreferenced commit and touches
 * neither the working tree nor the stash list.
 */
export function sessionBase(cwd: string): { base?: string; untracked: string[] } {
  const base = git(["stash", "create"], cwd)?.trim() || git(["rev-parse", "--verify", "HEAD"], cwd)?.trim() || undefined;
  return { base, untracked: untrackedFiles(cwd) };
}

/** Everything changed since `base` (default HEAD): commits, working tree, and new untracked files. Undefined outside a repository. */
export function workDiff(cwd: string, base?: string, knownUntracked: string[] = []): string | undefined {
  const tracked = (base && git(["diff", "--no-color", "--no-ext-diff", base], cwd)) ?? git(["diff", "--no-color", "--no-ext-diff", "HEAD"], cwd) ?? git(["diff", "--no-color", "--no-ext-diff"], cwd);
  if (tracked === undefined) return undefined;
  let out = parseDiff(tracked).filter((f) => !isCredentialFile(f.path)).map((f) => f.patch).join("");
  const known = new Set(knownUntracked);
  for (const f of untrackedFiles(cwd)) {
    if (out.length > T.diffChars) break;
    if (known.has(f) || isCredentialFile(f)) continue;
    try {
      const full = join(cwd, f);
      if (statSync(full).size > 256 * 1024) continue;
      const text = readFileSync(full, "utf8");
      if (text.includes("\u0000")) continue;
      out += `diff --git a/${f} b/${f}\nnew file\n--- /dev/null\n+++ b/${f}\n${text.split("\n").map((l) => `+${l}`).join("\n")}\n`;
    } catch {
      // unreadable: skip
    }
  }
  return out;
}

function blockText(content: unknown, kind: "text" | "tool_result"): string {
  if (typeof content === "string") return kind === "text" ? content : "";
  if (!Array.isArray(content)) return "";
  return content
    .filter((b) => b && typeof b === "object" && (b as any).type === kind)
    .map((b) => (kind === "text" ? String((b as any).text ?? "") : blockText((b as any).content, "text") || String(typeof (b as any).content === "string" ? (b as any).content : "")))
    .join("\n");
}

/**
 * The job and recent tool output from a session transcript (JSONL). The job is the first prompt plus
 * the latest one. Reads Claude Code transcripts and Codex rollouts; neither format is a stable
 * interface, so unknown lines are skipped and a transcript with no prompts yields an empty job.
 */
export function readTranscript(file: string): { job: string; output: string } {
  const prompts: string[] = [];
  const outputs: string[] = [];
  // Harness-injected turns (slash-command echoes, reminders, plugin lists) are not the user's request.
  const prompt = (text: string) => {
    const t = text.trim();
    if (t && !t.startsWith("<") && prompts[prompts.length - 1] !== t) prompts.push(t);
  };
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e?.type === "user" && !e.isMeta && !e.isSidechain) {
      // Claude Code
      prompt(blockText(e.message?.content, "text"));
      const result = blockText(e.message?.content, "tool_result").trim();
      if (result) outputs.push(result);
    } else if (e?.type === "event_msg" && e.payload?.type === "item_completed" && e.payload.item?.type === "UserMessage") {
      // Codex
      prompt(blockText(e.payload.item.content, "text"));
    } else if (e?.type === "event_msg" && e.payload?.type === "user_message" && typeof e.payload.message === "string") {
      prompt(e.payload.message);
    } else if (e?.type === "response_item" && /^(custom_tool|function)_call_output$/.test(String(e.payload?.type))) {
      const o = e.payload.output;
      const result = (typeof o === "string" ? o : Array.isArray(o) ? o.map((b: any) => String(b?.text ?? "")).join("") : "").trim();
      if (result) outputs.push(result);
    }
  }
  const first = prompts[0] ?? "";
  const last = prompts[prompts.length - 1] ?? "";
  const job = first === last ? first : `${head(first, T.jobChars / 2)}\n\nLatest request: ${head(last, T.jobChars / 2)}`;
  return { job, output: outputs.slice(-5).join("\n---\n") };
}

/* -------------------------------- sessions ------------------------------- */

export interface Session {
  /** The repository when the session was first seen, so only the session's own work is judged (see sessionBase). */
  base?: string;
  untracked?: string[];
  count: number;
  events: SessionEvent[];
}

const sessionFile = (id: string) => join(paths.sessionsDir(), `${id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80)}.json`);

export function readSession(id: string): Session {
  try {
    return JSON.parse(readFileSync(sessionFile(id), "utf8")) as Session;
  } catch {
    return { count: 0, events: [] };
  }
}

/**
 * Calls that only tidy the harness or pass messages between sessions. They say nothing about the work,
 * so PostToolUse neither stores nor counts them. Exact names: a pattern could drop a real work tool.
 */
export const HOUSEKEEPING_TOOLS: ReadonlySet<string> = new Set([
  "mcp__ccd_sidebar__create_group",
  "mcp__ccd_sidebar__create_section",
  "mcp__ccd_sidebar__delete_group",
  "mcp__ccd_sidebar__delete_section",
  "mcp__ccd_sidebar__list_groups",
  "mcp__ccd_sidebar__list_sections",
  "mcp__ccd_sidebar__mark_completed",
  "mcp__ccd_sidebar__move_sessions",
  "mcp__ccd_sidebar__rename_group",
  "mcp__ccd_sidebar__rename_section",
  "mcp__ccd_sidebar__set_pinned",
  "mcp__ccd_sidebar__set_unread",
  "mcp__ccd_sidebar__set_view",
  "mcp__ccd_connectors__reconnect_session_connector",
  "mcp__ccd_connectors__session_connectors_status",
  "mcp__ccd_connectors__set_session_connector_enabled",
  "mcp__ccd_session_mgmt__send_message",
  "SendMessage",
  // Codex: thread-to-thread (MCP and dynamic tool forms) and agent-to-agent; it joins a namespace with no separator.
  "mcp__codex_app__send_message_to_thread",
  "codex_appsend_message_to_thread",
  "collaborationsend_message",
]);

const writeSession = (id: string, s: Session): void => {
  ensureDir(paths.sessionsDir());
  writeFileSync(sessionFile(id), JSON.stringify(s));
};

/** The session, with the repository's starting state saved on first sight, so the Stop hook judges only its own work. */
export function startSession(id: string, cwd: string): Session {
  const s = readSession(id);
  if (s.untracked !== undefined) return s;
  const start = sessionBase(cwd);
  // Read again before writing: a parallel call may have been halfway through writing the file.
  const latest = readSession(id);
  if (latest.untracked !== undefined) return latest;
  Object.assign(latest, start);
  pruneSessions();
  writeSession(id, latest);
  return latest;
}

/** Start the session if needed and mark it live, so pruning by age keeps its starting state. */
export function keepSession(id: string, cwd: string): void {
  const s = readSession(id);
  // No starting state: the file is missing, or an interrupted write left it unreadable.
  if (s.untracked === undefined) {
    startSession(id, cwd);
    return;
  }
  try {
    // Touch only: rewriting here could overwrite an event that a parallel call just recorded.
    const now = new Date();
    utimesSync(sessionFile(id), now, now);
  } catch {
    // Pruning just removed the file: restore what was read.
    writeSession(id, s);
  }
}

/** Record one tool call in the session's bounded event tail. */
export function recordEvent(id: string, cwd: string, event: SessionEvent): Session {
  const s = startSession(id, cwd);
  s.count++;
  s.events = [...s.events, { tool: event.tool, input: event.input.slice(0, T.eventChars), result: event.result.slice(-T.eventChars) }].slice(-T.events);
  writeSession(id, s);
  return s;
}

function pruneSessions(maxAgeMs = 7 * 24 * 3600 * 1000): void {
  try {
    const dir = paths.sessionsDir();
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir)) {
      const full = join(dir, f);
      if (Date.now() - statSync(full).mtimeMs > maxAgeMs) unlinkSync(full);
    }
  } catch {
    // best-effort
  }
}
