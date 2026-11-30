// @ts-check

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Store, StoreError } = require('../lib/store.js');

/** @type {string[]} */
const dirs = [];

/**
 * A store on a fresh temp directory, cleaned up when the tests finish.
 */
function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  return new Store('repo', dir);
}

after(() => {
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a task is created as planned with a slug from its title', () => {
  const store = makeStore();
  const task = store.create({ title: 'Hello World', prompt: 'Do the thing' });
  assert.equal(task.slug, 'hello-world');
  assert.equal(task.status, 'planned');
  assert.equal(store.list().length, 1);
});

test('a duplicate title is refused', () => {
  const store = makeStore();
  store.create({ title: 'Hello World', prompt: 'one' });
  assert.throws(
    () => store.create({ title: 'Hello World', prompt: 'two' }),
    (err) => err instanceof StoreError && err.code === 'duplicate-title'
  );
});

test('a clashing slug gets -2', () => {
  const store = makeStore();
  store.create({ title: 'Hello World', prompt: 'one' });
  const second = store.create({ title: 'Hello World!', prompt: 'two' });
  assert.equal(second.slug, 'hello-world-2');
});

test('tasks persist on disk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termitaus-test-'));
  dirs.push(dir);
  const store = new Store('repo', dir);
  store.create({ title: 'Persist Me', prompt: 'p' });
  const reloaded = new Store('repo', dir);
  assert.equal(reloaded.list().length, 1);
  assert.equal(reloaded.list()[0].slug, 'persist-me');
});
