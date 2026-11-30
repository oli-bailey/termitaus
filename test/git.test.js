// @ts-check

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { branchName, worktreePath, readRepoConfig, taskMarkdown, diff, isClean, commitRecords, mergeBranch } = require('../lib/git.js');
const { spawnSync } = require('node:child_process');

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

/**
 * Run git in a folder and return its stdout.
 * @param {string} cwd
 * @param {string[]} args
 * @returns {string}
 */
function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout).trim()}`);
  }
  return result.stdout;
}

test('diff lists added, modified and deleted files and the patch', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  git(dir, ['init', '-b', 'main', '-q']);
  git(dir, ['config', 'user.name', 'Test']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'one\n');
  fs.writeFileSync(path.join(dir, 'gone.txt'), 'bye\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'base']);
  git(dir, ['checkout', '-q', '-b', 'task/diff-test']);
  fs.writeFileSync(path.join(dir, 'héllo.txt'), 'hi\n');
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'one\ntwo\n');
  fs.rmSync(path.join(dir, 'gone.txt'));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'changes']);
  const { files, patch } = diff({ repoDir: dir, main: 'main', branch: 'task/diff-test' });
  const added = files.find((file) => file.path === 'héllo.txt');
  const modified = files.find((file) => file.path === 'keep.txt');
  const deleted = files.find((file) => file.path === 'gone.txt');
  assert.equal(added?.status, 'A');
  assert.equal(modified?.status, 'M');
  assert.equal(deleted?.status, 'D');
  assert.match(patch, /héllo\.txt/);
  assert.match(patch, /keep\.txt/);
  assert.match(patch, /gone\.txt/);
});

test('a binary file shows null added and removed counts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  git(dir, ['init', '-b', 'main', '-q']);
  git(dir, ['config', 'user.name', 'Test']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.from([0, 1, 2, 255]));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'base']);
  git(dir, ['checkout', '-q', '-b', 'task/diff-test']);
  fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.from([0, 1, 2, 3]));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'changes']);
  const { files } = diff({ repoDir: dir, main: 'main', branch: 'task/diff-test' });
  assert.equal(files.length, 1);
  assert.equal(files[0].path, 'blob.bin');
  assert.equal(files[0].status, 'M');
  assert.equal(files[0].added, null);
  assert.equal(files[0].removed, null);
});

test('a rename shows as a delete and an add', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  git(dir, ['init', '-b', 'main', '-q']);
  git(dir, ['config', 'user.name', 'Test']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(dir, 'old.txt'), 'hi\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'base']);
  git(dir, ['checkout', '-q', '-b', 'task/diff-test']);
  fs.renameSync(path.join(dir, 'old.txt'), path.join(dir, 'new.txt'));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'changes']);
  const { files } = diff({ repoDir: dir, main: 'main', branch: 'task/diff-test' });
  const deleted = files.find((file) => file.path === 'old.txt');
  const added = files.find((file) => file.path === 'new.txt');
  assert.equal(deleted?.status, 'D');
  assert.equal(added?.status, 'A');
});

test('isClean is true when nothing is uncommitted and false when a tracked file changes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  git(dir, ['init', '-b', 'main', '-q']);
  git(dir, ['config', 'user.name', 'Test']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'one\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'base']);
  assert.equal(isClean({ repoDir: dir }), true);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'two\n');
  assert.equal(isClean({ repoDir: dir }), false);
});

test('commitRecords commits only the task record folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  git(dir, ['init', '-b', 'main', '-q']);
  git(dir, ['config', 'user.name', 'Test']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'one\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'base']);
  git(dir, ['checkout', '-q', '-b', 'task/records']);
  fs.mkdirSync(path.join(dir, 'notes', 'tasks', 'rec'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'notes', 'tasks', 'rec', 'log.md'), 'did the work\n');
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'two\n');
  git(dir, ['add', '-A']);
  commitRecords({ worktree: dir, slug: 'rec' });
  assert.match(git(dir, ['log', '--oneline', '-1']), /Task records for rec/);
  assert.match(git(dir, ['show', 'HEAD:notes/tasks/rec/log.md']), /did the work/);
  assert.match(git(dir, ['diff', '--cached', '--name-only']), /keep\.txt/);
});

test('mergeBranch merges a branch into main when it can', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  git(dir, ['init', '-b', 'main', '-q']);
  git(dir, ['config', 'user.name', 'Test']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'one\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'base']);
  git(dir, ['checkout', '-q', '-b', 'task/merge-ok']);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'two\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'branch change']);
  git(dir, ['checkout', '-q', 'main']);
  const result = mergeBranch({ repoDir: dir, branch: 'task/merge-ok', message: 'Merge task/merge-ok: Ok' });
  assert.deepEqual(result, { ok: true, conflicts: [] });
  assert.equal(fs.readFileSync(path.join(dir, 'keep.txt'), 'utf8'), 'two\n');
});

test('mergeBranch aborts a conflicting merge and lists the files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  git(dir, ['init', '-b', 'main', '-q']);
  git(dir, ['config', 'user.name', 'Test']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'one\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'base']);
  git(dir, ['checkout', '-q', '-b', 'task/merge-conflict']);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'branch\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'branch change']);
  git(dir, ['checkout', '-q', 'main']);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'main\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'main change']);
  const result = mergeBranch({ repoDir: dir, branch: 'task/merge-conflict', message: 'Merge task/merge-conflict: Conflict' });
  assert.equal(result.ok, false);
  assert.deepEqual(result.conflicts, ['keep.txt']);
  assert.equal(fs.readFileSync(path.join(dir, 'keep.txt'), 'utf8'), 'main\n');
  const mergeHead = spawnSync('git', ['rev-parse', '--verify', '-q', 'MERGE_HEAD'], { cwd: dir, encoding: 'utf8' });
  assert.notEqual(mergeHead.status, 0);
});
