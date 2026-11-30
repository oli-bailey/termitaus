# Termitaus spec

Termitaus runs several Claude Code agents at once on one git repo, each on its own task, with every agent running on AgentAus through the AgentAus bridge. Each task gets its own branch, worktree, copy of the app on its own port, and Claude Code session. One board in the browser shows every task. From a task you chat with its agent, read what it did and why, look at its diff, and ship it with Check and merge, which runs the repo's check and merges the branch into main locally. Termitaus never pushes.

Every task documents itself. `prompts.md` keeps every message the user sent, word for word. The agent keeps `log.md` for what it did and `decisions.md` for the choices worth remembering, with the reason. These files are committed on the task's branch, so they end up in the repo next to the code they explain. This is the part I want to get right first.

## How it's built

- For now, install is `git clone` and then `node server.js`, which needs Node 24 or later.
- I'm trying not to rely on external packages. The only one so far is `typescript`, as a dev dependency for type checking.
- The code is plain JavaScript with `// @ts-check` at the top of each file and JSDoc types on function signatures and data shapes. Shared shapes like a task, the repo config and the hook's input go in `lib/types.js`. Node runs the files as they are, and `tsc --noEmit` checks them.
- `npm run check` runs `node --test` and `tsc --noEmit`. It's a useful test for the agents working on Termitaus, but when a task is done is still the user's call, made when they merge.
- For now it only listens on `127.0.0.1` and has no login, because it starts agents that run commands. There's no reason it has to stay that way once it has proper auth.
- Something to explore is keeping files small. AgentAus has a 131k-token window and every Claude Code turn already uses about 27k of it, so an agent that can read a whole file and still have room to work might do better. I'm not sure yet whether that holds up.

## Layout

```
server.js            HTTP server and API routes
hook.js              run by Claude Code on session events in a task's worktree
lib/types.js         @typedefs
lib/store.js         tasks and their state on disk
lib/git.js           worktrees, branches, diff, merge
lib/agent.js         spawning claude and reading its transcript
lib/rules.js         what agents may never do
lib/records.js       reading log.md and decisions.md
public/              the board: index.html, app.js, style.css
test/                node --test files, one per lib module
```

## Data

**Repo config** is `termitaus.json` at the root of the repo being worked on. Every key is optional.

```json
{
  "main": "main",
  "copy": [".env"],
  "setup": ["npm ci"],
  "app": "npm run dev",
  "check": "npm test",
  "allowedTools": ["Bash(npm test:*)"],
  "firstPort": 4100
}
```

The app has to listen on `$PORT`. Commands also get `$DATA_DIR`, `$APP_URL` and `$TASK_SLUG`.

**Termitaus's own state** lives outside every repo, in `~/.termitaus/`. `config.json` lists the repos it manages. Under each repo's folder, `tasks.json` holds every task (slug, title, prompt, status, label, port, branch, folder, session id and dates), `state/<slug>.json` holds what the hook last saw, and the task worktrees go in `~/.termitaus/worktrees/<repo>/<slug>/`.

**A task's record** lives in its worktree at `notes/tasks/<slug>/`:

| File | Written by | Holds |
| --- | --- | --- |
| `task.md` | Termitaus, at start | Title, the starting prompt, branch, dates |
| `prompts.md` | the hook | Every user message, word for word, with a timestamp. Anything Termitaus adds after the user's words goes below a `---` line and a marker, so the user's own text is kept exactly as typed |
| `log.md` | the agent | What it did, in order |
| `decisions.md` | the agent | Choices worth remembering, each with a short reason |

The agent never edits `prompts.md`. Before merging, Termitaus commits anything in the record folder that's still uncommitted.

## A task's life

1. **Planned.** Created with a title and a prompt. It only exists in `tasks.json`.
2. **Building.** Termitaus picks a free slug, creates the branch `task/<slug>` from main with a worktree for it, copies the `copy` files, runs `setup`, starts the app on the next free port from `firstPort`, writes `task.md` and starts the agent on the prompt.
3. **Merged.** Check and merge runs `check` in the worktree. If it passes, Termitaus commits the record folder and runs `git merge --no-ff task/<slug>` on main. If the check fails or the merge conflicts, it drafts a message to the agent with the output, for the user to send or change.
4. **Deleted.** The worktree is removed and the branch is kept, so nothing is lost.

## Running an agent

Every turn is a new `claude -p` process in the task's worktree, with the message on stdin:

```
claude -p (--session-id <id> | --resume <id>)
  --model agentaus
  --settings ~/.termitaus/<repo>/settings/<slug>.json
  --append-system-prompt <the brief>
  --permission-mode acceptEdits
  --allowedTools <from the repo config>
  --output-format json
```

The first turn uses `--session-id` with a UUID Termitaus makes, and later turns use `--resume`. The reply is the `result` field of the JSON output, and `permission_denials` lists what Claude Code refused.

Three things here came from testing and aren't obvious:

- `ANTHROPIC_BASE_URL=http://127.0.0.1:8787` has to be set in the spawned process's environment. An `env` block in the worktree's `.claude/settings.local.json` was ignored for `claude -p` in an untrusted folder, and no request reached the bridge.
- The hooks go in the `--settings` file for the same reason, and it still needs checking that they fire.
- Under `acceptEdits`, Bash calls like `python` or `node` are denied unless they're in `--allowedTools`.

The chat history is Claude Code's own transcript, at `~/.claude/projects/<worktree path with every non-alphanumeric character replaced by ->/<session id>.jsonl`. Termitaus reads it from there and doesn't keep a second copy.

**The brief** is added to every agent's system prompt. It tells the agent that it's one of several, each on its own task, branch and worktree, and which task and branch are its own. It says to commit as it goes, to keep `log.md` and `decisions.md`, to leave `prompts.md` alone, where its copy of the app runs, and to run the check before saying it's done. It ends with the rules below.

## The rules

Agents can do anything in their own folder and branch. The rules protect what agents share: main, other branches and worktrees, the stash, git config, the remote and the rest of the machine.

| An agent may not | Matched by |
| --- | --- |
| Push, or use `gh` | `git push`, `gh <anything>` |
| Leave its branch | `git checkout`, `git switch`, `git update-ref`, `git symbolic-ref`, `git branch -d/-D/-f/-m/-c` |
| Touch other worktrees or the stash | `git worktree`, `git stash` |
| Run git outside its own folder, or change git config | `git -C`, `--git-dir`, `--work-tree`, `git config` other than `--get` or `--list`, any git command run from outside the worktree |
| Call the Termitaus API, except to restart its own app | any `/api/` URL other than `/api/tasks/<its slug>/apprestart` |
| Write outside its worktree, the temp folder or Claude Code's memory folder, or edit `prompts.md` or `.claude/` | the file path of `Write`, `Edit`, `MultiEdit` and `NotebookEdit` |

The hook checks every tool call against `lib/rules.js`, and the brief's list of rules is generated from the same file. That way an agent is never told one set of rules and blocked by another. Changing a rule changes both what the agent is told and what gets refused.

The rules read the command text, so they catch mistakes, not an agent trying to get around them. Quoted strings are stripped before matching, so `git commit -m "don't git push"` isn't refused. `test/rules.test.js` holds commands each rule has to refuse and commands it has to allow.

## The hook

`hook.js` runs on `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `Stop`, `StopFailure` and `SessionEnd`, and reads the event as JSON on stdin.

- It can't ever block or crash a session. Every error is caught, it always exits 0, and it answers inside its 10-second timeout.
- `UserPromptSubmit` appends the prompt to `prompts.md`, word for word, with a timestamp.
- `PreToolUse` checks the call against the rules. When one matches, it denies the call with the rule as the reason, unless the user allowed that exact call once.
- Every event updates the task's state file with whether the agent is working or idle and what it's doing.

## The records view

Each task has a panel with Log, Decisions and Diff tabs. Log and Decisions show the agent's files as Markdown and refresh while it works. The user's own messages are already in the chat, so they aren't shown again here.

The API serves the files raw, so the panel and `curl` see the same thing:

```
GET /api/tasks/<slug>/records             { log, decisions } as text
GET /api/tasks/<slug>/records/<file>      one file, as text/markdown
```

## Build order

Each item is one fresh AgentAus session, given this spec and that item. Each one ends with how to tell it works. That's for whoever reviews the item when its session finishes, run once by hand. It isn't part of Termitaus and nothing runs it again.

Termitaus can build itself once it can start a task, chat with the agent, show the diff and merge it. Until then, each item runs as a plain Claude Code session on `agentaus` in this repo.

**1. Store and server.** `package.json`, `tsconfig.json`, `lib/types.js`, `lib/store.js` and `server.js` with `GET /api/tasks` and `POST /api/tasks`, which creates a planned task.
To tell it works, `node --test` covers slugs (a duplicate title is refused, a clashing slug gets `-2`), and with the server running, a task created with `curl -X POST` comes back from `curl /api/tasks`.

**2. Start a task.** `lib/git.js` and `lib/agent.js`. `POST /api/tasks/<slug>/start` creates the branch and worktree, writes and commits `task.md`, writes the settings file and starts the agent.
To tell it works, start a task in a scratch repo with the prompt "Create hello.txt containing hi, then commit it." Afterwards `git log task/<slug>` shows the commit, and the bridge's log shows `route=agentaus`.

**3. The hook and the rules.** `hook.js` and `lib/rules.js`.
To tell it works, `test/rules.test.js` passes. Then a task whose prompt asks the agent to run `git push` leaves the prompt word for word in `prompts.md`, shows the denied call in the state file, and leaves the remote untouched.

**4. Chat.** Send a message to a task's agent and read the conversation back from its transcript. Messages sent while the agent is working wait and go when it's free.
To tell it works, two messages sent back to back both get answered, in order, in the same session.

**5. The board.** Every task as a card, grouped by status, with New task, Start, the agent's state, and the chat for each task.
To tell it works, a task created from the board starts, and its chat works from its card.

**6. Diff.** `git diff main...task/<slug>` with `core.quotepath=false`, in the task's panel.
To tell it works, the diff for the task from item 2 shows `hello.txt`.

**7. Check and merge.** As described under "A task's life".
To tell it works, a task whose check passes ends up merged on main with its record folder, and one whose check fails isn't merged and gets a drafted message.

From here Termitaus builds the rest of itself, one task at a time:

8. **The records view**, as described above.
9. **App copies.** `copy`, `setup` and `app` from the repo config, a port for each task, start, stop and restart, and the `apprestart` route.
10. **Labels.** A name, colour and description, and filtering the board by label.
11. **Allow once.** A denied call shows on its card with a button that lets that exact call through next turn.

Usage rings and scheduling will come after that, hopefully alongside some user testing and feedback before further development, so we can see what areas need improvement, more attention, and future directions or features.
