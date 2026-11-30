// @ts-check

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
process.env.TERMITAUS_DIR = dir;

const { server, HOST } = require('../server.js');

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

test('diff of an unknown task is 404', async () => {
  const res = await get('/api/tasks/no-such-task/diff');
  assert.equal(res.status, 404);
});
