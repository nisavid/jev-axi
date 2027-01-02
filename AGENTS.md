# Maintained Jev fork

Read `docs/fork-maintenance.md` before retargeting PRs or changing supervision
behavior, packaging, automation, or upstream ancestry. It owns this fork's
divergence and validation requirements. `CONTRIBUTING.md` owns the upstream
development conventions.

Use `onboarding-forks-for-agent-maintenance` when changing the fork contract,
`syncing-forks-with-upstream` for upstream integration, and
`checkpointing-and-publishing-git-work` for checkpoints and publication.

Keep behavior changes suitable for upstream review in separate commits from
fork policy and packaging. Submit nothing to `shiftynick/jev-axi` without Ivan's
approval of the concrete submission. Installing or switching a live hook also
requires a separate rollout decision.

## Agent skills

### Issue tracker

Issues live in the GitHub Issues of `nisavid/jev-axi`, never upstream's; security
problems are reported privately to upstream. See `docs/agents/issue-tracker.md`.

An issue's Linear status is part of the work. Update it in the same step when you mark an issue ready, start, stop, hand over, open a pull request, mark one ready for review, turn one back to draft, merge or close one, or finish, and when you find the issue blocked. `docs/agents/issue-tracker.md` says which status to set and how.

### Triage labels

The five canonical triage labels, verbatim: `needs-triage`, `needs-info`,
`ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. See `docs/agents/domain.md`.
