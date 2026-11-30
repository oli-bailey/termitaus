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
  title.textContent = task.title;
  el.appendChild(title);

  const pill = document.createElement('span');
  pill.className = `pill pill-${task.status}`;
  pill.textContent = task.status;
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
  section.className = 'column';

  const heading = document.createElement('h2');
  heading.textContent = COLUMN_TITLES[status];
  section.appendChild(heading);

  const cards = document.createElement('div');
  cards.className = 'cards';
  for (const task of tasks) {
    cards.appendChild(card(task));
  }
  section.appendChild(cards);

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
    showError(await serverError(res));
    return;
  }
  form.reset();
  refresh();
});

refresh();
setInterval(refresh, 3000);
