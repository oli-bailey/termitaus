// @ts-check

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { branchName, worktreePath, readRepoConfig, taskMarkdown } = require('../lib/git.js');

/** @type {string[]} */
const dirs = [];

after(() => {
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a task branch is task/<slug>', () => {
  assert.equal(branchName('hello-world'), 'task/hello-world');
});

test('a worktree path is <dataDir>/worktrees/<repo>/<slug>', () => {
  assert.equal(
    worktreePath('C:/data', 'repo', 'hello-world'),
    path.join('C:/data', 'worktrees', 'repo', 'hello-world')
  );
});

test('readRepoConfig is {} when there is no termitaus.json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  assert.deepEqual(readRepoConfig(dir), {});
});

test('task.md holds the title, the prompt, the branch and the created date', () => {
  const md = taskMarkdown(
    {
      slug: 'hello-world',
      title: 'Hello World',
      prompt: 'Create hello.txt containing hi, then commit it.',
      createdAt: '2026-11-30T00:00:00.000Z'
    },
    'task/hello-world'
  );
  assert.match(md, /^# Hello World/m);
  assert.match(md, /task\/hello-world/);
  assert.match(md, /Create hello\.txt/);
  assert.match(md, /2026-11-30T00:00:00\.000Z/);
});
