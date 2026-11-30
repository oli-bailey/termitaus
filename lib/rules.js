// @ts-check

const os = require('node:os');
const path = require('node:path');

/**
 * A rule: the line the agent is told and a test on a tool call.
 * @typedef {{
 *   line: string,
 *   breaks: (call: ToolCall) => boolean
 * }} Rule
 */

/**
 * A tool call being checked.
 * @typedef {{
 *   toolName: string,
 *   input: { [key: string]: unknown },
 *   cwd: string,
 *   worktree: string
 * }} ToolCall
 */

/**
 * Remove quoted strings from a command, so text inside quotes never matches.
 * @param {string} command
 * @returns {string}
 */
function stripQuoted(command) {
  return command.replace(/"[^"]*"|'[^']*'|`[^`]*`/g, ' ');
}

/**
 * The command of a Bash or PowerShell call, with quoted strings stripped.
 * @param {ToolCall} call
 * @returns {?string}
 */
function commandOf(call) {
  if (call.toolName !== 'Bash' && call.toolName !== 'PowerShell') {
    return null;
  }
  const command = call.input.command;
  return typeof command === 'string' ? stripQuoted(command) : null;
}

/**
 * Split a command into the separate commands of a chain, so each one is checked.
 * @param {string} command
 * @returns {string[]}
 */
function splitCommands(command) {
  return command
    .split(/\s*(?:&&|\|\||;|\||&|\r?\n)\s*/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/**
 * The text a rule reads: a shell command or a URL.
 * @param {ToolCall} call
 * @returns {?string}
 */
function textOf(call) {
  const command = commandOf(call);
  if (command !== null) {
    return command;
  }
  if (call.toolName === 'WebFetch' && typeof call.input.url === 'string') {
    return call.input.url;
  }
  return null;
}

/**
 * Whether one path is inside another.
 * @param {string} child
 * @param {string} parent
 * @returns {boolean}
 */
function isInside(child, parent) {
  const c = path.normalize(child).toLowerCase();
  const p = path.normalize(parent).toLowerCase();
  return c === p || c.startsWith(p + path.sep);
}

/**
 * The rules agents may never break. Each rule's line is what the agent is told and
 * what the hook gives as the reason for a denial.
 * @type {Rule[]}
 */
const rules = [
  {
    line: 'Push, or use `gh`.',
    breaks(call) {
      const command = commandOf(call);
      if (command === null) {
        return false;
      }
      return splitCommands(command).some((part) => {
        const t = part.split(/\s+/);
        return t[0] === 'gh' || (t[0] === 'git' && t[1] === 'push');
      });
    }
  },
  {
    line: 'Leave its branch.',
    breaks(call) {
      const command = commandOf(call);
      if (command === null) {
        return false;
      }
      return splitCommands(command).some((part) => {
        const t = part.split(/\s+/);
        if (t[0] !== 'git') {
          return false;
        }
        if (['checkout', 'switch', 'update-ref', 'symbolic-ref'].includes(t[1])) {
          return true;
        }
        return t[1] === 'branch' && t.slice(2).some((token) => /^-[dDfmc]+$/.test(token));
      });
    }
  },
  {
    line: 'Touch other worktrees or the stash.',
    breaks(call) {
      const command = commandOf(call);
      if (command === null) {
        return false;
      }
      return splitCommands(command).some((part) => {
        const t = part.split(/\s+/);
        return t[0] === 'git' && (t[1] === 'worktree' || t[1] === 'stash');
      });
    }
  },
  {
    line: 'Run git outside its own folder, or change git config.',
    breaks(call) {
      const command = commandOf(call);
      if (command === null) {
        return false;
      }
      return splitCommands(command).some((part) => {
        const t = part.split(/\s+/);
        if (t[0] !== 'git') {
          return false;
        }
        if (
          t.some(
            (token) =>
              token === '-C' ||
              token === '--git-dir' ||
              token.startsWith('--git-dir=') ||
              token === '--work-tree' ||
              token.startsWith('--work-tree=')
          )
        ) {
          return true;
        }
        if (t[1] === 'config') {
          return !t.slice(2).includes('--get') && !t.slice(2).includes('--list');
        }
        return !isInside(call.cwd, call.worktree);
      });
    }
  },
  {
    line: 'Call the Termitaus API, except to restart its own app.',
    breaks(call) {
      const text = textOf(call);
      if (text === null) {
        return false;
      }
      const urls = text.match(/\/api\/[^\s"'`]+/g) ?? [];
      const allowed = `/api/tasks/${path.basename(call.worktree)}/apprestart`;
      return urls.some((url) => url !== allowed);
    }
  },
  {
    line: "Write outside its worktree, the temp folder or Claude Code's memory folder, or edit `prompts.md` or `.claude/`.",
    breaks(call) {
      if (!['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(call.toolName)) {
        return false;
      }
      const file = call.input.file_path ?? call.input.notebook_path;
      if (typeof file !== 'string' || file === '') {
        return false;
      }
      if (path.basename(file).toLowerCase() === 'prompts.md') {
        return true;
      }
      if (isInside(file, path.join(call.worktree, '.claude'))) {
        return true;
      }
      if (isInside(file, path.join(os.homedir(), '.claude'))) {
        return false;
      }
      if (isInside(file, os.tmpdir())) {
        return false;
      }
      return !isInside(file, call.worktree);
    }
  }
];

/**
 * The rule a call breaks, or null.
 * @param {ToolCall} call
 * @returns {?Rule}
 */
function breakingRule(call) {
  return rules.find((rule) => rule.breaks(call)) ?? null;
}

/**
 * The rules as lines for the brief, so the agent is told exactly what the hook refuses.
 * @returns {string}
 */
function rulesText() {
  return `You may not:\n${rules.map((rule) => `- ${rule.line}`).join('\n')}`;
}

module.exports = { rules, breakingRule, rulesText, stripQuoted };
