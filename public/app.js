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

// Which pixel loader goes with which tool (the first word of the activity). Several = pick one at random.
// Anything not listed (MCP tools, Read, etc.) gets OTHER.
const PIX = {
  thinking: ["orbit", "sweep"],
  Edit: ["edit"], MultiEdit: ["edit"], Write: ["edit"], NotebookEdit: ["edit"],
  Grep: ["search"], Glob: ["search"],
  WebFetch: ["fetch"], WebSearch: ["fetch"],
  Bash: ["run"], PowerShell: ["run"],
  Task: ["spawn"], Agent: ["spawn"],
  Read: ["scan"],
};
const OTHER = ["ripple", "breathe"];

/** The building cards' loaders, kept across refreshes so their animations don't restart. */
const loaders = new Map();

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
 * When a task was created: "just now", "N min ago", or the date.
 * @param {string} iso
 * @returns {string}
 */
function whenText(iso) {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) {
    return 'just now';
  }
  if (mins < 60) {
    return `${mins} min ago`;
  }
  return new Date(iso).toISOString().slice(0, 10);
}

/**
 * A pixel-grid loader element.
 * @param {string} name
 * @returns {HTMLElement}
 */
function pix(name) {
  const w = document.createElement('span');
  w.className = `pix ${name}`;
  w.dataset.n = name;
  for (let i = 0; i < 9; i += 1) {
    w.appendChild(document.createElement('i'));
  }
  return w;
}

/**
 * A dotbox holding the loader for an activity.
 * @param {string} activity
 * @returns {HTMLElement}
 */
function dotboxFor(activity) {
  const box = document.createElement('span');
  box.className = 'dotbox';
  const opts = PIX[String(activity || 'thinking').split(' ')[0]] || OTHER;
  const n = opts[Math.floor(Math.random() * opts.length)];
  box.appendChild(pix(n));
  return box;
}

/**
 * A card for one task.
 * @param {object} task
 * @returns {HTMLElement}
 */
function card(task) {
  const el = document.createElement('article');
  el.className = 'card';

  const top = document.createElement('div');
  top.className = 'top';

  const title = document.createElement('h3');
  title.className = 'title';
  title.textContent = task.title;
  top.appendChild(title);

  const when = document.createElement('span');
  when.className = 'when';
  when.textContent = whenText(task.createdAt);
  top.appendChild(when);

  el.appendChild(top);

  const prompt = document.createElement('p');
  prompt.className = 'prompt';
  prompt.textContent = preview(task.prompt);
  el.appendChild(prompt);

  if (task.status === 'building' && typeof task.activity === 'string') {
    const activity = document.createElement('div');
    activity.className = 'activity';

    let box = loaders.get(task.slug);
    if (box === undefined) {
      box = dotboxFor(task.activity);
      loaders.set(task.slug, box);
    } else {
      const cur = box.querySelector('.pix:not(.out)');
      const opts = PIX[String(task.activity || 'thinking').split(' ')[0]] || OTHER;
      if (!opts.includes(cur?.dataset.n)) {
        const w = pix(opts[Math.floor(Math.random() * opts.length)]);
        box.appendChild(w);
        if (cur !== null) {
          w.style.opacity = 0;
          cur.classList.add('out');
          requestAnimationFrame(() => requestAnimationFrame(() => {
            w.style.opacity = 1;
          }));
          setTimeout(() => cur.remove(), 400);
        }
      }
    }
    activity.appendChild(box);

    const text = document.createElement('span');
    text.className = 'activity';
    text.textContent = task.activity;
    activity.appendChild(text);

    el.appendChild(activity);
  } else {
    loaders.delete(task.slug);
  }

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

  const dot = document.createElement('span');
  dot.className = `dot ${status}`;
  head.appendChild(dot);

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
  const grid = document.createElement('div');
  grid.className = 'board';
  for (const status of STATUSES) {
    grid.appendChild(column(status, tasks.filter((task) => task.status === status)));
  }
  board.replaceChildren(grid);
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
