// @ts-check

const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');

const { Store, StoreError } = require('./lib/store.js');
const git = require('./lib/git.js');
const agent = require('./lib/agent.js');
const rules = require('./lib/rules.js');

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 4100);
const dataDir = process.env.TERMITAUS_DIR || path.join(os.homedir(), '.termitaus');
const store = new Store(path.basename(process.cwd()), dataDir);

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
    const startMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/start$/);
    if (req.method === 'POST' && startMatch) {
      const slug = startMatch[1];
      const task = store.get(slug);
      if (task === null) {
        sendJson(res, 404, { error: 'no such task' });
        return;
      }
      if (task.status !== 'planned') {
        sendJson(res, 409, { error: 'task is not planned' });
        return;
      }
      const config = git.readRepoConfig(process.cwd());
      const branch = git.branchName(slug);
      const worktree = git.worktreePath(dataDir, store.repoName, slug);
      const sessionId = randomUUID();
      git.createBranchAndWorktree({ repoDir: process.cwd(), main: config.main || 'main', branch, worktree });
      const recordDir = path.join(worktree, 'notes', 'tasks', slug);
      fs.mkdirSync(recordDir, { recursive: true });
      fs.writeFileSync(path.join(recordDir, 'task.md'), git.taskMarkdown(task, branch));
      git.commitAll({ worktree, message: `task.md for ${slug}` });
      const settings = agent.settingsPath(dataDir, store.repoName, slug);
      agent.writeSettings(settings, agent.settingsContents());
      const argv = agent.buildArgv({
        sessionId,
        settings,
        brief: agent.brief({ slug, title: task.title, branch, worktree, rulesText: rules.rulesText() }),
        allowedTools: config.allowedTools || []
      });
      task.status = 'building';
      task.branch = branch;
      task.folder = worktree;
      task.sessionId = sessionId;
      task.startedAt = new Date().toISOString();
      store.save(task);
      sendJson(res, 200, { task });
      agent.run({ argv, env: agent.buildEnv({ repoName: store.repoName, slug, worktree, dataDir }), prompt: task.prompt, cwd: worktree }).catch((err) => {
        console.error(`agent turn for ${slug} failed`, err);
      });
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
