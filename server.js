// @ts-check

const http = require('node:http');
const path = require('node:path');

const { Store, StoreError } = require('./lib/store.js');

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 4100);
const store = new Store(path.basename(process.cwd()), process.env.TERMITAUS_DIR);

/**
 * @param {import('node:http').IncomingMessage} req
 * @returns {Promise<string>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    /** @type {string[]} */
    const chunks = [];
    req.on('data', (chunk) => {
      chunks.push(String(chunk));
    });
    req.on('end', () => {
      resolve(chunks.join(''));
    });
    req.on('error', reject);
  });
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} data
 */
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${HOST}`);
    if (req.method === 'GET' && url.pathname === '/api/tasks') {
      sendJson(res, 200, store.list());
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/tasks') {
      let input;
      try {
        input = JSON.parse(await readBody(req));
      } catch {
        sendJson(res, 400, { error: 'body must be JSON' });
        return;
      }
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        sendJson(res, 400, { error: 'body must be a JSON object' });
        return;
      }
      const title = typeof input.title === 'string' ? input.title : '';
      const prompt = typeof input.prompt === 'string' ? input.prompt : '';
      try {
        sendJson(res, 201, store.create({ title, prompt }));
      } catch (err) {
        if (err instanceof StoreError) {
          sendJson(res, err.code === 'duplicate-title' ? 409 : 400, { error: err.message });
          return;
        }
        throw err;
      }
      return;
    }
    sendJson(res, 404, { error: 'not found' });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: 'internal error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`termitaus listening on http://${HOST}:${PORT}`);
});
