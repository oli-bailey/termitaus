// @ts-check

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
process.env.TERMITAUS_DIR = dir;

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
  fs.rmSync(dir, { recursive: true, force: true });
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
