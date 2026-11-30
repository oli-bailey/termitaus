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
const popDlg = document.getElementById('popDlg');
const popBody = document.getElementById('popBody');
const popActs = document.getElementById('popActs');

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
 * The loader box for a task's activity, kept across refreshes so its animation
 * doesn't restart.
 * @param {string} slug
 * @param {string} activity
 * @returns {HTMLElement}
 */
function loaderBox(slug, activity) {
  let box = loaders.get(slug);
  if (box === undefined) {
    box = dotboxFor(activity);
    loaders.set(slug, box);
  } else {
    const cur = box.querySelector('.pix:not(.out)');
    const opts = PIX[String(activity || 'thinking').split(' ')[0]] || OTHER;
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

    activity.appendChild(loaderBox(task.slug, task.activity));

    const text = document.createElement('span');
    text.className = 'activity';
    text.textContent = task.activity;
    activity.appendChild(text);

    el.appendChild(activity);
  } else {
    loaders.delete(task.slug);
  }

  el.addEventListener('click', () => {
    openPop(task);
  });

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
 * The open pop-up's state.
 * @type {{ slug: string, thread: ?HTMLElement, input: ?HTMLTextAreaElement, titleInput: ?HTMLInputElement, promptInput: ?HTMLTextAreaElement, last: string, timer: ?number } | null}
 */
let pop = null;

/**
 * Rebuild the pop-up's thread from chat data. The loader is kept across
 * refreshes so its animation doesn't restart.
 * @param {{ messages: { role: string, text: string, at: string }[], busy: boolean, queued: string[], activity: string }} data
 */
function renderThread(data) {
  const thread = pop.thread;
  const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 24;
  const sig = JSON.stringify(data);
  if (sig === pop.last) {
    return;
  }
  pop.last = sig;
  thread.replaceChildren();
  for (const msg of data.messages) {
    const b = document.createElement('div');
    b.className = msg.role === 'user' ? 'bubble me' : 'bubble';
    b.textContent = msg.text.trim();
    thread.appendChild(b);
  }
  for (const text of data.queued) {
    const b = document.createElement('div');
    b.className = 'bubble dashboard';
    b.textContent = text.trim();
    thread.appendChild(b);
  }
  if (data.busy) {
    const typing = document.createElement('div');
    typing.className = 'typing';
    typing.appendChild(loaderBox(pop.slug, data.activity));
    const act = document.createElement('span');
    act.className = 'activity';
    act.textContent = data.activity;
    typing.appendChild(act);
    thread.appendChild(typing);
  }
  if (atBottom) {
    thread.scrollTop = thread.scrollHeight;
  }
}

/**
 * Refresh the open pop-up's thread.
 */
async function refreshPop() {
  if (pop === null) {
    return;
  }
  const res = await fetch(`/api/tasks/${encodeURIComponent(pop.slug)}/chat`);
  if (!res.ok) {
    return;
  }
  const data = await res.json();
  data.activity = 'working';
  if (data.busy) {
    const tasksRes = await fetch('/api/tasks');
    if (tasksRes.ok) {
      const tasks = await tasksRes.json();
      const task = tasks.find((t) => t.slug === pop.slug);
      if (task !== undefined && typeof task.activity === 'string') {
        data.activity = task.activity;
      }
    }
  }
  renderThread(data);
}

/**
 * Open a task's pop-up.
 * @param {object} task
 */
function openPop(task) {
  pop = { slug: task.slug, thread: null, input: null, titleInput: null, promptInput: null, last: '' };
  popBody.replaceChildren();
  popActs.replaceChildren();
  if (task.status === 'planned') {
    const formEl = document.createElement('form');
    formEl.addEventListener('submit', (event) => {
      event.preventDefault();
    });

    const titleField = document.createElement('div');
    titleField.className = 'field';
    const titleLabel = document.createElement('label');
    titleLabel.setAttribute('for', 'popTitle');
    titleLabel.textContent = 'Title';
    const titleIn = document.createElement('input');
    titleIn.id = 'popTitle';
    titleIn.value = task.title;
    titleField.append(titleLabel, titleIn);

    const promptField = document.createElement('div');
    promptField.className = 'field';
    const promptLabel = document.createElement('label');
    promptLabel.setAttribute('for', 'popPrompt');
    promptLabel.textContent = 'Prompt';
    const promptIn = document.createElement('textarea');
    promptIn.id = 'popPrompt';
    promptIn.rows = 3;
    promptIn.value = task.prompt;
    promptField.append(promptLabel, promptIn);

    formEl.append(titleField, promptField);
    popBody.appendChild(formEl);
    pop.titleInput = titleIn;
    pop.promptInput = promptIn;

    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = 'Delete';
    del.addEventListener('click', delTask);

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'primary';
    startBtn.textContent = 'Start';
    startBtn.addEventListener('click', startTask);

    popActs.append(del, startBtn);
  } else {
    const head = document.createElement('div');
    head.className = 'pophead';

    const dot = document.createElement('span');
    dot.className = `dot ${task.status}`;
    head.appendChild(dot);

    const title = document.createElement('h3');
    title.className = 'title';
    title.textContent = task.title;
    head.appendChild(title);

    const chat = document.createElement('div');
    chat.className = 'chat';

    const thread = document.createElement('div');
    thread.className = 'thread';
    chat.appendChild(thread);

    const compose = document.createElement('div');
    compose.className = 'compose';

    const ta = document.createElement('textarea');
    ta.placeholder = 'Message the agent…';
    ta.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendChat();
      }
    });
    ta.addEventListener('input', () => {
      ta.style.height = 'auto';
      ta.style.height = `${Math.min(ta.scrollHeight, 262)}px`;
    });

    const send = document.createElement('button');
    send.className = 'send';
    send.textContent = 'Send';
    send.addEventListener('click', sendChat);

    compose.append(ta, send);
    chat.append(thread, compose);
    popBody.append(head, chat);

    pop.thread = thread;
    pop.input = ta;

    refreshPop();
    pop.timer = setInterval(refreshPop, 2000);
  }
  popDlg.showModal();
  popDlg.classList.add('in');
}

/**
 * Save the pop-up's edited title and prompt.
 * @returns {Promise<boolean>}
 */
async function saveEdits() {
  const title = pop.titleInput.value.trim();
  const prompt = pop.promptInput.value.trim();
  if (title === '' || prompt === '') {
    showError('Title and prompt are required');
    return false;
  }
  const res = await fetch(`/api/tasks/${encodeURIComponent(pop.slug)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, prompt })
  });
  if (!res.ok) {
    showError(await serverError(res));
    return false;
  }
  return true;
}

/**
 * Delete the open planned task.
 */
async function delTask() {
  if (!(await saveEdits())) {
    return;
  }
  const res = await fetch(`/api/tasks/${encodeURIComponent(pop.slug)}`, { method: 'DELETE' });
  if (!res.ok) {
    showError(await serverError(res));
    return;
  }
  popDlg.close();
  refresh();
}

/**
 * Start the open planned task.
 */
async function startTask() {
  if (!(await saveEdits())) {
    return;
  }
  const res = await fetch(`/api/tasks/${encodeURIComponent(pop.slug)}/start`, { method: 'POST' });
  if (!res.ok) {
    showError(await serverError(res));
    return;
  }
  popDlg.close();
  refresh();
}

/**
 * Send the compose box's text.
 */
async function sendChat() {
  const ta = pop.input;
  const text = ta.value;
  if (text.trim() === '') {
    return;
  }
  ta.value = '';
  ta.style.height = '';
  const res = await fetch(`/api/tasks/${encodeURIComponent(pop.slug)}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text })
  });
  if (!res.ok) {
    showError(await serverError(res));
    return;
  }
  refreshPop();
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

popDlg.addEventListener('close', () => {
  popDlg.classList.remove('in');
  if (pop !== null) {
    if (pop.timer !== undefined) {
      clearInterval(pop.timer);
    }
    pop = null;
  }
});

for (const el of popDlg.querySelectorAll('[data-close]')) {
  el.addEventListener('click', () => {
    popDlg.close();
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
