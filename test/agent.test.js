// @ts-check

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { settingsPath, settingsContents, writeSettings, brief, buildArgv, buildEnv } = require('../lib/agent.js');

/** @type {string[]} */
const dirs = [];

after(() => {
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the settings file is <dataDir>/<repo>/settings/<slug>.json', () => {
  assert.equal(
    settingsPath('C:/data', 'repo', 'hello-world'),
    path.join('C:/data', 'repo', 'settings', 'hello-world.json')
  );
});

test('the settings file is written as JSON at the settings path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  const file = path.join(dir, 'repo', 'settings', 'hello-world.json');
  writeSettings(file, settingsContents());
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
});

test('the brief names the task, its branch and its worktree', () => {
  const text = brief({
    slug: 'hello-world',
    title: 'Hello World',
    branch: 'task/hello-world',
    worktree: 'C:/worktrees/repo/hello-world'
  });
  assert.match(text, /Hello World/);
  assert.match(text, /task\/hello-world/);
  assert.match(text, /C:\/worktrees\/repo\/hello-world/);
});

test('claude argv starts a session on agentaus with the settings and the bridge', () => {
  const argv = buildArgv({
    sessionId: 'abc-123',
    settings: 'C:/settings.json',
    brief: 'the brief',
    allowedTools: ['Bash(npm test:*)', 'Read']
  });
  assert.deepEqual(argv, [
    '-p',
    '--session-id',
    'abc-123',
    '--model',
    'agentaus',
    '--settings',
    'C:/settings.json',
    '--append-system-prompt',
    'the brief',
    '--permission-mode',
    'acceptEdits',
    '--allowedTools',
    'Bash(npm test:*)',
    '--allowedTools',
    'Read',
    '--output-format',
    'json'
  ]);
});

test('a later turn resumes the session', () => {
  const argv = buildArgv({ sessionId: 'abc-123', settings: 'C:/settings.json', brief: 'b', resume: true });
  assert.deepEqual(argv.slice(0, 3), ['-p', '--resume', 'abc-123']);
});

test('the spawned claude points ANTHROPIC_BASE_URL at the bridge', () => {
  assert.equal(buildEnv().ANTHROPIC_BASE_URL, 'http://127.0.0.1:8787');
});
