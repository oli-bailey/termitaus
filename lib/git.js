// @ts-check

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** @typedef {import('./types.js').RepoConfig} RepoConfig */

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
 * @returns {string}
 */
function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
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

module.exports = {
  branchName,
  worktreePath,
  readRepoConfig,
  createBranchAndWorktree,
  commitAll,
  taskMarkdown
};
