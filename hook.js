// @ts-check

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { breakingRule } = require(path.join(__dirname, 'lib', 'rules.js'));

/**
 * The event Claude Code sends to a hook on stdin.
 * @typedef {{
 *   hook_event_name: string,
 *   tool_name?: string,
 *   tool_input?: { [key: string]: unknown },
 *   prompt?: string,
 *   cwd?: string
 * }} HookEvent
 */

/**
 * What the agent is doing, from the event.
 * @param {HookEvent} event
 * @returns {string}
 */
function doing(event) {
  if (event.hook_event_name === 'UserPromptSubmit') {
    const prompt = typeof event.prompt === 'string' ? event.prompt.replace(/\s+/g, ' ').trim() : '';
    return prompt === '' ? 'working on the prompt' : `working on: ${prompt}`;
  }
  if (event.hook_event_name === 'PreToolUse') {
    const input = event.tool_input ?? {};
    const command = typeof input.command === 'string' ? input.command.replace(/\s+/g, ' ').trim() : '';
    return command === '' ? `running ${event.tool_name ?? 'a tool'}` : `running ${event.tool_name ?? 'a tool'}: ${command}`;
  }
  if (event.hook_event_name === 'SessionStart') {
    return 'session started';
  }
  if (event.hook_event_name === 'Stop') {
    return 'turn finished';
  }
  if (event.hook_event_name === 'StopFailure') {
    return 'turn failed';
  }
  if (event.hook_event_name === 'SessionEnd') {
    return 'session ended';
  }
  return event.hook_event_name;
}

/**
 * Whether the agent is working or idle.
 * @param {HookEvent} event
 * @returns {boolean}
 */
function isWorking(event) {
  return (
    event.hook_event_name === 'SessionStart' ||
    event.hook_event_name === 'UserPromptSubmit' ||
    event.hook_event_name === 'PreToolUse'
  );
}

/**
 * The task's state file, from the environment.
 * @returns {?string}
 */
function stateFile() {
  const dataDir = process.env.TERMITAUS_DIR || path.join(os.homedir(), '.termitaus');
  const repoName = process.env.TERMITAUS_REPO;
  const slug = process.env.TERMITAUS_TASK;
  if (typeof repoName !== 'string' || repoName === '' || typeof slug !== 'string' || slug === '') {
    return null;
  }
  return path.join(dataDir, repoName, 'state', `${slug}.json`);
}

/**
 * Update the task's state file with whether the agent is working and what it is doing.
 * @param {HookEvent} event
 */
function updateState(event) {
  const file = stateFile();
  if (file === null) {
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    `${JSON.stringify(
      {
        updatedAt: new Date().toISOString(),
        working: isWorking(event),
        doing: doing(event)
      },
      null,
      2
    )}\n`
  );
}

/**
 * Append a user prompt to prompts.md, word for word, with a timestamp.
 * @param {HookEvent} event
 */
function recordPrompt(event) {
  if (typeof event.prompt !== 'string' || event.prompt === '') {
    return;
  }
  const worktree = process.env.TERMITAUS_WORKTREE;
  const slug = process.env.TERMITAUS_TASK;
  if (typeof worktree !== 'string' || worktree === '' || typeof slug !== 'string' || slug === '') {
    return;
  }
  const file = path.join(worktree, 'notes', 'tasks', slug, 'prompts.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `## ${new Date().toISOString()}\n\n${event.prompt}\n\n`);
}

/**
 * The denial output for a call that breaks a rule, or ''.
 * @param {HookEvent} event
 * @returns {string}
 */
function denial(event) {
  if (event.hook_event_name !== 'PreToolUse') {
    return '';
  }
  const rule = breakingRule({
    toolName: event.tool_name ?? '',
    input: event.tool_input ?? {},
    cwd: event.cwd ?? '',
    worktree: process.env.TERMITAUS_WORKTREE ?? ''
  });
  if (rule === null) {
    return '';
  }
  return `${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: rule.line
    }
  })}\n`;
}

try {
  const event = JSON.parse(fs.readFileSync(0, 'utf8'));
  updateState(event);
  if (event.hook_event_name === 'UserPromptSubmit') {
    recordPrompt(event);
  }
  process.stdout.write(denial(event));
} catch (err) {
  // The hook must never block or crash a session.
}
process.exit(0);
