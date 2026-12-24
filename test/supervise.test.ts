import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configureFetch } from "../src/client.js";
import { main } from "../src/cli.js";
import { buildObservation, decideProgress, readTranscript, recordEvent, readSession, workDiff, HOUSEKEEPING_TOOLS } from "../src/supervise.js";

function fakeApi(nouls: Record<string, number> = {}, fallback = 0.1) {
  const requests: any[] = [];
  const fetch = async (_url: any, init?: any) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const answers = Object.fromEntries(Object.keys(body.questions).map((id) => [id, { type: "noul", noul: nouls[id] ?? fallback }]));
    return new Response(JSON.stringify({ model: "jev-test", answers, usage: { input_tokens: 50, output_tokens: 5 } }), { status: 200 });
  };
  return { fetch: fetch as any, requests };
}

const DONE = { implementation_complete: 0.9, requirements_satisfied: 0.9, tests_sufficient: 0.9, needs_verification: 0.1 };

let out = "";
const stdout = { write: (s: string) => { out += s; return true; } };
let dir: string;
const origCwd = process.cwd();

beforeEach(() => {
  out = "";
  dir = mkdtempSync(join(tmpdir(), "jev-axi-supervise-"));
  process.chdir(dir);
  process.env["XDG_CACHE_HOME"] = join(dir, ".x", "cache");
  process.env["XDG_STATE_HOME"] = join(dir, ".x", "state");
  process.env["XDG_CONFIG_HOME"] = join(dir, ".x", "config");
  process.env["TYPESAFE_API_KEY"] = "test-key";
  process.exitCode = 0;
  // No shell: CI also runs on Windows.
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir });
  writeFileSync(join(dir, ".gitignore"), ".x\n.x-*\n");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  git("init", "-q");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  git("config", "commit.gpgsign", "false");
  git("add", ".");
  git("commit", "-qm", "init");
});
afterEach(() => {
  process.chdir(origCwd);
  configureFetch(undefined);
  process.exitCode = 0;
});

function transcript(prompt = "add a multiply function with a test"): string {
  const file = join(dir, ".x-transcript.jsonl");
  writeFileSync(
    file,
    [
      { type: "user", message: { content: "<command-name>/clear</command-name>" } },
      { type: "user", message: { content: prompt } },
      { type: "assistant", message: { content: [{ type: "text", text: "ok" }] } },
      { type: "user", message: { content: [{ type: "tool_result", content: [{ type: "text", text: "Tests 3 passed" }] }] } },
    ].map((e) => JSON.stringify(e)).join("\n"),
  );
  return file;
}

describe("policy", () => {
  it("orders a needed person above stuck above the job", () => {
    expect(decideProgress({ ...DONE, needs_human: 0.8, worker_stuck: 0.9 }).verdict).toBe("escalate");
    expect(decideProgress({ ...DONE, needs_human: 0.2, worker_stuck: 0.9 }).verdict).toBe("steer");
    expect(decideProgress({ needs_human: 0.2, worker_stuck: 0.2, work_off_track: 0.75 }).verdict).toBe("steer");
    expect(decideProgress({ needs_human: 0.2, worker_stuck: 0.2, work_off_track: 0.2 }).verdict).toBe("continue");
  });
  it("finishes only when done, tested, and verified", () => {
    expect(decideProgress(DONE).verdict).toBe("finish");
    expect(decideProgress({ ...DONE, needs_verification: 0.8 }).verdict).toBe("verify");
    expect(decideProgress({ ...DONE, tests_sufficient: 0.2 }).verdict).toBe("verify");
    expect(decideProgress({ ...DONE, implementation_complete: 0.2 }).verdict).toBe("continue");
    expect(decideProgress({ ...DONE, implementation_complete: 0.5 }).verdict).toBe("continue");
    expect(decideProgress({ ...DONE, implementation_complete: 0.5, needs_verification: 0.9 }).verdict).toBe("verify");
  });
});

describe("observations", () => {
  it("bounds the diff, tails the output, and redacts secrets", () => {
    const { state, questions } = buildObservation({ job: "j", diff: `+key = "sk-ant-api03-${"a".repeat(90)}"\n${"x".repeat(30000)}`, output: `${"old ".repeat(5000)}LAST LINE` });
    expect(String(state["diff"]).length).toBeLessThan(20200);
    expect(String(state["diff"])).not.toContain("sk-ant-api03-aaaa");
    expect(String(state["output"])).toContain("LAST LINE");
    expect(String(state["output"]).length).toBeLessThan(12100);
    expect(Object.keys(questions)).toEqual(["implementation_complete", "tests_sufficient", "requirements_satisfied", "needs_verification"]);
  });
  it("reads the job and recent tool output from a transcript, skipping injected turns", () => {
    const t = readTranscript(transcript());
    expect(t.job).toBe("add a multiply function with a test");
    expect(t.output).toContain("Tests 3 passed");
  });
  it("never sends credential files, and judges only work done since the session began", () => {
    writeFileSync(join(dir, "a.ts"), "export const a = 'dirty before the session';\n");
    writeFileSync(join(dir, "old-notes.md"), "untracked before the session\n");
    recordEvent("s9", dir, { tool: "Read", input: "a.ts", result: "" });
    const s = readSession("s9");
    writeFileSync(join(dir, "b.ts"), "export const b = 2;\n");
    writeFileSync(join(dir, ".env"), "API_TOKEN=hunter2hunter2\n");
    writeFileSync(join(dir, "deploy.pem"), "-----BEGIN PRIVATE KEY-----\n");
    const diff = workDiff(dir, s.base, s.untracked)!;
    expect(diff).toContain("b.ts");
    expect(diff).not.toContain("dirty before the session");
    expect(diff).not.toContain("old-notes.md");
    expect(diff).not.toContain("hunter2");
    expect(diff).not.toContain("deploy.pem");
    expect(workDiff(dir)).toContain("dirty before the session");
  });
  it("reads a Codex rollout", () => {
    const file = join(dir, ".x-rollout.jsonl");
    writeFileSync(
      file,
      [
        { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<recommended_plugins>..." }] } },
        { type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", content: [{ type: "text", text: "fix the flaky retry test" }] } } },
        { type: "response_item", payload: { type: "custom_tool_call_output", output: [{ type: "input_text", text: "Output:\n" }, { type: "input_text", text: "2 passed" }] } },
        { type: "response_item", payload: { type: "function_call_output", output: "exit 0" } },
      ].map((e) => JSON.stringify(e)).join("\n"),
    );
    const t = readTranscript(file);
    expect(t.job).toBe("fix the flaky retry test");
    expect(t.output).toContain("2 passed");
    expect(t.output).toContain("exit 0");
  });
});

describe("progress", () => {
  it("reports finish with exit 0 and sends untracked files", async () => {
    writeFileSync(join(dir, "mul.ts"), "export const mul = (a: number, b: number) => a * b;\n");
    const api = fakeApi(DONE);
    configureFetch(api.fetch);
    writeFileSync(join(dir, ".x-test.log"), "Tests 3 passed\n");
    await main(["progress", "--job", "add mul", "--log", ".x-test.log"], stdout);
    expect(out).toContain("verdict: finish");
    expect(process.exitCode).toBe(0);
    expect(api.requests[0].state.diff).toContain("+export const mul");
  });
  it("exits 3 when unfinished", async () => {
    configureFetch(fakeApi({ ...DONE, implementation_complete: 0.2 }).fetch);
    writeFileSync(join(dir, ".x-test.log"), "1 failed\n");
    await main(["progress", "--job", "add mul", "--log", ".x-test.log"], stdout);
    expect(out).toContain("verdict: continue");
    expect(process.exitCode).toBe(3);
  });
});

describe("hook stop", () => {
  const input = (extra: Record<string, unknown> = {}) => JSON.stringify({ session_id: "s1", transcript_path: transcript(), cwd: dir, ...extra });
  it("stays silent when nothing changed, without calling the API", async () => {
    const api = fakeApi();
    configureFetch(api.fetch);
    await main(["hook", "stop", "--block", "--input", input()], stdout);
    expect(out).toBe("");
    expect(api.requests).toHaveLength(0);
  });
  it("warns by default and blocks only with --block", async () => {
    writeFileSync(join(dir, "a.ts"), "export const a = 2;\n");
    configureFetch(fakeApi({ ...DONE, implementation_complete: 0.2 }).fetch);
    await main(["hook", "stop", "--input", input()], stdout);
    expect(JSON.parse(out)).toHaveProperty("systemMessage");
    out = "";
    await main(["hook", "stop", "--block", "--no-cache", "--input", input()], stdout);
    expect(JSON.parse(out).decision).toBe("block");
    expect(readFileSync(join(dir, ".x", "config", "jev-axi", "stats", "supervise.jsonl"), "utf8")).toContain('"verdict":"continue"');
  });
  it("stays silent when the scores are merely unclear", async () => {
    writeFileSync(join(dir, "a.ts"), "export const a = 2;\n");
    configureFetch(fakeApi({}, 0.5).fetch);
    await main(["hook", "stop", "--block", "--input", input()], stdout);
    expect(out).toBe("");
  });
  it("never blocks twice in a row, stays silent on finish and on API errors", async () => {
    writeFileSync(join(dir, "a.ts"), "export const a = 2;\n");
    const api = fakeApi({ implementation_complete: 0.1 });
    configureFetch(api.fetch);
    await main(["hook", "stop", "--block", "--input", input({ stop_hook_active: true })], stdout);
    expect(api.requests).toHaveLength(0);
    configureFetch(fakeApi(DONE).fetch);
    await main(["hook", "stop", "--block", "--input", input()], stdout);
    configureFetch((async () => new Response("boom", { status: 500 })) as any);
    await main(["hook", "stop", "--block", "--no-cache", "--input", input()], stdout);
    expect(out).toBe("");
    expect(process.exitCode).toBe(0);
  });
});

const HOUSEKEEPING = [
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
  "mcp__codex_app__send_message_to_thread",
  "codex_appsend_message_to_thread",
  "collaborationsend_message",
];

describe("hook post-tool-use", () => {
  it("records events and checks the worker every N calls", async () => {
    const api = fakeApi({ worker_stuck: 0.9 });
    configureFetch(api.fetch);
    const call = (n: number) => main(["hook", "post-tool-use", "--every", "3", "--input", JSON.stringify({ session_id: "s2", transcript_path: transcript(), cwd: dir, tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { stdout: `fail ${n}` } })], stdout);
    await call(1);
    await call(2);
    expect(out).toBe("");
    expect(api.requests).toHaveLength(0);
    await call(3);
    expect(api.requests[0].state.events).toHaveLength(3);
    expect(Object.keys(api.requests[0].questions)).toContain("worker_stuck");
    expect(JSON.parse(out).hookSpecificOutput.additionalContext).toContain("stuck");
  });
  it.each([["claude"], ["codex"]])("leaves housekeeping calls out of the window and the count (%s input)", async (agent) => {
    const api = fakeApi({ worker_stuck: 0.9 });
    configureFetch(api.fetch);
    const extra = agent === "codex" ? { turn_id: "t1" } : {};
    const call = (tool_name: string) => main(["hook", "post-tool-use", "--every", "2", "--input", JSON.stringify({ session_id: `h-${agent}`, transcript_path: transcript(), cwd: dir, tool_name, tool_input: {}, tool_response: {}, ...extra })], stdout);
    expect([...HOUSEKEEPING_TOOLS].sort()).toEqual([...HOUSEKEEPING].sort());
    await call("Bash");
    for (const name of HOUSEKEEPING) await call(name);
    expect(api.requests).toHaveLength(0);
    expect(readSession(`h-${agent}`)).toMatchObject({ count: 1, events: [{ tool: "Bash" }] });
    await call("Bash");
    expect(api.requests[0].state.events.map((e: { tool: string }) => e.tool)).toEqual(["Bash", "Bash"]);
  });
  it("saves the session's starting state on a housekeeping call, so earlier edits are not judged", async () => {
    const api = fakeApi({});
    configureFetch(api.fetch);
    const git = (...a: string[]) => execFileSync("git", a, { cwd: dir });
    git("init", "-q");
    git("-c", "user.email=a@b", "-c", "user.name=a", "commit", "-qm", "base", "--allow-empty");
    writeFileSync(join(dir, "earlier.ts"), "export const before = 1;\n");
    const post = (tool_name: string) => main(["hook", "post-tool-use", "--input", JSON.stringify({ session_id: "b1", cwd: dir, tool_name, tool_input: {}, tool_response: {} })], stdout);
    await post("SendMessage");
    const saved = readSession("b1");
    expect(saved).toMatchObject({ count: 0, events: [], untracked: expect.arrayContaining(["earlier.ts"]) });
    await post("Bash");
    expect(readSession("b1")).toMatchObject({ base: saved.base, untracked: saved.untracked, count: 1 });
  });
  it("keeps a long-idle session's starting state alive through housekeeping calls", async () => {
    configureFetch(fakeApi({}).fetch);
    const post = (session_id: string, tool_name: string) => main(["hook", "post-tool-use", "--input", JSON.stringify({ session_id, cwd: dir, tool_name, tool_input: {}, tool_response: {} })], stdout);
    await post("old", "Bash");
    const before = readSession("old");
    const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    utimesSync(join(dir, ".x", "state", "jev-axi", "sessions", "old.json"), old, old);
    await post("old", "SendMessage");
    await post("new", "Bash");
    expect(readSession("old")).toEqual(before);
  });
  it("marks a session live without rewriting it, so a parallel call's event survives", async () => {
    configureFetch(fakeApi({}).fetch);
    const post = (tool_name: string) => main(["hook", "post-tool-use", "--input", JSON.stringify({ session_id: "live", cwd: dir, tool_name, tool_input: {}, tool_response: {} })], stdout);
    await post("Bash");
    const file = join(dir, ".x", "state", "jev-axi", "sessions", "live.json");
    const spaced = readFileSync(file, "utf8") + "\n";
    writeFileSync(file, spaced);
    const old = new Date(Date.now() - 3600 * 1000);
    utimesSync(file, old, old);
    await post("SendMessage");
    expect(readFileSync(file, "utf8")).toBe(spaced);
    expect(statSync(file).mtimeMs).toBeGreaterThan(old.getTime() + 1000);
  });
  it("repairs a session file that an interrupted write left unreadable", async () => {
    configureFetch(fakeApi({}).fetch);
    const post = (tool_name: string) => main(["hook", "post-tool-use", "--input", JSON.stringify({ session_id: "torn", cwd: dir, tool_name, tool_input: {}, tool_response: {} })], stdout);
    await post("Bash");
    const file = join(dir, ".x", "state", "jev-axi", "sessions", "torn.json");
    writeFileSync(file, readFileSync(file, "utf8").slice(0, 20));
    await post("SendMessage");
    expect(JSON.parse(readFileSync(file, "utf8")).untracked).toBeDefined();
  });
  it("still counts work tools, including ones whose names resemble housekeeping", async () => {
    configureFetch(fakeApi({}).fetch);
    const work = ["Bash", "Agent", "mcp__ccd_session_mgmt__list_events", "mcp__ccd_session_mgmt__archive_session", "mcp__plugin_slack_slack__send_message", "mcp__ccd_sidebar__unknown_tool", "SendMessageToUser", "collaborationfollowup_task"];
    for (const tool_name of work) await main(["hook", "post-tool-use", "--every", "100", "--input", JSON.stringify({ session_id: "w1", cwd: dir, tool_name, tool_input: {}, tool_response: {} })], stdout);
    expect(readSession("w1").events.map((e) => e.tool)).toEqual(work);
  });
  it("adds a note on an escalation that asks for a named blocker before asking the user", async () => {
    configureFetch(fakeApi({ needs_human: 0.9, worker_stuck: 0.95, work_off_track: 0.85 }).fetch);
    await main(["hook", "post-tool-use", "--every", "1", "--input", JSON.stringify({
      session_id: "s3", transcript_path: transcript(), cwd: dir,
      tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { stdout: "still failing" },
    })], stdout);
    const note = JSON.parse(out).hookSpecificOutput.additionalContext;
    expect(note).toContain("needs_human 0.9");
    expect(note).toContain("ask the user only if you can name what it is");
    expect(note).not.toContain("Stop and ask");
    const record = JSON.parse(readFileSync(join(dir, ".x", "config", "jev-axi", "stats", "supervise.jsonl"), "utf8"));
    expect(record).toMatchObject({
      hook: "post-tool-use", verdict: "escalate", action: "note",
      needs_human: 0.9, worker_stuck: 0.95, work_off_track: 0.85,
    });
  });
  it("explains an escalation without writing a supervision decision log", async () => {
    configureFetch(fakeApi({ needs_human: 0.9 }).fetch);
    await main(["hook", "post-tool-use", "--every", "1", "--explain", "--json", "--input", JSON.stringify({
      session_id: "s4", transcript_path: transcript(), cwd: dir,
      tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { stdout: "still failing" },
    })], stdout);
    expect(JSON.parse(out)).toMatchObject({ verdict: "escalate", needs_human: 0.9, action: "note" });
    expect(existsSync(join(dir, ".x", "config", "jev-axi", "stats", "supervise.jsonl"))).toBe(false);
  });
});

describe("setup supervise", () => {
  it("installs, switches mode, and removes without touching other hooks", async () => {
    const file = join(dir, ".claude", "settings.json");
    await main(["setup", "safety", "--project"], stdout);
    await main(["setup", "supervise", "--project"], stdout);
    let cfg = JSON.parse(readFileSync(file, "utf8"));
    expect(cfg.hooks.Stop[0].hooks[0].command).toBe("jev-axi hook stop");
    expect(cfg.hooks.PostToolUse).toHaveLength(1);
    await main(["setup", "supervise", "--project", "--block"], stdout);
    cfg = JSON.parse(readFileSync(file, "utf8"));
    expect(cfg.hooks.Stop).toHaveLength(1);
    expect(cfg.hooks.Stop[0].hooks[0].command).toBe("jev-axi hook stop --block");
    await main(["setup", "supervise", "--project", "--remove"], stdout);
    cfg = JSON.parse(readFileSync(file, "utf8"));
    expect(cfg.hooks.Stop).toBeUndefined();
    expect(cfg.hooks.PreToolUse).toHaveLength(1);
    expect(existsSync(file)).toBe(true);
  });
  it("installs for Codex in .codex/hooks.json", async () => {
    await main(["setup", "supervise", "--project", "--agent", "codex"], stdout);
    const cfg = JSON.parse(readFileSync(join(dir, ".codex", "hooks.json"), "utf8"));
    expect(cfg.hooks.Stop[0].hooks[0].command).toBe("jev-axi hook stop");
    expect(cfg.hooks.PostToolUse[0].hooks[0].command).toBe("jev-axi hook post-tool-use");
  });
});
