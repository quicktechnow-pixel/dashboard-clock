# Agent guidelines

## Git hygiene (required)

This repo accumulated 25+ abandoned branches and 16 stale worktrees. Do not
repeat that. Rules for every agent session:

### Branches
- Create branches only when a task actually needs isolation. For small edits,
  commit on the current branch or ask first.
- Use a consistent prefix: `feat/`, `fix/`, `sec/`, `chore/`.
- When a branch's work is merged (or abandoned), delete it the same session:
  `git branch -d <branch>` (local) and `git push origin --delete <branch>`
  (remote). Never leave dead branches behind.
- Never delete a branch that has an open pull request without asking.

### Worktrees
- Create worktrees only under `/tmp/opencode/<repo>-<purpose>` or
  `~/.local/share/opencode/worktree/`, named after the task.
- Remove every worktree you create before finishing:
  `git worktree remove <path>` then `git worktree prune`.
- At session start, check `git worktree list` for stale worktrees from
  previous sessions and clean them up (after confirming they hold no work).

### End-of-session checklist (do this before finishing any task)
1. `git worktree list` — remove worktrees you created.
2. `git branch` — delete branches you created that are merged or abandoned.
3. `git status` — leave the working tree clean or with clearly-uncommitted
   intended changes; never leave a half-applied stash pop or conflict markers.
4. `git stash list` — drop stashes you created once their contents are
   committed or confirmed obsolete.

### Remotes and PRs
- `origin` is https://github.com/quicktechnow-pixel/dashboard-clock
- Before deleting any local or remote branch, check for open PRs:
  `gh pr list --state open` — PR branches must be kept.
- Do not force-push to `main`.