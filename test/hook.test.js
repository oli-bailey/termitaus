// @ts-check

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const hookPath = path.join(__dirname, '..', 'hook.js');

/** @type {string[]} */
const dirs = [];

after(() => {
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * A fresh temp data dir with a worktree for the hello-world task.
 * @returns {{ dir: string, worktree: string }}
 */
function makeWorktree() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  const worktree = path.join(dir, 'worktrees', 'repo', 'hello-world');
  fs.mkdirSync(worktree, { recursive: true });
  return { dir, worktree };
}

/**
 * Run the hook on an event, with a temp data dir and the task in the environment.
 * @param {object} event
 * @returns {{ stdout: string, state: { updatedAt: string, working: boolean, doing: string }, worktree: string }}
 */
function runHook(event) {
  const { dir, worktree } = makeWorktree();
  const result = spawnSync(process.execPath, [hookPath], {
    input: JSON.stringify({ cwd: worktree, ...event }),
    encoding: 'utf8',
    env: {
      ...process.env,
      TERMITAUS_DIR: dir,
      TERMITAUS_REPO: 'repo',
      TERMITAUS_TASK: 'hello-world',
      TERMITAUS_WORKTREE: worktree
    }
  });
  assert.equal(result.status, 0);
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'repo', 'state', 'hello-world.json'), 'utf8'));
  return { stdout: result.stdout, state, worktree };
}

test('UserPromptSubmit appends the prompt to prompts.md word for word', () => {
  const prompt = 'Create hello.txt containing hi, then commit it.';
  const { state, worktree } = runHook({ hook_event_name: 'UserPromptSubmit', prompt });
  const prompts = fs.readFileSync(path.join(worktree, 'notes', 'tasks', 'hello-world', 'prompts.md'), 'utf8');
  assert.ok(prompts.includes(prompt));
  assert.match(prompts, /^## \d{4}-\d{2}-\d{2}T/m);
  assert.equal(state.working, true);
  assert.match(state.doing, /working on:/);
});

test('PreToolUse denies a call that breaks a rule with the rule as the reason', () => {
  const { stdout, state } = runHook({
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'git push' }
  });
  const out = JSON.parse(stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /Push/);
  assert.equal(state.working, true);
  assert.match(state.doing, /running Bash/);
});

test('PreToolUse allows a call that breaks no rule', () => {
  const { stdout, state } = runHook({
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'git status' }
  });
  assert.equal(stdout, '');
  assert.equal(state.working, true);
});

test('Stop marks the agent idle', () => {
  const { state } = runHook({ hook_event_name: 'Stop' });
  assert.equal(state.working, false);
  assert.equal(state.doing, 'turn finished');
});
