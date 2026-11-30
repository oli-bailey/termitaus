// @ts-check

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

/** @typedef {import('./types.js').Task} Task */

/**
 * An error from the store, with a code the server can map to a status.
 */
class StoreError extends Error {
  /**
   * @param {string} message
   * @param {'invalid' | 'duplicate-title'} code
   */
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/**
 * Turn a title into a slug: lowercase, runs of non-alphanumerics become '-',
 * leading and trailing '-' are trimmed.
 * @param {string} title
 * @returns {string}
 */
function slugify(title) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * Tasks and their state on disk, under ~/.termitaus/<repo>/.
 */
class Store {
  /**
   * @param {string} repoName
   * @param {string} [dataDir] where Termitaus state lives; defaults to ~/.termitaus
   */
  constructor(repoName, dataDir = path.join(os.homedir(), '.termitaus')) {
    this.repoName = repoName;
    this.dir = path.join(dataDir, repoName);
    this.tasksFile = path.join(this.dir, 'tasks.json');
  }

  /**
   * All tasks, in creation order.
   * @returns {Task[]}
   */
  list() {
    return this.#readTasks();
  }

  /**
   * Create a planned task. A title that is already taken is refused; a title
   * whose slug is taken gets '-2', then '-3', and so on.
   * @param {{ title: string, prompt: string }} input
   * @returns {Task}
   * @throws {StoreError} with code 'invalid' or 'duplicate-title'
   */
  create({ title, prompt }) {
    const cleanTitle = title.trim();
    if (cleanTitle === '') {
      throw new StoreError('title is required', 'invalid');
    }
    if (prompt.trim() === '') {
      throw new StoreError('prompt is required', 'invalid');
    }
    const base = slugify(cleanTitle);
    if (base === '') {
      throw new StoreError('title has no slug characters', 'invalid');
    }
    const tasks = this.#readTasks();
    if (tasks.some((task) => task.title === cleanTitle)) {
      throw new StoreError(`a task titled "${cleanTitle}" already exists`, 'duplicate-title');
    }
    let slug = base;
    let n = 2;
    const taken = new Set(tasks.map((task) => task.slug));
    while (taken.has(slug)) {
      slug = `${base}-${n}`;
      n += 1;
    }
    /** @type {Task} */
    const task = {
      slug,
      title: cleanTitle,
      prompt,
      status: 'planned',
      label: null,
      port: null,
      branch: null,
      folder: null,
      sessionId: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      mergedAt: null,
      deletedAt: null
    };
    tasks.push(task);
    this.#writeTasks(tasks);
    return task;
  }

  /**
   * A task by slug.
   * @param {string} slug
   * @returns {?Task}
   */
  get(slug) {
    return this.#readTasks().find((task) => task.slug === slug) ?? null;
  }

  /**
   * Replace a task in place, keeping its position.
   * @param {Task} task
   * @returns {Task}
   * @throws {StoreError} with code 'invalid' if the slug is not in the store
   */
  save(task) {
    const tasks = this.#readTasks();
    const index = tasks.findIndex((t) => t.slug === task.slug);
    if (index === -1) {
      throw new StoreError(`no task with slug "${task.slug}"`, 'invalid');
    }
    tasks[index] = task;
    this.#writeTasks(tasks);
    return task;
  }

  /**
   * Update a planned task's title and prompt; either may be omitted.
   * @param {string} slug
   * @param {{ title?: string, prompt?: string }} input
   * @returns {Task}
   * @throws {StoreError} with code 'invalid' if the slug is not in the store
   */
  update(slug, { title, prompt }) {
    const task = this.get(slug);
    if (task === null) {
      throw new StoreError(`no task with slug "${slug}"`, 'invalid');
    }
    if (task.status !== 'planned') {
      throw new StoreError(`task "${slug}" is not planned`, 'invalid');
    }
    if (title !== undefined) {
      const cleanTitle = title.trim();
      if (cleanTitle === '') {
        throw new StoreError('title is required', 'invalid');
      }
      task.title = cleanTitle;
    }
    if (prompt !== undefined) {
      if (prompt.trim() === '') {
        throw new StoreError('prompt is required', 'invalid');
      }
      task.prompt = prompt;
    }
    return this.save(task);
  }

  /**
   * Mark a planned task as deleted.
   * @param {string} slug
   * @returns {Task}
   * @throws {StoreError} with code 'invalid' if the slug is not in the store
   */
  remove(slug) {
    const task = this.get(slug);
    if (task === null) {
      throw new StoreError(`no task with slug "${slug}"`, 'invalid');
    }
    if (task.status !== 'planned') {
      throw new StoreError(`task "${slug}" is not planned`, 'invalid');
    }
    task.status = 'deleted';
    task.deletedAt = new Date().toISOString();
    return this.save(task);
  }

  /**
   * @returns {Task[]}
   */
  #readTasks() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.tasksFile, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') {
        return [];
      }
      throw err;
    }
  }

  /**
   * @param {Task[]} tasks
   */
  #writeTasks(tasks) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.tasksFile, `${JSON.stringify(tasks, null, 2)}\n`);
  }
}

module.exports = { Store, StoreError };
