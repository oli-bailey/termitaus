// @ts-check

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');

const { settingsPath, settingsContents, writeSettings, brief, buildArgv, buildEnv, run, transcriptPath, readTranscript } = require('../lib/agent.js');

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

test('the settings file wires hook.js into every session event with a 10 second timeout', () => {
  const contents = settingsContents();
  const events = ['SessionStart', 'UserPromptSubmit', 'Stop', 'StopFailure', 'SessionEnd'];
  for (const event of events) {
    const group = contents.hooks[event][0];
    assert.equal(group.matcher, undefined);
    assert.equal(group.hooks.length, 1);
    const hook = group.hooks[0];
    assert.equal(hook.type, 'command');
    assert.match(hook.command, /^node ".*\/hook\.js"$/);
    assert.ok(!hook.command.includes('\\'));
    assert.equal(hook.timeout, 10);
  }
  const preToolUse = contents.hooks.PreToolUse[0];
  assert.equal(preToolUse.matcher, '.*');
  assert.equal(preToolUse.hooks.length, 1);
  const hook = preToolUse.hooks[0];
  assert.equal(hook.type, 'command');
  assert.match(hook.command, /^node ".*\/hook\.js"$/);
  assert.ok(!hook.command.includes('\\'));
  assert.equal(hook.timeout, 10);
});

test('the hook command denies a git push when run as Claude Code runs it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  const worktree = path.join(dir, 'worktree');
  fs.mkdirSync(worktree, { recursive: true });
  const command = settingsContents().hooks.PreToolUse[0].hooks[0].command;
  const result = spawnSync(command, {
    shell: true,
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'git status && git push' },
      cwd: worktree
    }),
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
  assert.match(result.stdout, /"permissionDecision":"deny"/);
  assert.match(result.stdout, /Push, or use `gh`\./);
});

test('the settings file is written as JSON at the settings path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  const file = path.join(dir, 'repo', 'settings', 'hello-world.json');
  writeSettings(file, settingsContents());
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).hooks);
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

test('the brief ends with the rules from lib/rules.js', () => {
  const text = brief({
    slug: 'hello-world',
    title: 'Hello World',
    branch: 'task/hello-world',
    worktree: 'C:/worktrees/repo/hello-world'
  });
  assert.match(text, /You may not:/);
  assert.match(text, /Push, or use `gh`/);
  assert.match(text, /Write outside its worktree/);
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
    'Bash(git add:*)',
    '--allowedTools',
    'PowerShell(git add:*)',
    '--allowedTools',
    'Bash(git commit:*)',
    '--allowedTools',
    'PowerShell(git commit:*)',
    '--allowedTools',
    'Bash(git status:*)',
    '--allowedTools',
    'PowerShell(git status:*)',
    '--allowedTools',
    'Bash(git diff:*)',
    '--allowedTools',
    'PowerShell(git diff:*)',
    '--allowedTools',
    'Bash(git log:*)',
    '--allowedTools',
    'PowerShell(git log:*)',
    '--allowedTools',
    'Bash(npm test:*)',
    '--allowedTools',
    'Read',
    '--output-format',
    'json'
  ]);
});

test('buildArgv always allows the git tools and dedupes the repo tools', () => {
  const plain = buildArgv({ sessionId: 'abc-123', settings: 'C:/settings.json', brief: 'b' });
  const plainTools = plain.filter((arg, i) => plain[i - 1] === '--allowedTools');
  assert.ok(plainTools.includes('Bash(git commit:*)'));
  assert.ok(plainTools.includes('PowerShell(git commit:*)'));
  const repo = buildArgv({ sessionId: 'abc-123', settings: 'C:/settings.json', brief: 'b', allowedTools: ['Bash(git commit:*)'] });
  const repoTools = repo.filter((arg, i) => repo[i - 1] === '--allowedTools');
  assert.equal(repoTools.filter((t) => t === 'Bash(git commit:*)').length, 1);
});

test('a later turn resumes the session', () => {
  const argv = buildArgv({ sessionId: 'abc-123', settings: 'C:/settings.json', brief: 'b', resume: true });
  assert.deepEqual(argv.slice(0, 3), ['-p', '--resume', 'abc-123']);
});

test('the spawned claude points ANTHROPIC_BASE_URL at the bridge and names the task', () => {
  const env = buildEnv({ repoName: 'repo', slug: 'hello-world', worktree: 'C:/worktrees/repo/hello-world', dataDir: 'C:/data' });
  assert.equal(env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:8787');
  assert.equal(env.TERMITAUS_REPO, 'repo');
  assert.equal(env.TERMITAUS_TASK, 'hello-world');
  assert.equal(env.TERMITAUS_WORKTREE, 'C:/worktrees/repo/hello-world');
  assert.equal(env.TERMITAUS_DIR, 'C:/data');
});

test('the spawned claude env allows the agentaus model and sets the context window', () => {
  const previous = process.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS;
  delete process.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS;
  try {
    const env = buildEnv({});
    assert.equal(env.ANTHROPIC_CUSTOM_MODEL_OPTION, 'agentaus');
    assert.equal(env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, '131072');
  } finally {
    if (previous !== undefined) {
      process.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS = previous;
    }
  }
});

test('run spawns claude in the task worktree', async () => {
  /** @type {any} */
  const captured = {};
  const replyPromise = run({
    argv: ['-p', '--session-id', 'abc-123'],
    env: {},
    prompt: 'hi',
    cwd: 'C:/worktrees/repo/hello-world',
    spawn: (command, argv, options) => {
      captured.command = command;
      captured.argv = argv;
      captured.options = options;
      /** @type {any} */
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stdin = { end: () => {} };
      captured.child = child;
      return child;
    }
  });
  captured.child.stdout.emit('data', '{"result":"done","permission_denials":[]}');
  captured.child.emit('close', 0);
  const reply = await replyPromise;
  assert.equal(captured.command, 'claude');
  assert.equal(captured.options.cwd, 'C:/worktrees/repo/hello-world');
  assert.deepEqual(captured.argv, ['-p', '--session-id', 'abc-123']);
  assert.deepEqual(reply, { result: 'done', permissionDenials: [] });
});

test('the brief names both record files and says to update them before every commit', () => {
  const text = brief({
    slug: 'hello-world',
    title: 'Hello World',
    branch: 'task/hello-world',
    worktree: 'C:/worktrees/repo/hello-world'
  });
  assert.match(text, /log\.md/);
  assert.match(text, /decisions\.md/);
  assert.match(text, /update them before every commit/);
  assert.match(text, /notes\/tasks\/hello-world\/prompts\.md/);
});

test('the transcript reads user and agent text, skipping meta, reminders and tools', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  const worktree = path.join(dir, 'worktree');
  const file = transcriptPath({ worktree, sessionId: 'abc-123', claudeDir: dir });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    [
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'hello there' }, timestamp: '2026-11-30T10:00:00.000Z' }),
      JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '<system-reminder>You are a helpful assistant.</system-reminder>' }] }, timestamp: '2026-11-30T10:00:01.000Z' }),
      JSON.stringify({ type: 'user', isMeta: true, message: { role: 'user', content: 'meta text' }, timestamp: '2026-11-30T10:00:02.000Z' }),
      JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Hi! How can I help?' }] }, timestamp: '2026-11-30T10:00:03.000Z' }),
      JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: '1', name: 'Bash', input: { command: 'ls' } }] }, timestamp: '2026-11-30T10:00:04.000Z' }),
      JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: '1', content: 'file.txt' }] }, timestamp: '2026-11-30T10:00:05.000Z' })
    ].join('\n')
  );
  const messages = readTranscript({ worktree, sessionId: 'abc-123', claudeDir: dir });
  assert.deepEqual(messages, [
    { role: 'user', text: 'hello there', at: '2026-11-30T10:00:00.000Z' },
    { role: 'agent', text: 'Hi! How can I help?', at: '2026-11-30T10:00:03.000Z' }
  ]);
});
