// @ts-check

const fs = require('node:fs');
const path = require('node:path');

/**
 * A record file's text, or null when it doesn't exist yet.
 * @param {string} dir
 * @param {string} name
 * @returns {?string}
 */
function readFile(dir, name) {
  try {
    return fs.readFileSync(path.join(dir, name), 'utf8');
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

/**
 * The task's records from its worktree: log.md and decisions.md, with '' for a
 * file that doesn't exist yet. A task without a worktree reads as empty.
 * @param {{ worktree: string, slug: string }} input
 * @returns {{ log: string, decisions: string }}
 */
function readRecords({ worktree, slug }) {
  const dir = path.join(worktree, 'notes', 'tasks', slug);
  return {
    log: readFile(dir, 'log.md') ?? '',
    decisions: readFile(dir, 'decisions.md') ?? ''
  };
}

/**
 * One record file's text, or null when it doesn't exist yet.
 * @param {{ worktree: string, slug: string, file: string }} input
 * @returns {?string}
 */
function readRecordFile({ worktree, slug, file }) {
  return readFile(path.join(worktree, 'notes', 'tasks', slug), file);
}

module.exports = { readRecords, readRecordFile };
