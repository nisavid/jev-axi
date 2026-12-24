# Maintaining this Jev fork

This fork words the PostToolUse `escalate` note differently from upstream: the
agent checks whether something really blocks it, and asks the user only if it can
name what. Assessments, scores, verdict precedence, when a note appears, `steer`
notes, Stop behavior, and the safety veto remain part of Jev's contract.

## Source and destinations

- Maintained fork: [nisavid/jev-axi](https://github.com/nisavid/jev-axi), remote
  `origin`.
- Direct upstream: [shiftynick/jev-axi](https://github.com/shiftynick/jev-axi),
  remote `upstream`.
- Upstream baseline: `044fae73a05d5699c4b5c47073f1ffc29d9aa82d` (0.7.2).
- Correction branch: `nisavid/quiet-needs-human`. Keep the primary checkout on
  `main` and work in a sibling worktree.
- Git identity: `Ivan D Vasin <ivan@nisavid.io>`; GitHub identity: `nisavid`.

Verify the live remote endpoints and intended full refs before every
publication or synchronization. Publish task checkpoints to the fork through
`checkpointing-and-publishing-git-work`. Upstream submissions wait for Ivan's
approval of their final content.

## Intentional differences

| Contract | Source | Preservation check |
| --- | --- | --- |
| The PostToolUse escalation note asks the agent to name a blocker before it asks the user, where upstream says to stop and ask | `src/commands/hook.ts` | Pure and mixed high `needs_human` results retain `escalate` and produce the fork's wording; explanation reports `action: note` |
| PostToolUse neither stores, counts, nor sends sidebar, connector-management, and session-to-session message calls, named exactly in `HOUSEKEEPING_TOOLS` | `src/supervise.ts`, `src/commands/hook.ts` | Each listed name leaves the window and count unchanged; a work tool with a similar name is still recorded; Stop and safety hooks are unaffected |
| Setup and hook guidance describe that wording | `README.md`, `src/commands/meta.ts`, `src/commands/hook.ts`, `skills/jev-axi/references/repo-setup.md`, `skills/jev-axi/SKILL.md` | Regenerate command references and run `pnpm check:skill` |
| Candidate packages remain private | `package.json` | `private` is true; the fork has no public registry publishing configuration |
| Fork automation performs no release or model-backed review publication | `.github/workflows/` | No inherited npm-release, major-tag, Jev review, or Jev triage workflow; ordinary CI remains |
| CI carries the fork-only `required` (`CI gate`) job and an advisory `gate-passed` job, appended as one block after upstream's jobs. After `CI gate` passes, `gate-passed` posts one comment per pull request head saying that the run's gates passed and that merge status is checked separately | `.github/workflows/ci.yml` | `gate-passed` is copied verbatim from `jobs.gate-passed` in nisavid/pipelines `docs/github-actions/required-gate.yml` at `bd204d966a8640fd0f15cd4c9f5350d8d173934c`, is not a required check, and does no release or model-backed review publication; on sync, keep upstream's lines and this block intact as a unit, with `gate-passed` byte-identical to the pinned reference or to a deliberately re-pinned commit |
| Each upstream CI job without a job-level `permissions` block from upstream gets a token with exactly what it needs in this fork | `.github/workflows/ci.yml` | The workflow has one top-level `permissions` block: upstream's own if upstream has one, and otherwise `contents: read`. An upstream job without a job-level block from upstream has a fork-only block with exactly what it needs when the top-level block would not give it exactly that, and none otherwise. A job-level block from upstream replaces any fork-only block in that job. If such a block does not give its job exactly what the job needs, present changing the block as a decision, and keep an approved change until upstream changes or removes that block |
| The Action examples pin an immutable reviewed fork commit, not an upstream tag | `README.md`, `skills/jev-axi/references/repo-setup.md` | After an upstream sync, `git grep -nE 'uses: *[^ ]*jev-axi@' -- README.md skills/jev-axi/references/repo-setup.md` lists only `nisavid/jev-axi` pins, all at the same full commit SHA (never `shiftynick/jev-axi@v0` or another tag), `git merge-base --is-ancestor 713351fe97c8750647e2fddb09e8aa2a0ad62db9 <sha>` succeeds for that SHA, and the prose near the examples in both files stays true |

The fork keeps upstream's plain `pull_request` trigger to simplify upstream
syncs. Changing only the base branch is an `edited` event, so it does not
rerun `CI gate`. After a retarget, close and reopen the pull request or push
a new commit to its head branch. Do not rerun a CI run from before the
retarget: a rerun uses the original run's test merge commit, built against
the old base, so a `CI gate` pass from it does not test the pull request
against the new base. Confirm that `CI gate` passed in the
`pull_request` run triggered by that reopen or push for the retargeted pull
request: a reopen leaves the earlier result on the same head commit, where
it can still satisfy the required check only if the current test merge commit
has no status, and a head that conflicts with the new base gets no
`pull_request` run until the conflict is resolved. When targeting `main`,
strict checks require a branch update only if the head is behind `main`.

Keep the upstream package and executable name `jev-axi`, its MIT license and
attribution, and the upstream version in the behavior change. Identify a fork
candidate by its full source commit and archive digest; `jev-axi --version`
alone does not identify a candidate. A public package name or release channel
requires a separate decision.

## Build and qualification

Start from the selected clean commit, install with `pnpm install
--frozen-lockfile`, and run:

```sh
pnpm verify
git diff --check
```

`pnpm verify` is also the CI command. It runs type-checking (`lint`), tests,
generated skill validation, build, and a built CLI version smoke test. Tests use
a fake API; verification requires no API key or external services and runs
offline after dependencies are installed. Follow the [test prerequisites](../CONTRIBUTING.md#test-prerequisites),
including loopback listening for the mock API; skipped or blocked checks do not
qualify a candidate. CI covers Node.js 22 and 24 with pnpm 10 on Linux, Windows,
and macOS. Live model evaluations (`pnpm eval`) require an
API key and network access, may incur API charges, and run separately; see the
[evaluation guide](../bench/README.md).

Edit canonical help text before `pnpm build:skill`. Keep `dist/`, dependencies,
fixture state, transcripts, and generated candidate archives out of Git.
The Action runtime is the exception: commit `action/runtime/` (bundle and license
notices), regenerated with `pnpm build:action` after source or dependency changes.
`pnpm verify` checks byte reproducibility with `pnpm check:action`. The Action
runs only this revision's runtime and restricts the CLI child environment;
`version` asserts the bundled version rather than selecting a registry package.

Bind each candidate manifest to the source and upstream commits, clean tree,
lockfile digest, Node and package-manager versions, installed dependencies,
validation results, complete built-file inventory, and archive digest. A
package archive does not include its installed dependency tree; adoption must
bind both that tree and the Node runtime.

Qualification observes the built CLI's output and decision records, then the
built candidate in fresh native Claude and Codex sessions. A supplied input
must permit task completion; a missing input must prompt for that input before
the dependent result is written. Require an actual assessment and recorded
verdict, and observe the escalation note's wording: a skipped hook or unreadable
transcript does not qualify it.
Record injected judgments as fixture evidence, not evidence of model accuracy.
Retained Stop, steering, precedence, and safety behavior need their own
regression evidence. Record unsupported harness paths as unqualified.

Installing, replacing, or enabling a live hook requires approval of the
qualified artifact and rollout plan. Retain the previous verified runtime and
configuration before a switch; verify the selected artifact and the observed
hook behavior afterward. Rollback restores that retained runtime and
configuration, followed by the same identity and behavior checks.

## Upstream updates and retirement

Use `syncing-forks-with-upstream` to bind both endpoints, full refs, and fetched
commits. Preserve upstream commit identity: fast-forward when possible,
otherwise merge through `checkpointing-and-publishing-git-work`. Do not rewrite
the fork by replay, squash, or force-sync without a separate decision.

Review the full upstream delta against the differences above. Resolve conflicts
with the owning conflict workflow, regenerate affected references, and rerun
the checks and native qualification affected by the update. Confirm that
publishing or model-backed automation has not returned before enabling any
fork workflow. Updating source does not approve installation.

Keep fork-only maintenance commits out of a proposed upstream contribution.
When upstream supplies the desired behavior, compare its contract and qualify
the replacement. Present removal of the local patch and any fork retirement as
a decision; preserve the last verified candidate until migration is accepted.

## Pinned dependency correction

`patches/axi-sdk-js@0.1.12.patch` changes the SDK registry-path helper to encode
every slash in scoped names. Valid scoped and unscoped package names retain
their existing URLs. The exact-version patch and digest are recorded in the
pnpm configuration and lockfile; `test/dependency-registry.test.ts` verifies
the registry requests without network or npm fallback. Regenerate the Action
bundle after changing this patch. Preserve it until a qualified dependency
version supplies the correction. This is not general package-name validation.
