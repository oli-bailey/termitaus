// @ts-check

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');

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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-repo-'));
process.env.TERMITAUS_DIR = dir;
process.chdir(repoDir);
git(repoDir, ['init', '-b', 'main', '-q']);
git(repoDir, ['config', 'user.name', 'Test']);
git(repoDir, ['config', 'user.email', 'test@example.com']);
git(repoDir, ['config', 'core.autocrlf', 'false']);
fs.writeFileSync(path.join(repoDir, 'base.txt'), 'base\n');
fs.writeFileSync(path.join(repoDir, 'code.txt'), 'base\n');
fs.writeFileSync(path.join(repoDir, 'termitaus.json'), JSON.stringify({ main: 'main' }));
git(repoDir, ['add', '-A']);
git(repoDir, ['commit', '-q', '-m', 'base']);

const { server, HOST, sendMessage, chatState } = require('../server.js');

/** @type {number} */
let port = 0;

/**
 * Start the server on a spare port.
 * @returns {Promise<void>}
 */
function startServer() {
  return new Promise((resolve, reject) => {
    server.listen(0, HOST, () => {
      const address = server.address();
      if (typeof address === 'string' || address === null) {
        reject(new Error('server did not start'));
        return;
      }
      port = address.port;
      resolve();
    });
  });
}

before(startServer);

after(() => {
  server.close();
  process.chdir(os.tmpdir());
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(repoDir, { recursive: true, force: true });
});

/**
 * GET a path on the test server.
 * @param {string} urlPath
 * @returns {Promise<{ status: number, type: string, body: string }>}
 */
function get(urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: HOST, port, path: urlPath }, (res) => {
      /** @type {string[]} */
      const chunks = [];
      res.on('data', (chunk) => {
        chunks.push(String(chunk));
      });
      res.on('end', () => {
        const type = res.headers['content-type'];
        resolve({
          status: res.statusCode ?? 0,
          type: typeof type === 'string' ? type : '',
          body: chunks.join('')
        });
      });
    });
    req.on('error', reject);
  });
}

/**
 * Send a JSON request to a path on the test server.
 * @param {string} method
 * @param {string} urlPath
 * @param {object} [body]
 * @returns {Promise<{ status: number, type: string, body: string }>}
 */
function request(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? '' : JSON.stringify(body);
    const req = http.request(
      {
        host: HOST,
        port,
        path: urlPath,
        method,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(data)
        }
      },
      (res) => {
        /** @type {string[]} */
        const chunks = [];
        res.on('data', (chunk) => {
          chunks.push(String(chunk));
        });
        res.on('end', () => {
          const type = res.headers['content-type'];
          resolve({
            status: res.statusCode ?? 0,
            type: typeof type === 'string' ? type : '',
            body: chunks.join('')
          });
        });
      }
    );
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

/**
 * POST JSON to a path on the test server.
 * @param {string} urlPath
 * @param {object} body
 * @returns {Promise<{ status: number, type: string, body: string }>}
 */
function post(urlPath, body) {
  return request('POST', urlPath, body);
}

test('serves the board at /', async () => {
  const res = await get('/');
  assert.equal(res.status, 200);
  assert.match(res.type, /^text\/html/);
  assert.match(res.body, /<title>/);
});

test('serves app.js as JavaScript', async () => {
  const res = await get('/app.js');
  assert.equal(res.status, 200);
  assert.match(res.type, /^text\/javascript/);
  assert.match(res.body, /fetch/);
});

test('reports the activity from a task state file', async () => {
  const created = await post('/api/tasks', { title: 'Activity task', prompt: 'Run the tests' });
  assert.equal(created.status, 201);
  const task = JSON.parse(created.body);
  const stateDir = path.join(dir, path.basename(process.cwd()), 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(
    path.join(stateDir, `${task.slug}.json`),
    JSON.stringify({
      updatedAt: new Date().toISOString(),
      working: true,
      doing: 'running Bash: npm test'
    })
  );
  const res = await get('/api/tasks');
  assert.equal(res.status, 200);
  /** @type {{ slug: string, activity?: string }[]} */
  const tasks = JSON.parse(res.body);
  const found = tasks.find((t) => t.slug === task.slug);
  if (found === undefined) {
    assert.fail('task not in the list');
  }
  assert.equal(found.activity, 'Bash npm test');
});

test('leaves activity out when the state file is not working', async () => {
  const created = await post('/api/tasks', { title: 'Done task', prompt: 'Run the tests' });
  assert.equal(created.status, 201);
  const task = JSON.parse(created.body);
  const stateDir = path.join(dir, path.basename(process.cwd()), 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(
    path.join(stateDir, `${task.slug}.json`),
    JSON.stringify({
      updatedAt: new Date().toISOString(),
      working: false,
      doing: 'session ended'
    })
  );
  const res = await get('/api/tasks');
  assert.equal(res.status, 200);
  /** @type {{ slug: string, activity?: string }[]} */
  const tasks = JSON.parse(res.body);
  const found = tasks.find((t) => t.slug === task.slug);
  if (found === undefined) {
    assert.fail('task not in the list');
  }
  assert.equal('activity' in found, false);
});

test('diff of an unknown task is 404', async () => {
  const res = await get('/api/tasks/no-such-task/diff');
  assert.equal(res.status, 404);
});

test('records of an unknown task is 404', async () => {
  const res = await get('/api/tasks/no-such-task/records');
  assert.equal(res.status, 404);
});

test('records of a planned task are empty and a single file is 404', async () => {
  const created = await post('/api/tasks', { title: 'Planned records', prompt: 'p' });
  const task = JSON.parse(created.body);
  const pair = await get(`/api/tasks/${task.slug}/records`);
  assert.equal(pair.status, 200);
  assert.deepEqual(JSON.parse(pair.body), { log: '', decisions: '' });
  const one = await get(`/api/tasks/${task.slug}/records/log.md`);
  assert.equal(one.status, 404);
});

test('records serve the task files as markdown', async () => {
  const { slug, worktree } = await makeBuildingTask('Records files');
  fs.mkdirSync(path.join(worktree, 'notes', 'tasks', slug), { recursive: true });
  fs.writeFileSync(path.join(worktree, 'notes', 'tasks', slug, 'log.md'), '# Log\n\ndid the work\n');
  fs.writeFileSync(path.join(worktree, 'notes', 'tasks', slug, 'decisions.md'), 'chose X\n');
  const pair = await get(`/api/tasks/${slug}/records`);
  assert.equal(pair.status, 200);
  assert.deepEqual(JSON.parse(pair.body), { log: '# Log\n\ndid the work\n', decisions: 'chose X\n' });
  const one = await get(`/api/tasks/${slug}/records/log.md`);
  assert.equal(one.status, 200);
  assert.match(one.type, /^text\/markdown/);
  assert.equal(one.body, '# Log\n\ndid the work\n');
});

test('a missing or disallowed record file is 404', async () => {
  const { slug, worktree } = await makeBuildingTask('Records missing');
  fs.mkdirSync(path.join(worktree, 'notes', 'tasks', slug), { recursive: true });
  const missing = await get(`/api/tasks/${slug}/records/prompts.md`);
  assert.equal(missing.status, 404);
  const escape = await get(`/api/tasks/${slug}/records/../../package.json`);
  assert.equal(escape.status, 404);
});

test('chat messages queue one at a time, in order', async () => {
  /** @type {string[]} */
  const order = [];
  /**
   * @type {(task: import('../lib/types.js').Task, text: string) => Promise<void>}
   */
  const run = async (task, text) => {
    order.push(`start ${text}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
    order.push(`end ${text}`);
  };
  /** @type {any} */
  const task = { slug: 'queue-test' };
  assert.deepEqual(sendMessage({ task, text: 'one', run }), { queued: false });
  assert.deepEqual(sendMessage({ task, text: 'two', run }), { queued: true });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(order, ['start one', 'end one', 'start two', 'end two']);
});

test('GET chat returns queued messages as a list', async () => {
  const created = await post('/api/tasks', { title: 'Queued chat', prompt: 'p' });
  const task = JSON.parse(created.body);
  const state = chatState(task.slug);
  state.busy = true;
  sendMessage({ task, text: 'first', run: async () => {} });
  sendMessage({ task, text: 'second', run: async () => {} });
  const res = await get(`/api/tasks/${task.slug}/chat`);
  assert.equal(res.status, 200);
  const data = JSON.parse(res.body);
  assert.deepEqual(data.queued, ['first', 'second']);
});

test('PATCH updates a planned task', async () => {
  const created = await post('/api/tasks', { title: 'Patch me', prompt: 'original prompt' });
  const task = JSON.parse(created.body);
  const res = await request('PATCH', `/api/tasks/${task.slug}`, { title: 'Patched', prompt: 'new prompt' });
  assert.equal(res.status, 200);
  const updated = JSON.parse(res.body);
  assert.equal(updated.title, 'Patched');
  assert.equal(updated.prompt, 'new prompt');
});

test('PATCH can update just the title', async () => {
  const created = await post('/api/tasks', { title: 'Partial patch', prompt: 'keep this prompt' });
  const task = JSON.parse(created.body);
  const res = await request('PATCH', `/api/tasks/${task.slug}`, { title: 'Renamed' });
  assert.equal(res.status, 200);
  const updated = JSON.parse(res.body);
  assert.equal(updated.title, 'Renamed');
  assert.equal(updated.prompt, 'keep this prompt');
});

test('DELETE marks a planned task deleted', async () => {
  const created = await post('/api/tasks', { title: 'Delete me', prompt: 'p' });
  const task = JSON.parse(created.body);
  const res = await request('DELETE', `/api/tasks/${task.slug}`);
  assert.equal(res.status, 200);
  const deleted = JSON.parse(res.body);
  assert.equal(deleted.status, 'deleted');
  assert.ok(typeof deleted.deletedAt === 'string' && deleted.deletedAt !== '');
});

test('PATCH of a task that is not planned is 409', async () => {
  const created = await post('/api/tasks', { title: 'Running task', prompt: 'p' });
  const task = JSON.parse(created.body);
  const tasksFile = path.join(dir, path.basename(process.cwd()), 'tasks.json');
  /** @type {{ slug: string, status: string }[]} */
  const tasks = JSON.parse(fs.readFileSync(tasksFile, 'utf8'));
  const found = tasks.find((t) => t.slug === task.slug);
  if (found === undefined) {
    assert.fail('task not in the store file');
  }
  found.status = 'building';
  fs.writeFileSync(tasksFile, JSON.stringify(tasks));
  const res = await request('PATCH', `/api/tasks/${task.slug}`, { title: 'New', prompt: 'new' });
  assert.equal(res.status, 409);
});

test('DELETE of a task that is not planned is 409', async () => {
  const created = await post('/api/tasks', { title: 'Running task 2', prompt: 'p' });
  const task = JSON.parse(created.body);
  const tasksFile = path.join(dir, path.basename(process.cwd()), 'tasks.json');
  /** @type {{ slug: string, status: string }[]} */
  const tasks = JSON.parse(fs.readFileSync(tasksFile, 'utf8'));
  const found = tasks.find((t) => t.slug === task.slug);
  if (found === undefined) {
    assert.fail('task not in the store file');
  }
  found.status = 'building';
  fs.writeFileSync(tasksFile, JSON.stringify(tasks));
  const res = await request('DELETE', `/api/tasks/${task.slug}`);
  assert.equal(res.status, 409);
});

/**
 * Create a task, mark it building and give it a worktree on task/<slug> from main.
 * @param {string} title
 * @returns {Promise<{ slug: string, worktree: string }>}
 */
async function makeBuildingTask(title) {
  const created = await post('/api/tasks', { title, prompt: 'p' });
  assert.equal(created.status, 201);
  const task = JSON.parse(created.body);
  const worktree = path.join(dir, 'worktrees', path.basename(repoDir), task.slug);
  git(repoDir, ['worktree', 'add', '-b', `task/${task.slug}`, worktree, 'main']);
  const tasksFile = path.join(dir, path.basename(repoDir), 'tasks.json');
  /** @type {{ slug: string, status: string, branch: ?string, folder: ?string }[]} */
  const tasks = JSON.parse(fs.readFileSync(tasksFile, 'utf8'));
  const found = tasks.find((t) => t.slug === task.slug);
  if (found === undefined) {
    assert.fail('task not in the store file');
  }
  found.status = 'building';
  found.branch = `task/${task.slug}`;
  found.folder = worktree;
  fs.writeFileSync(tasksFile, JSON.stringify(tasks));
  return { slug: task.slug, worktree };
}

/**
 * Put main back to a known clean state for a merge test.
 */
function resetMain() {
  fs.writeFileSync(path.join(repoDir, 'code.txt'), 'base\n');
  git(repoDir, ['add', '--', 'code.txt']);
  if (git(repoDir, ['diff', '--cached', '--name-only']).trim() !== '') {
    git(repoDir, ['commit', '-q', '-m', 'reset']);
  }
}

/**
 * Write the repo config and commit it so main stays clean.
 * @param {object} config
 */
function writeConfig(config) {
  fs.writeFileSync(path.join(repoDir, 'termitaus.json'), JSON.stringify(config));
  git(repoDir, ['add', '--', 'termitaus.json']);
  if (git(repoDir, ['diff', '--cached', '--name-only']).trim() !== '') {
    git(repoDir, ['commit', '-q', '-m', 'config']);
  }
}

test('a passing check merges and the task records are on main', async () => {
  resetMain();
  writeConfig({ main: 'main', check: 'node -e "process.exit(0)"' });
  const { slug, worktree } = await makeBuildingTask('Merge passes');
  fs.mkdirSync(path.join(worktree, 'notes', 'tasks', slug), { recursive: true });
  fs.writeFileSync(path.join(worktree, 'notes', 'tasks', slug, 'log.md'), 'did the work\n');
  fs.writeFileSync(path.join(worktree, 'code.txt'), 'branch\n');
  git(worktree, ['add', '--', 'code.txt']);
  git(worktree, ['commit', '-q', '-m', 'branch change']);
  const res = await post(`/api/tasks/${slug}/merge`, {});
  assert.equal(res.status, 200);
  const data = JSON.parse(res.body);
  assert.equal(data.merged, true);
  assert.match(data.commit, /^[0-9a-f]{6,}$/);
  assert.match(git(repoDir, ['show', `main:notes/tasks/${slug}/log.md`]), /did the work/);
  assert.equal(fs.readFileSync(path.join(repoDir, 'code.txt'), 'utf8'), 'branch\n');
  const tasksFile = path.join(dir, path.basename(repoDir), 'tasks.json');
  /** @type {{ slug: string, status: string, mergedAt: ?string }[]} */
  const tasks = JSON.parse(fs.readFileSync(tasksFile, 'utf8'));
  const found = tasks.find((t) => t.slug === slug);
  assert.equal(found?.status, 'merged');
  assert.ok(typeof found?.mergedAt === 'string' && found.mergedAt !== '');
});

test('a failing check does not merge and the draft holds the output', async () => {
  resetMain();
  writeConfig({ main: 'main', check: 'node -e "console.error(\'boom\'); process.exit(1)"' });
  const { slug, worktree } = await makeBuildingTask('Merge fails');
  fs.writeFileSync(path.join(worktree, 'code.txt'), 'branch\n');
  git(worktree, ['add', '-A']);
  git(worktree, ['commit', '-q', '-m', 'branch change']);
  const res = await post(`/api/tasks/${slug}/merge`, {});
  assert.equal(res.status, 200);
  const data = JSON.parse(res.body);
  assert.equal(data.merged, false);
  assert.equal(data.reason, 'check');
  assert.match(data.output, /boom/);
  assert.match(data.draft, /^The check failed\. Fix it and commit, then tell me when it's ready\./);
  assert.match(data.draft, /boom/);
  assert.match(data.draft, /```/);
  assert.equal(fs.readFileSync(path.join(repoDir, 'code.txt'), 'utf8'), 'base\n');
});

test('a conflict leaves main unchanged with no merge in progress and lists the file', async () => {
  resetMain();
  writeConfig({ main: 'main' });
  const { slug, worktree } = await makeBuildingTask('Merge conflicts');
  fs.writeFileSync(path.join(repoDir, 'code.txt'), 'main two\n');
  git(repoDir, ['add', '-A']);
  git(repoDir, ['commit', '-q', '-m', 'main change']);
  fs.writeFileSync(path.join(worktree, 'code.txt'), 'branch\n');
  git(worktree, ['add', '-A']);
  git(worktree, ['commit', '-q', '-m', 'branch change']);
  const res = await post(`/api/tasks/${slug}/merge`, {});
  assert.equal(res.status, 200);
  const data = JSON.parse(res.body);
  assert.equal(data.merged, false);
  assert.equal(data.reason, 'conflict');
  assert.deepEqual(data.files, ['code.txt']);
  assert.match(data.draft, /^Merging into main conflicts in these files:\n- code\.txt/);
  assert.match(data.draft, /Merge main into your branch, resolve the conflicts, run the check, and commit\./);
  assert.equal(fs.readFileSync(path.join(repoDir, 'code.txt'), 'utf8'), 'main two\n');
  const mergeHead = spawnSync('git', ['rev-parse', '--verify', '-q', 'MERGE_HEAD'], { cwd: repoDir, encoding: 'utf8' });
  assert.notEqual(mergeHead.status, 0);
});

test('a dirty main is refused with 409', async () => {
  resetMain();
  writeConfig({ main: 'main' });
  const { slug } = await makeBuildingTask('Merge dirty');
  fs.writeFileSync(path.join(repoDir, 'code.txt'), 'dirty\n');
  const res = await post(`/api/tasks/${slug}/merge`, {});
  assert.equal(res.status, 409);
  assert.match(JSON.parse(res.body).error, /uncommitted/);
  git(repoDir, ['checkout', '-q', '--', 'code.txt']);
});

test('a main checkout on another branch is refused with 409', async () => {
  resetMain();
  writeConfig({ main: 'main' });
  const { slug } = await makeBuildingTask('Merge branch');
  git(repoDir, ['checkout', '-q', '-b', 'other']);
  const res = await post(`/api/tasks/${slug}/merge`, {});
  assert.equal(res.status, 409);
  assert.match(JSON.parse(res.body).error, /other/);
  git(repoDir, ['checkout', '-q', 'main']);
});
