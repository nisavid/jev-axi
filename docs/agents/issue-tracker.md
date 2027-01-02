# Issue tracker: GitHub

Issues and specs for this repo live as GitHub issues. Use the `gh` CLI for all GitHub operations; set an issue's status in Linear (see [Linear statuses](#linear-statuses)).

## Conventions

- **Create an issue**: see [Pass issue text through a file](#pass-issue-text-through-a-file).
- **Read an issue**: `gh issue view <number> --json number,title,state,stateReason,assignees,body,labels,comments`.
- **List issues**: `gh issue list --state open --limit 1000 --json number,title,body,labels --jq '[.[] | {number, title, body, labels: [.labels[].name]}]'` with appropriate `--label` and `--state` filters. Without `--limit`, only 30 come back; if 1000 come back, narrow the query.
- **Make an issue a sub-issue of a parent**: create the issue, then `GH_REPO=nisavid/jev-axi gh issue edit <parent> --add-sub-issue <child>` (`gh` 2.94+). Older `gh`: `gh api --method POST repos/nisavid/jev-axi/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id, as in **Blocking** below). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `GH_REPO=nisavid/jev-axi gh issue edit <child> --add-blocked-by <blocker>` (`gh` 2.94+). Older `gh`: `gh api --method POST repos/nisavid/jev-axi/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric **database id** (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _not_ the `#number` or `node_id`). Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Count open blockers**: `gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by` (open blockers only; 0 means no issue blocks it; it can still be on hold or waiting).
- **Comment on an issue**: see [Pass issue text through a file](#pass-issue-text-through-a-file).
- **Apply / remove labels**: `GH_REPO=nisavid/jev-axi gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: see [Pass issue text through a file](#pass-issue-text-through-a-file).

This fork's tickets live in `nisavid/jev-axi`, never in upstream's tracker.
Because `gh` can resolve a fork to its parent, set `GH_REPO=nisavid/jev-axi` for
every `gh` command in this document, including `gh api` placeholder expansion,
and check `gh repo view "$GH_REPO" --json nameWithOwner` before the first change
of a session.

## Linear statuses

The status says what is true now. Set it from the facts, not from what the plan was.

The first row that fits decides.

| What is true | Status |
| --- | --- |
| It is finished | Done |
| It won't be done | Canceled |
| It is a map (labeled `wayfinder:map`) and has child issues | In Progress while a child is In Progress or In Review, otherwise Backlog |
| It is on hold | Backlog, with a note |
| The pull request whose merge will finish it is open and ready for review, not a draft | In Review, until the merge |
| Somebody has it and is working on it, or is waiting briefly to go on | In Progress |
| Nobody has assessed it yet | Triage |
| It can't start or go on | Backlog, with a note if it was started |
| Anything else: it can be started | Todo |

**Where to set it.** Set the status in Linear on the issue that is synced with exactly this issue's URL (`syncedWith` in Linear's tools). A plain link to the issue doesn't count. Without access to Linear, leave the status as it is and report the change that is due.

**Linear also moves issues by itself** when a linked pull request changes. Opening a draft, for example, can move an issue back to Todo. This happens a few seconds later. So after you open, convert, mark ready, merge, or close a pull request, wait a minute, read the issue's status, and set it again from the table.

**Assessing an issue takes it out of Triage.** When you label an issue as ready, set its status from the table in the same step. An issue waiting for information goes to Backlog.

**Close an issue labeled `wontfix` as not planned,** and then check that it reads Canceled. If it reads Done, set it to Canceled.

**When your work has to wait,** write a comment that says what it waits for. If another issue blocks it, set the blocking link. If you can go on with another part, or the wait is short and you will go on yourself, keep the issue. Put it down if the work has stood still or will stand still for more than seven days, or if you won't go on and nobody takes it over from you. To put it down, say in the comment what is done, where it is, and what has to happen before the work goes on. Take your name off it. Then set the status from the table again. That is usually Backlog, but a ready pull request whose merge will finish the issue keeps it In Review, and a map follows its own row.

**A hold always puts the issue down,** with its note. If you put the issue down and its ready pull request is waiting for anything other than a review or the merge, give the issue a hold, or turn the pull request back to draft.

**When the last blocker is gone,** read the comment about the wait, and then set the status from the table. Don't count on an issue to move by itself.

**Read it back.** After each change, read the issue in both GitHub and Linear.

**Hold notes.** A hold note gives the date, the owner, the reason, and what ends the hold. Write it before moving the issue to Backlog. A map on hold still gets its hold note, and its status follows the map row.

**Assessed issues.** An issue with a recorded intake counts as assessed even without a label. An issue with a `wayfinder:` label other than `wayfinder:map` counts as assessed, unless it is labeled `needs-triage`.

[Provingkit's tracker page](https://github.com/nisavid/provingkit/blob/main/docs/agents/issue-tracker.md) explains these status rules. Where the two pages differ, this repository's page decides. Its claim lines and leases apply only in a repository whose own tracker page carries them.

### Pass issue text through a file

Write every title, body, and comment with your file tool, each to a new file at a path you choose in a folder of your own (`mktemp -d` makes one). Give the command only that path, never the text itself, and keep double quotes around `$(cat <file>)`. Write out the file's full path, in quotes if it has a space, and check that the file exists before you run the command. With `gh api`, pass a text field only as `-F <field>=@<file>`. This rule covers issues and pull requests, including `gh` commands without an example below.

- **Create an issue:** `GH_REPO=nisavid/jev-axi gh issue create --title "$(cat <title-file>)" --body-file <body-file>`
- **Comment on an issue:** `GH_REPO=nisavid/jev-axi gh issue comment <number> --body-file <file>`
- **Close an issue:** post the explanation with `GH_REPO=nisavid/jev-axi gh issue comment <number> --body-file <file>`, then run `GH_REPO=nisavid/jev-axi gh issue close <number>`, or `GH_REPO=nisavid/jev-axi gh issue close <number> --reason "not planned"` to close as not planned. On an already-closed issue, `gh issue close --comment` drops the comment and still exits 0.
- **Resolve a Wayfinder ticket:** `GH_REPO=nisavid/jev-axi gh issue comment <number> --body-file <answer-file>`, then run `GH_REPO=nisavid/jev-axi gh issue close <number>`, then append a context pointer (gist and link) to the map's Decisions-so-far.

## Security problems

A security problem never goes in a ticket, pull request, or public comment.
Report it privately to upstream, through a
[private vulnerability report on `shiftynick/jev-axi`](https://github.com/shiftynick/jev-axi/security/advisories/new).
The report is an upstream submission, so it waits for Ivan's approval of its
concrete text.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(`/triage` reads this flag.)_

This flag controls discovery only. Selecting or explicitly naming a PR does not authorize checking out or executing its code in the maintainer environment. Follow the installed `triage` skill's verification boundary before checkout, dependency setup, or tests; without suitable isolation, review the diff and report execution as not run.

When set to `yes`, PRs run through the same labels and states as issues, using the `gh pr` equivalents:

- **Read a PR**: `gh pr view <number>`, then `gh pr view <number> --comments` (off a TTY, `--comments` prints only the comments, not the body), and `gh pr diff <number>` for the diff.
- **List external PRs for triage**: `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Comment / label / close**: `GH_REPO=nisavid/jev-axi gh pr comment`, `GH_REPO=nisavid/jev-axi gh pr edit --add-label`/`--remove-label`, `GH_REPO=nisavid/jev-axi gh pr close`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either: resolve with `gh pr view 42` and fall back to `gh issue view 42`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.
This fork does not have the `wayfinder:*` labels below yet, so a command that
applies one fails. Creating them needs Ivan's approval: ask before the first
`GH_REPO=nisavid/jev-axi gh label create`.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. Create it with the label `wayfinder:map`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: see **Blocking** under Conventions.
- **Frontier query**: list the map's open, unassigned children in map order with `gh api --paginate repos/<owner>/<repo>/issues/<map>/sub_issues --jq '.[] | select(.state == "open" and .assignees == []) | {number, title, open_blockers: .issue_dependencies_summary.blocked_by}'` (or read the map's task list); drop any with an open blocker (or an open issue in the `Blocked by` line), and any that is on hold, is waiting (read its comments), or has a ready pull request that will finish it; first wins.
- **Claim**: `GH_REPO=nisavid/jev-axi gh issue edit <n> --add-assignee @me`, the session's first write.
- **Resolve**: see [Pass issue text through a file](#pass-issue-text-through-a-file).
