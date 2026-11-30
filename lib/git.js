// @ts-check

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** @typedef {import('./types.js').RepoConfig} RepoConfig */

/**
 * One changed file in a diff. Status is the letter from `git diff --name-status`:
 * A added, M modified, D deleted, R renamed. added and removed are null for
 * binary files.
 * @typedef {{
 *   path: string,
 *   status: string,
 *   added: ?number,
 *   removed: ?number
 * }} DiffFile
 */

/**
 * The branch a task works on.
 * @param {string} slug
 * @returns {string}
 */
function branchName(slug) {
  return `task/${slug}`;
}

/**
 * The worktree folder for a task.
 * @param {string} dataDir Termitaus state dir, ~/.termitaus by default
 * @param {string} repoName
 * @param {string} slug
 * @returns {string}
 */
function worktreePath(dataDir, repoName, slug) {
  return path.join(dataDir, 'worktrees', repoName, slug);
}

/**
 * The repo config from termitaus.json at the repo root. Every key is optional.
 * @param {string} repoDir
 * @returns {RepoConfig}
 */
function readRepoConfig(repoDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(repoDir, 'termitaus.json'), 'utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') {
      return {};
    }
    throw err;
  }
}

/**
 * Run git in a folder and return its stdout.
 * @param {string} cwd
 * @param {string[]} args
 * @param {number[]} [okStatuses] exit statuses that are not errors; git diff
 *   exits 1 when there are differences
 * @returns {string}
 */
function git(cwd, args, okStatuses = []) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0 && !okStatuses.includes(result.status ?? -1)) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout).trim()}`);
  }
  return result.stdout;
}

/**
 * Create the task's branch from main and a worktree for it.
 * @param {{ repoDir: string, main: string, branch: string, worktree: string }} input
 */
function createBranchAndWorktree({ repoDir, main, branch, worktree }) {
  git(repoDir, ['worktree', 'add', '-b', branch, worktree, main]);
}

/**
 * Commit everything changed in the worktree, if anything is.
 * @param {{ worktree: string, message: string }} input
 */
function commitAll({ worktree, message }) {
  git(worktree, ['add', '-A']);
  if (git(worktree, ['status', '--porcelain']).trim() !== '') {
    git(worktree, ['commit', '-m', message]);
  }
}

/**
 * The task.md file for a task: title, the starting prompt, branch, dates.
 * @param {{ slug: string, title: string, prompt: string, createdAt: string }} task
 * @param {string} branch
 * @returns {string}
 */
function taskMarkdown(task, branch) {
  return [
    `# ${task.title}`,
    '',
    `- Slug: ${task.slug}`,
    `- Branch: ${branch}`,
    `- Created: ${task.createdAt}`,
    '',
    '## Prompt',
    '',
    task.prompt,
    ''
  ].join('\n');
}

/**
 * The new path from a rename, which git prints as `<old> => <new>`.
 * @param {string} name
 * @returns {string}
 */
function renameTarget(name) {
  const arrow = name.lastIndexOf(' => ');
  return arrow === -1 ? name : name.slice(arrow + 4);
}

/**
 * Parse `git diff --numstat` output: `<added>\t<removed>\t<path>` per line, with
 * `-` for binary files and `<old> => <new>` for renames.
 * @param {string} text
 * @returns {Map<string, { added: ?number, removed: ?number }>}
 */
function parseNumstat(text) {
  /** @type {Map<string, { added: ?number, removed: ?number }>} */
  const files = new Map();
  for (const line of text.split('\n')) {
    if (line === '') {
      continue;
    }
    const parts = line.split('\t');
    const added = parts[0] === '-' || parts[0] === '' ? null : Number(parts[0]);
    const removed = parts[1] === '-' || parts[1] === '' ? null : Number(parts[1]);
    const name = renameTarget(parts.slice(2).join('\t'));
    files.set(name, { added, removed });
  }
  return files;
}

/**
 * The diff of a task's branch against main: the full patch and one entry per
 * changed file.
 * @param {{ repoDir: string, main: string, branch: string }} input
 * @returns {{ files: DiffFile[], patch: string }}
 */
function diff({ repoDir, main, branch }) {
  const range = `${main}...${branch}`;
  const patch = git(repoDir, ['-c', 'core.quotepath=false', 'diff', range], [1]);
  const numstat = parseNumstat(git(repoDir, ['-c', 'core.quotepath=false', 'diff', '--numstat', range], [1]));
  /** @type {DiffFile[]} */
  const files = [];
  for (const line of git(repoDir, ['-c', 'core.quotepath=false', 'diff', '--name-status', range], [1]).split('\n')) {
    if (line === '') {
      continue;
    }
    const parts = line.split('\t');
    const name = renameTarget(parts.slice(1).join('\t'));
    const counts = numstat.get(name);
    files.push({
      path: name,
      status: parts[0][0],
      added: counts === undefined ? null : counts.added,
      removed: counts === undefined ? null : counts.removed
    });
  }
  return { files, patch };
}

module.exports = {
  branchName,
  worktreePath,
  readRepoConfig,
  createBranchAndWorktree,
  commitAll,
  taskMarkdown,
  diff
};
