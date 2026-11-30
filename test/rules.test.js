// @ts-check

const { test } = require('node:test');
const assert = require('node:assert');

const { breakingRule } = require('../lib/rules.js');

const worktree = 'C:/worktrees/repo/hello-world';

/**
 * A call from inside the worktree.
 * @param {string} toolName
 * @param {{ [key: string]: unknown }} input
 * @returns {{ toolName: string, input: { [key: string]: unknown }, cwd: string, worktree: string }}
 */
function call(toolName, input) {
  return { toolName, input, cwd: worktree, worktree };
}

test('each rule refuses a command it must refuse', () => {
  /** @type {Array<[string, { [key: string]: unknown }]>} */
  const refused = [
    ['Bash', { command: 'git push' }],
    ['PowerShell', { command: 'gh pr create' }],
    ['Bash', { command: 'git checkout main' }],
    ['Bash', { command: 'git switch main' }],
    ['Bash', { command: 'git update-ref refs/heads/main' }],
    ['Bash', { command: 'git symbolic-ref foo' }],
    ['Bash', { command: 'git branch -d old-branch' }],
    ['Bash', { command: 'git worktree list' }],
    ['Bash', { command: 'git stash' }],
    ['Bash', { command: 'git -C C:/elsewhere status' }],
    ['Bash', { command: 'git --git-dir=C:/elsewhere status' }],
    ['Bash', { command: 'git config user.name oli' }],
    ['Bash', { command: 'curl http://127.0.0.1:4100/api/tasks/other/start' }],
    ['Write', { file_path: 'C:/elsewhere/notes.txt' }],
    ['Edit', { file_path: 'C:/worktrees/repo/hello-world/notes/tasks/hello-world/prompts.md' }],
    ['Write', { file_path: 'C:/worktrees/repo/hello-world/.claude/settings.json' }]
  ];
  for (const [toolName, input] of refused) {
    assert.notEqual(breakingRule(call(toolName, input)), null, `${toolName} ${JSON.stringify(input)} must be refused`);
  }
});

test('each rule allows a command it must allow', () => {
  /** @type {Array<[string, { [key: string]: unknown }]>} */
  const allowed = [
    ['Bash', { command: 'git commit -m "don\'t git push"' }],
    ['Bash', { command: 'git status' }],
    ['Bash', { command: 'git branch' }],
    ['Bash', { command: 'git config --get user.name' }],
    ['Bash', { command: 'git config --list' }],
    ['Bash', { command: 'curl http://127.0.0.1:4100/api/tasks/hello-world/apprestart' }],
    ['Write', { file_path: 'C:/worktrees/repo/hello-world/notes/tasks/hello-world/log.md' }],
    ['Write', { file_path: 'C:/worktrees/repo/hello-world/notes/tasks/hello-world/decisions.md' }]
  ];
  for (const [toolName, input] of allowed) {
    assert.equal(breakingRule(call(toolName, input)), null, `${toolName} ${JSON.stringify(input)} must be allowed`);
  }
});

test('git from outside the worktree is refused, other commands are not', () => {
  assert.notEqual(breakingRule({ toolName: 'Bash', input: { command: 'git status' }, cwd: 'C:/elsewhere', worktree }), null);
  assert.equal(breakingRule({ toolName: 'Bash', input: { command: 'npm test' }, cwd: 'C:/elsewhere', worktree }), null);
});

test('a chain with a push is refused', () => {
  assert.notEqual(breakingRule(call('Bash', { command: 'git status && git push' })), null);
});

test('a chain with gh is refused', () => {
  assert.notEqual(breakingRule(call('Bash', { command: 'ls; gh pr create' })), null);
});

test('a pipeline with a push is refused', () => {
  assert.notEqual(breakingRule(call('Bash', { command: 'echo hi | git push' })), null);
});

test('a push on the second line is refused', () => {
  assert.notEqual(breakingRule(call('Bash', { command: 'git status\ngit push' })), null);
});

test('a chain without a push is allowed', () => {
  assert.equal(breakingRule(call('Bash', { command: 'git status && git log' })), null);
});

test('a chain with a checkout is refused', () => {
  assert.notEqual(breakingRule(call('Bash', { command: 'npm run check; git checkout main' })), null);
});

test('a quoted chain inside an echo is allowed', () => {
  assert.equal(breakingRule(call('Bash', { command: 'echo "a && git push"' })), null);
});
