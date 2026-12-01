// @ts-check

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const rules = require('./rules.js');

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
 * The contents of the settings file: a hook on every session event that runs
 * hook.js with a 10 second timeout.
 * @param {string} [hookPath] absolute path to hook.js
 * @returns {{ hooks: { [event: string]: any } }}
 */
function settingsContents(hookPath = path.join(__dirname, '..', 'hook.js')) {
  const command = `node "${hookPath.replace(/\\/g, '/')}"`;
  const hook = { type: 'command', command, timeout: 10 };
  return {
    hooks: {
      SessionStart: [{ hooks: [hook] }],
      UserPromptSubmit: [{ hooks: [hook] }],
      PreToolUse: [{ matcher: '.*', hooks: [hook] }],
      Stop: [{ hooks: [hook] }],
      StopFailure: [{ hooks: [hook] }],
      SessionEnd: [{ hooks: [hook] }]
    }
  };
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
 * @param {{ slug: string, title: string, branch: string, worktree: string, rulesText?: string }} input
 * @returns {string}
 */
function brief({ slug, title, branch, worktree, rulesText = rules.rulesText() }) {
  const lines = [
    'You are one of several agents working on the same repository, each on its own task, branch and worktree.',
    `Your task is "${title}" (slug ${slug}).`,
    `Your branch is ${branch} and your worktree is ${worktree}.`,
    'Commit your work to your branch as you go.',
    `Keep two record files in notes/tasks/${slug}/ and update them before every commit, so they go in with the code they explain.`,
    `log.md is what you did, in order. Add a "## <date and time>" heading for each stretch of work, then short bullets: what you changed and where, commands you ran and what they showed, and anything left to do. Create it on your first commit.`,
    `decisions.md is only for choices someone reading the code later would want explained: an approach, a design, a library, something you tried and dropped. Give each a "## <the decision>" heading, then why, and what you chose against. Don't repeat the log there. If you decided nothing worth explaining, leave it alone.`,
    `notes/tasks/${slug}/prompts.md is written for you; never edit it.`,
    "Run the repo's check before saying you are done."
  ];
  if (rulesText !== '') {
    lines.push(rulesText);
  }
  return lines.join('\n');
}

/**
 * The git tools every agent may use, as Bash and PowerShell twins, so agents can
 * commit their work even when the repo's termitaus.json lists no allowedTools.
 * @type {string[]}
 */
const GIT_TOOLS = ['add', 'commit', 'status', 'diff', 'log'].flatMap((cmd) => [`Bash(git ${cmd}:*)`, `PowerShell(git ${cmd}:*)`]);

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
  const tools = [...GIT_TOOLS];
  const seen = new Set(tools);
  for (const tool of allowedTools) {
    if (!seen.has(tool)) {
      seen.add(tool);
      tools.push(tool);
    }
  }
  for (const tool of tools) {
    argv.push('--allowedTools', tool);
  }
  argv.push('--output-format', 'json');
  return argv;
}

/**
 * The environment for a spawned claude process. The bridge URL has to be in the
 * process's environment; an env block in the worktree's settings was ignored.
 * The TERMITAUS_* variables tell the hook which task, repo, worktree and data
 * folder it belongs to.
 * @param {{ bridgeUrl?: string, repoName?: string, slug?: string, worktree?: string, dataDir?: string }} [input]
 * @returns {NodeJS.ProcessEnv}
 */
function buildEnv({ bridgeUrl = BRIDGE_URL, repoName, slug, worktree, dataDir } = {}) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, ANTHROPIC_BASE_URL: bridgeUrl, ANTHROPIC_CUSTOM_MODEL_OPTION: 'agentaus' };
  if (env.CLAUDE_CODE_MAX_CONTEXT_TOKENS === undefined) {
    env.CLAUDE_CODE_MAX_CONTEXT_TOKENS = '131072';
  }
  if (repoName !== undefined) {
    env.TERMITAUS_REPO = repoName;
  }
  if (slug !== undefined) {
    env.TERMITAUS_TASK = slug;
  }
  if (worktree !== undefined) {
    env.TERMITAUS_WORKTREE = worktree;
  }
  if (dataDir !== undefined) {
    env.TERMITAUS_DIR = dataDir;
  }
  return env;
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

/**
 * The transcript file for a task's claude session. Claude Code keeps one JSONL
 * file per session under ~/.claude/projects, with the worktree path flattened
 * by replacing every non-alphanumeric character with a dash.
 * @param {{ worktree: string, sessionId: string, claudeDir?: string }} input
 * @returns {string}
 */
function transcriptPath({ worktree, sessionId, claudeDir = path.join(os.homedir(), '.claude') }) {
  return path.join(claudeDir, 'projects', worktree.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);
}

/**
 * Whether user text is part of the conversation rather than a system reminder,
 * a command or a caveat.
 * @param {string} text
 * @returns {boolean}
 */
function isChatText(text) {
  return !(
    text.startsWith('<system-reminder>') ||
    text.startsWith('<command-') ||
    text.startsWith('<local-command-') ||
    text.startsWith('Caveat:')
  );
}

/**
 * The conversation from a task's transcript, as chat messages. User entries
 * contribute their plain text (a string, or text blocks); assistant entries
 * contribute their text blocks. Meta entries, tool calls, tool results and
 * thinking are skipped, as is user text that is a system reminder, a command
 * or a caveat. A missing transcript reads as an empty conversation.
 * @param {{ worktree: string, sessionId: string, claudeDir?: string }} input
 * @returns {{ role: 'user' | 'agent', text: string, at: string }[]}
 */
function readTranscript({ worktree, sessionId, claudeDir }) {
  const file = transcriptPath({ worktree, sessionId, claudeDir });
  /** @type {{ role: 'user' | 'agent', text: string, at: string }[]} */
  const messages = [];
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      return messages;
    }
    throw err;
  }
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const at = typeof entry.timestamp === 'string' ? entry.timestamp : '';
    const content = entry.message && entry.message.content;
    if (entry.type === 'user' && entry.isMeta !== true) {
      if (typeof content === 'string') {
        if (isChatText(content)) {
          messages.push({ role: 'user', text: content, at });
        }
      } else if (Array.isArray(content)) {
        for (const block of content) {
          if (block && block.type === 'text' && typeof block.text === 'string' && isChatText(block.text)) {
            messages.push({ role: 'user', text: block.text, at });
          }
        }
      }
    } else if (entry.type === 'assistant' && entry.isMeta !== true && Array.isArray(content)) {
      for (const block of content) {
        if (block && block.type === 'text' && typeof block.text === 'string') {
          messages.push({ role: 'agent', text: block.text, at });
        }
      }
    }
  }
  return messages;
}

module.exports = {
  BRIDGE_URL,
  settingsPath,
  settingsContents,
  writeSettings,
  brief,
  buildArgv,
  buildEnv,
  run,
  transcriptPath,
  readTranscript
};
