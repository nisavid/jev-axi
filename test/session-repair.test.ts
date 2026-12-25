import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paths } from "../src/config.js";
import { startSession } from "../src/supervise.js";

const git = vi.hoisted(() => ({ during: undefined as undefined | (() => void) }));
// Stands in for a parallel call that finishes its write while this one is still asking git.
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawnSync: () => {
    git.during?.();
    return { status: 1, stdout: "" };
  },
}));

describe("session repair", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "jev-session-"));
    vi.stubEnv("XDG_STATE_HOME", dir);
  });
  afterEach(() => {
    git.during = undefined;
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("leaves a session that another call finished writing in the meantime", () => {
    mkdirSync(paths.sessionsDir(), { recursive: true });
    const file = join(paths.sessionsDir(), "busy.json");
    const whole = JSON.stringify({ base: "abc", untracked: [], count: 3, events: [] });
    writeFileSync(file, whole.slice(0, 10));
    git.during = () => writeFileSync(file, whole);
    expect(startSession("busy", dir).count).toBe(3);
    expect(readFileSync(file, "utf8")).toBe(whole);
  });
});
