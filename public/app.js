const STATUSES = ['planned', 'building', 'merged', 'deleted'];

const COLUMN_TITLES = {
  planned: 'Planned',
  building: 'Building',
  merged: 'Merged',
  deleted: 'Deleted'
};

const board = document.getElementById('board');
const form = document.getElementById('new-task');
const titleInput = document.getElementById('title');
const promptInput = document.getElementById('prompt');
const error = document.getElementById('error');
const dialog = document.getElementById('newDlg');
const addMsg = document.getElementById('addMsg');

/**
 * The server's error message from a response.
 * @param {Response} res
 * @returns {Promise<string>}
 */
async function serverError(res) {
  try {
    const data = await res.json();
    if (typeof data.error === 'string') {
      return data.error;
    }
  } catch {
    // not JSON
  }
  return `${res.status} ${res.statusText}`;
}

/**
 * @param {string} text
 */
function showError(text) {
  error.textContent = text;
  error.hidden = false;
}

/**
 * The start of a prompt, on one line.
 * @param {string} prompt
 * @returns {string}
 */
function preview(prompt) {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  return clean.length > 200 ? `${clean.slice(0, 200)}…` : clean;
}

/**
 * A card for one task.
 * @param {object} task
 * @returns {HTMLElement}
 */
function card(task) {
  const el = document.createElement('article');
  el.className = 'card';

  const title = document.createElement('h3');
  title.className = 'title';
  title.textContent = task.title;
  el.appendChild(title);

  const pill = document.createElement('span');
  pill.className = `pill pill-${task.status}`;

  const dot = document.createElement('span');
  dot.className = 'dot';
  pill.appendChild(dot);

  const label = document.createElement('span');
  label.textContent = COLUMN_TITLES[task.status];
  pill.appendChild(label);

  el.appendChild(pill);

  const prompt = document.createElement('p');
  prompt.className = 'prompt';
  prompt.textContent = preview(task.prompt);
  el.appendChild(prompt);

  if (task.status === 'planned') {
    const button = document.createElement('button');
    button.className = 'start';
    button.textContent = 'Start';
    button.addEventListener('click', () => {
      start(task.slug);
    });
    el.appendChild(button);
  }

  return el;
}

/**
 * A column for one status.
 * @param {string} status
 * @param {object[]} tasks
 * @returns {HTMLElement}
 */
function column(status, tasks) {
  const section = document.createElement('section');
  section.className = 'col';

  const head = document.createElement('div');
  head.className = 'colhead';

  const pill = document.createElement('span');
  pill.className = `pill pill-${status}`;

  const dot = document.createElement('span');
  dot.className = 'dot';
  pill.appendChild(dot);

  head.appendChild(pill);

  const name = document.createElement('span');
  name.textContent = COLUMN_TITLES[status];
  head.appendChild(name);

  const count = document.createElement('span');
  count.className = 'n';
  count.textContent = String(tasks.length);
  head.appendChild(count);

  section.appendChild(head);

  if (tasks.length === 0) {
    const none = document.createElement('p');
    none.className = 'none';
    none.textContent = 'Nothing here';
    section.appendChild(none);
  } else {
    for (const task of tasks) {
      section.appendChild(card(task));
    }
  }

  return section;
}

/**
 * Load the tasks and redraw the board.
 */
async function refresh() {
  const res = await fetch('/api/tasks');
  if (!res.ok) {
    showError(await serverError(res));
    return;
  }
  error.hidden = true;
  const tasks = await res.json();
  board.replaceChildren();
  for (const status of STATUSES) {
    board.appendChild(column(status, tasks.filter((task) => task.status === status)));
  }
}

/**
 * Start a planned task.
 * @param {string} slug
 */
async function start(slug) {
  const res = await fetch(`/api/tasks/${encodeURIComponent(slug)}/start`, { method: 'POST' });
  if (!res.ok) {
    showError(await serverError(res));
    return;
  }
  refresh();
}

document.getElementById('newOpen').addEventListener('click', () => {
  addMsg.textContent = '';
  dialog.showModal();
  dialog.classList.add('in');
});

dialog.addEventListener('close', () => {
  dialog.classList.remove('in');
});

for (const el of dialog.querySelectorAll('[data-close]')) {
  el.addEventListener('click', () => {
    dialog.close();
  });
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = titleInput.value.trim();
  const prompt = promptInput.value.trim();
  if (title === '' || prompt === '') {
    return;
  }
  const res = await fetch('/api/tasks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, prompt })
  });
  if (!res.ok) {
    addMsg.textContent = await serverError(res);
    return;
  }
  form.reset();
  dialog.close();
  refresh();
});

refresh();
setInterval(refresh, 3000);
