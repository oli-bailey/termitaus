# Termitaus

Termitaus runs several Claude Code agents at once on one git repo, one per task, with every agent running on AgentAus through the [AgentAus bridge](https://github.com/chengyu2/agentaus_connector_for_claude_code). Each task gets its own branch, worktree and Claude Code session, and one board in the browser shows them all.

Every task also documents itself. `prompts.md` keeps every message you sent the agent, word for word, `log.md` is what the agent did and `decisions.md` is the choices it made and why. They're committed on the task's branch, so they end up in the repo next to the code they explain.

It's still being built, mostly by AgentAus itself. [SPEC.md](SPEC.md) has the design and the build order. Right now you can create tasks, start them (branch, worktree, agent), and watch what each agent is doing from the board. A hook stops agents from pushing, leaving their branch or writing outside their worktree. Chat, the diff and check-and-merge are next.

## Install

You need Node 24 or later, Claude Code (`claude` on your PATH), and the AgentAus bridge running on `127.0.0.1:8787` with your AgentAus key set up. The bridge's README covers that part.

```
git clone https://github.com/oli-bailey/termitaus.git
cd termitaus
npm install
```

`npm install` only pulls in TypeScript for type checking. Termitaus itself runs on Node's standard library.

## Run

Start it from inside the repo you want the agents to work on:

```
cd path/to/your/repo
node path/to/termitaus/server.js
```

Then open http://127.0.0.1:4100. Set `PORT` to use a different port. Termitaus keeps its own state in `~/.termitaus` (or `TERMITAUS_DIR`), outside your repo, and only listens on `127.0.0.1` because it starts agents that run commands.

A `termitaus.json` at the root of your repo can set the main branch, the check command and which tools the agents may use. Every key is optional, and SPEC.md lists them.

## Check

```
npm run check
```

Runs the tests (`node --test`) and the type check (`tsc --noEmit`).
