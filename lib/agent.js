// @ts-check

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/**
 * The bridge every spawned claude talks to.
 * @type {string}
 */
const BRIDGE_URL = 'http://127.0.0.1:8787';

/**
 * The settings file for a task's claude session.
 * @param {string} dataDir
 * @param {string} repoName
 * @param {string} slug
 * @returns {string}
 */
function settingsPath(dataDir, repoName, slug) {
  return path.join(dataDir, repoName, 'settings', `${slug}.json`);
}

/**
 * The contents of the settings file. The hooks go here.
 * @returns {object}
 */
function settingsContents() {
  return {};
}

/**
 * Write the settings file for a task.
 * @param {string} file
 * @param {object} contents
 */
function writeSettings(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(contents, null, 2)}\n`);
}

/**
 * The brief added to every agent's system prompt.
 * @param {{ slug: string, title: string, branch: string, worktree: string, rules?: string }} input
 * @returns {string}
 */
function brief({ slug, title, branch, worktree, rules = '' }) {
  const lines = [
    'You are one of several agents working on the same repository, each on its own task, branch and worktree.',
    `Your task is "${title}" (slug ${slug}).`,
    `Your branch is ${branch} and your worktree is ${worktree}.`,
    'Commit your work to your branch as you go.',
    `Keep notes/tasks/${slug}/log.md for what you did and notes/tasks/${slug}/decisions.md for the choices worth remembering, each with a short reason.`,
    `notes/tasks/${slug}/prompts.md is written for you; never edit it.`,
    "Run the repo's check before saying you are done."
  ];
  if (rules !== '') {
    lines.push(rules);
  }
  return lines.join('\n');
}

/**
 * The arguments for a claude -p process.
 * @param {{ sessionId: string, settings: string, brief: string, allowedTools?: string[], resume?: boolean }} input
 * @returns {string[]}
 */
function buildArgv({ sessionId, settings, brief, allowedTools = [], resume = false }) {
  const argv = ['-p'];
  argv.push(resume ? '--resume' : '--session-id', sessionId);
  argv.push('--model', 'agentaus');
  argv.push('--settings', settings);
  argv.push('--append-system-prompt', brief);
  argv.push('--permission-mode', 'acceptEdits');
  for (const tool of allowedTools) {
    argv.push('--allowedTools', tool);
  }
  argv.push('--output-format', 'json');
  return argv;
}

/**
 * The environment for a spawned claude process. The bridge URL has to be in the
 * process's environment; an env block in the worktree's settings was ignored.
 * @param {string} [bridgeUrl]
 * @returns {NodeJS.ProcessEnv}
 */
function buildEnv(bridgeUrl = BRIDGE_URL) {
  return { ...process.env, ANTHROPIC_BASE_URL: bridgeUrl };
}

/**
 * A spawned claude process with piped stdio, so stdout and stdin are present.
 * @typedef {{
 *   stdout: { on: (event: string, listener: (chunk: string | Buffer) => void) => unknown },
 *   stdin: { end: (data: string) => void },
 *   on: (event: string, listener: (...args: any[]) => void) => unknown
 * }} SpawnedProcess
 */

/**
 * Start a claude -p process with the prompt on stdin and return its reply.
 * @param {{ argv: string[], env: NodeJS.ProcessEnv, prompt: string, cwd: string, spawn?: (file: string, args: string[], options: object) => any }} input
 * @returns {Promise<{ result: string, permissionDenials: unknown[] }>}
 */
function run({ argv, env, prompt, cwd, spawn: spawnFn = spawn }) {
  return new Promise((resolve, reject) => {
    /** @type {SpawnedProcess} */
    const child = spawnFn('claude', argv, { cwd, env, stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`claude exited with status ${code}`));
        return;
      }
      try {
        const parsed = JSON.parse(out);
        resolve({
          result: typeof parsed.result === 'string' ? parsed.result : '',
          permissionDenials: Array.isArray(parsed.permission_denials) ? parsed.permission_denials : []
        });
      } catch (err) {
        reject(err);
      }
    });
    child.stdin.end(prompt);
  });
}

module.exports = {
  BRIDGE_URL,
  settingsPath,
  settingsContents,
  writeSettings,
  brief,
  buildArgv,
  buildEnv,
  run
};
