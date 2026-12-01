// @ts-check

const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const { Store, StoreError } = require('./lib/store.js');
const git = require('./lib/git.js');
const agent = require('./lib/agent.js');
const rules = require('./lib/rules.js');
const records = require('./lib/records.js');

/** @typedef {import('./lib/types.js').Task} Task */

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 4100);
const dataDir = process.env.TERMITAUS_DIR || path.join(os.homedir(), '.termitaus');
const store = new Store(path.basename(process.cwd()), dataDir);

/**
 * The activity for a task from its state file: the tool name first, so the board
 * can pick a loader. Null when the task has no state file.
 * @param {{ slug: string }} task
 * @returns {?string}
 */
function activityOf(task) {
  const file = path.join(dataDir, store.repoName, 'state', `${task.slug}.json`);
  let state;
  try {
    state = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
  if (state.working === false) {
    return null;
  }
  const doing = typeof state.doing === 'string' ? state.doing : '';
  if (doing.startsWith('running ')) {
    return doing.slice(8).replace(': ', ' ');
  }
  return 'thinking';
}

/**
 * Per-task chat state: whether a turn is running and the messages waiting.
 * @type {Map<string, { busy: boolean, queue: string[] }>}
 */
const chatStates = new Map();

/**
 * The chat state for a task, created on first use.
 * @param {string} slug
 * @returns {{ busy: boolean, queue: string[] }}
 */
function chatState(slug) {
  let state = chatStates.get(slug);
  if (state === undefined) {
    state = { busy: false, queue: [] };
    chatStates.set(slug, state);
  }
  return state;
}

/**
 * Run one turn of a task's agent with a chat message, resuming its session.
 * @param {Task} task
 * @param {string} text
 * @returns {Promise<unknown>}
 */
function runTurn(task, text) {
  const config = git.readRepoConfig(process.cwd());
  const settings = agent.settingsPath(dataDir, store.repoName, task.slug);
  const argv = agent.buildArgv({
    sessionId: task.sessionId ?? '',
    settings,
    brief: agent.brief({
      slug: task.slug,
      title: task.title,
      branch: task.branch ?? '',
      worktree: task.folder ?? '',
      rulesText: rules.rulesText()
    }),
    allowedTools: config.allowedTools || [],
    resume: true
  });
  return agent.run({
    argv,
    env: agent.buildEnv({ repoName: store.repoName, slug: task.slug, worktree: task.folder ?? '', dataDir }),
    prompt: text,
    cwd: task.folder ?? process.cwd()
  });
}

/**
 * Send a chat message to a task's agent. If a turn is already running the
 * message waits in the queue and is sent, one at a time, when the turn ends.
 * @param {{ task: Task, text: string, run?: (task: Task, text: string) => Promise<unknown> }} input
 * @returns {{ queued: boolean }}
 */
function sendMessage({ task, text, run = runTurn }) {
  const state = chatState(task.slug);
  state.queue.push(text);
  if (state.busy) {
    return { queued: true };
  }
  state.busy = true;
  pump(task, run);
  return { queued: false };
}

/**
 * Send the next queued message, one at a time, in order. When the queue is
 * empty the task is no longer busy.
 * @param {Task} task
 * @param {(task: Task, text: string) => Promise<unknown>} run
 */
function pump(task, run) {
  const state = chatState(task.slug);
  const text = state.queue.shift();
  if (text === undefined) {
    state.busy = false;
    return;
  }
  run(task, text)
    .catch((err) => {
      console.error(`agent turn for ${task.slug} failed`, err);
    })
    .finally(() => {
      pump(task, run);
    });
}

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

/**
 * Run the repo check in the worktree with the async spawn, so the server keeps
 * serving while the check runs. Kills the check after 10 minutes and reports
 * the timeout as a failure.
 * @param {string} command
 * @param {string} cwd
 * @returns {Promise<{ status: ?number, output: string }>}
 */
function runCheck(command, cwd) {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true });
    let out = '';
    let timedOut = false;
    child.stdout?.on('data', (chunk) => {
      out += String(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      out += String(chunk);
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 600000);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ status: 1, output: `${out}${err instanceof Error ? err.message : String(err)}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ status: timedOut ? 1 : code, output: timedOut ? `${out}timed out after 10 minutes` : out });
    });
  });
}

const PUBLIC_DIR = path.join(__dirname, 'public');

/**
 * Content types for public files, by extension.
 * @type {Record<string, string>}
 */
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8'
};

/**
 * Serve a file from public/ with the right content type.
 * @param {import('node:http').ServerResponse} res
 * @param {string} name
 */
function servePublic(res, name) {
  const file = path.join(PUBLIC_DIR, name);
  try {
    const data = fs.readFileSync(file);
    res.writeHead(200, {
      'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
      'content-length': data.length
    });
    res.end(data);
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') {
      sendJson(res, 404, { error: 'not found' });
      return;
    }
    throw err;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${HOST}`);
    if (req.method === 'GET' && url.pathname === '/api/tasks') {
      const tasks = store.list().map((task) => {
        const activity = activityOf(task);
        return activity === null ? task : { ...task, activity };
      });
      sendJson(res, 200, tasks);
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
      const state = chatState(slug);
      state.busy = true;
      agent.run({ argv, env: agent.buildEnv({ repoName: store.repoName, slug, worktree, dataDir }), prompt: task.prompt, cwd: worktree })
        .catch((err) => {
          console.error(`agent turn for ${slug} failed`, err);
        })
        .finally(() => {
          pump(task, runTurn);
        });
      return;
    }
    const chatMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/chat$/);
    if (chatMatch) {
      const slug = chatMatch[1];
      const task = store.get(slug);
      if (task === null) {
        sendJson(res, 404, { error: 'no such task' });
        return;
      }
      if (req.method === 'GET') {
        const state = chatState(slug);
        const messages = task.sessionId === null
          ? []
          : agent.readTranscript({ worktree: task.folder ?? '', sessionId: task.sessionId });
        sendJson(res, 200, { messages, busy: state.busy, queued: state.queue });
        return;
      }
      if (req.method === 'POST') {
        if (task.sessionId === null) {
          sendJson(res, 409, { error: 'task has not started' });
          return;
        }
        let input;
        try {
          input = JSON.parse(await readBody(req));
        } catch {
          sendJson(res, 400, { error: 'body must be JSON' });
          return;
        }
        const text = typeof input === 'object' && input !== null && typeof input.text === 'string' ? input.text : '';
        if (text.trim() === '') {
          sendJson(res, 400, { error: 'text is required' });
          return;
        }
        sendJson(res, 200, sendMessage({ task, text }));
        return;
      }
    }
    const taskMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)$/);
    if (req.method === 'PATCH' && taskMatch) {
      const slug = taskMatch[1];
      const task = store.get(slug);
      if (task === null) {
        sendJson(res, 404, { error: 'no such task' });
        return;
      }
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
      const title = typeof input.title === 'string' ? input.title : undefined;
      const prompt = typeof input.prompt === 'string' ? input.prompt : undefined;
      try {
        sendJson(res, 200, store.update(slug, { title, prompt }));
      } catch (err) {
        if (err instanceof StoreError) {
          sendJson(res, 409, { error: err.message });
          return;
        }
        throw err;
      }
      return;
    }
    if (req.method === 'DELETE' && taskMatch) {
      const slug = taskMatch[1];
      const task = store.get(slug);
      if (task === null) {
        sendJson(res, 404, { error: 'no such task' });
        return;
      }
      try {
        sendJson(res, 200, store.remove(slug));
      } catch (err) {
        if (err instanceof StoreError) {
          sendJson(res, 409, { error: err.message });
          return;
        }
        throw err;
      }
      return;
    }
    const diffMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/diff$/);
    if (req.method === 'GET' && diffMatch) {
      const task = store.get(diffMatch[1]);
      if (task === null) {
        sendJson(res, 404, { error: 'no such task' });
        return;
      }
      if (task.branch === null) {
        sendJson(res, 200, { files: [], patch: '' });
        return;
      }
      const config = git.readRepoConfig(process.cwd());
      sendJson(res, 200, git.diff({ repoDir: process.cwd(), main: config.main || 'main', branch: task.branch }));
      return;
    }
    const recordsMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/records(?:\/(.+))?$/);
    if (req.method === 'GET' && recordsMatch) {
      const slug = recordsMatch[1];
      const file = recordsMatch[2];
      const task = store.get(slug);
      if (task === null) {
        sendJson(res, 404, { error: 'no such task' });
        return;
      }
      if (file === undefined) {
        sendJson(res, 200, records.readRecords({ worktree: task.folder ?? '', slug }));
        return;
      }
      if (!['log.md', 'decisions.md', 'prompts.md', 'task.md'].includes(file)) {
        sendJson(res, 404, { error: 'not found' });
        return;
      }
      const text = records.readRecordFile({ worktree: task.folder ?? '', slug, file });
      if (text === null) {
        sendJson(res, 404, { error: 'not found' });
        return;
      }
      res.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'content-length': Buffer.byteLength(text)
      });
      res.end(text);
      return;
    }
    const mergeMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/merge$/);
    if (req.method === 'POST' && mergeMatch) {
      const slug = mergeMatch[1];
      const task = store.get(slug);
      if (task === null) {
        sendJson(res, 404, { error: 'no such task' });
        return;
      }
      if (task.status !== 'building') {
        sendJson(res, 409, { error: 'task is not building' });
        return;
      }
      if (chatState(slug).busy) {
        sendJson(res, 409, { error: 'agent is busy' });
        return;
      }
      const config = git.readRepoConfig(process.cwd());
      const mainBranch = config.main || 'main';
      const current = git.currentBranch({ repoDir: process.cwd() });
      if (current !== mainBranch) {
        sendJson(res, 409, { error: `main is on ${current}, not ${mainBranch}` });
        return;
      }
      if (!git.isClean({ repoDir: process.cwd() })) {
        sendJson(res, 409, { error: 'main has uncommitted changes' });
        return;
      }
      const worktree = task.folder ?? '';
      const check = config.check;
      if (typeof check === 'string' && check.trim() !== '') {
        const result = await runCheck(check, worktree);
        const output = `${result.output ?? ''}`.slice(-4000);
        if (result.status !== 0) {
          sendJson(res, 200, {
            merged: false,
            reason: 'check',
            output,
            draft: `The check failed. Fix it and commit, then tell me when it's ready.\n\n\`\`\`\n${output}\n\`\`\``
          });
          return;
        }
      }
      git.commitRecords({ worktree, slug });
      const merged = git.mergeBranch({
        repoDir: process.cwd(),
        branch: git.branchName(slug),
        message: `Merge task/${slug}: ${task.title}`
      });
      if (!merged.ok) {
        const list = merged.conflicts.map((file) => `- ${file}`).join('\n');
        sendJson(res, 200, {
          merged: false,
          reason: 'conflict',
          files: merged.conflicts,
          draft: `Merging into main conflicts in these files:\n${list}\n\nMerge main into your branch, resolve the conflicts, run the check, and commit.`
        });
        return;
      }
      task.status = 'merged';
      task.mergedAt = new Date().toISOString();
      store.save(task);
      sendJson(res, 200, { merged: true, commit: git.shortHead({ repoDir: process.cwd() }) });
      return;
    }
    if (req.method === 'GET') {
      const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      servePublic(res, name);
      return;
    }
    sendJson(res, 404, { error: 'not found' });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: 'internal error' });
  }
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`termitaus listening on http://${HOST}:${PORT}`);
  });
}

module.exports = { server, HOST, PORT, sendMessage, chatState };
