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
const diffDlg = document.getElementById('diffDlg');
const diffTitle = document.getElementById('diffTitle');
const diffSum = document.getElementById('diffSum');
const diffSeg = document.getElementById('diffSeg');
const diffFiles = document.getElementById('diffFiles');
const diffMain = document.getElementById('diffMain');
const askDlg = document.getElementById('askDlg');
const askTitle = document.getElementById('askTitle');
const askText = document.getElementById('askText');
const askOk = document.getElementById('askOk');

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
 * Ask a yes/no question in a small dialog.
 * @param {string} title
 * @param {string} text
 * @param {string} okLabel
 * @returns {Promise<boolean>}
 */
function ask(title, text, okLabel) {
  return new Promise((resolve) => {
    askTitle.textContent = title;
    askText.textContent = text;
    askOk.textContent = okLabel;
    const onOk = () => {
      askOk.removeEventListener('click', onOk);
      askDlg.removeEventListener('close', onClose);
      askDlg.close();
      resolve(true);
    };
    const onClose = () => {
      askOk.removeEventListener('click', onOk);
      askDlg.removeEventListener('close', onClose);
      resolve(false);
    };
    askOk.addEventListener('click', onOk);
    askDlg.addEventListener('close', onClose);
    askDlg.showModal();
    askDlg.classList.add('in');
    popDlg.classList.add('under');
  });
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
 * @type {{ slug: string, thread: ?HTMLElement, input: ?HTMLTextAreaElement, titleInput: ?HTMLInputElement, promptInput: ?HTMLTextAreaElement, note: ?HTMLElement, chat: ?HTMLElement, records: ?HTMLElement, cap: ?HTMLElement, last: string, lastRec: ?string, timer: ?number } | null}
 */
let pop = null;

/** The pop-up's Chat | Log | Decisions segmented control. */
let popSeg = null;

/** Chat, log or decisions, remembered per browser. */
let popMode = 'chat';
try {
  const saved = localStorage.getItem('popMode');
  if (saved === 'chat' || saved === 'log' || saved === 'decisions') {
    popMode = saved;
  }
} catch {
  // private mode or blocked storage: keep the default
}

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
    if (msg.role === 'user') {
      b.textContent = msg.text.trim();
    } else {
      const md = document.createElement('div');
      md.className = 'md';
      md.append(...renderMd(msg.text));
      b.appendChild(md);
    }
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
  if (popMode !== 'chat') {
    await refreshRecords();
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
 * Refresh the open pop-up's Log or Decisions panel. Only redraws when the
 * file's text changed, so the scroll position holds while the agent works.
 */
async function refreshRecords() {
  const res = await fetch(`/api/tasks/${encodeURIComponent(pop.slug)}/records`);
  if (!res.ok) {
    return;
  }
  const data = await res.json();
  const text = popMode === 'log' ? data.log : data.decisions;
  if (typeof text !== 'string' || text === pop.lastRec) {
    return;
  }
  pop.lastRec = text;
  const md = pop.records.querySelector('.md');
  md.replaceChildren();
  md.classList.toggle('empty', text.trim() === '');
  if (text.trim() === '') {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = popMode === 'log'
      ? 'No log yet. The agent writes what it did here as it works.'
      : 'No decisions yet. The agent writes the choices worth remembering here, with the reason.';
    md.appendChild(p);
    return;
  }
  md.append(...renderMd(text));
}

/**
 * Show the pop-up's current tab: the chat, or the Log/Decisions records panel.
 */
function showPopTab() {
  if (pop.chat === null) {
    return;
  }
  pop.chat.classList.toggle('off', popMode !== 'chat');
  pop.records.classList.toggle('off', popMode === 'chat');
  pop.cap.hidden = popMode === 'chat';
  pop.cap.textContent = popMode === 'chat'
    ? ''
    : `notes/tasks/${pop.slug}/${popMode}.md · ${popMode === 'log' ? 'what the agent did, in order' : 'choices worth explaining, and why'}`;
  pop.lastRec = null;
}

/**
 * Render one Markdown line's inline spans (code, bold, italics, http(s) links)
 * into text and element nodes. Everything is textContent, never innerHTML.
 * @param {string} t
 * @returns {Node[]}
 */
function inlineNodes(t) {
  const out = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|\*([^*\n]+)\*(?!\w)/g;
  let last = 0;
  let m;
  while ((m = re.exec(t)) !== null) {
    if (m[1] !== undefined) {
      if (m.index > last) {
        out.push(document.createTextNode(t.slice(last, m.index)));
      }
      const code = document.createElement('code');
      code.textContent = m[1];
      out.push(code);
      last = re.lastIndex;
    } else if (m[2] !== undefined) {
      if (m.index > last) {
        out.push(document.createTextNode(t.slice(last, m.index)));
      }
      const strong = document.createElement('strong');
      strong.textContent = m[2];
      out.push(strong);
      last = re.lastIndex;
    } else if (m[3] !== undefined) {
      if (m.index > last) {
        out.push(document.createTextNode(t.slice(last, m.index)));
      }
      const a = document.createElement('a');
      a.href = m[4];
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = m[3];
      out.push(a);
      last = re.lastIndex;
    } else {
      const before = m.index > 0 ? t[m.index - 1] : '';
      if (before === '' || (before !== '*' && !/\w/.test(before))) {
        if (m.index > last) {
          out.push(document.createTextNode(t.slice(last, m.index)));
        }
        const em = document.createElement('em');
        em.textContent = m[5];
        out.push(em);
        last = re.lastIndex;
      } else {
        if (m.index > last) {
          out.push(document.createTextNode(t.slice(last, m.index + 1)));
        }
        last = m.index + 1;
        re.lastIndex = last;
      }
    }
  }
  if (last < t.length) {
    out.push(document.createTextNode(t.slice(last)));
  }
  return out;
}

/**
 * Render Markdown into block elements: headings, paragraphs, bullet and
 * numbered lists, fenced code, blockquotes, tables and rules, with the
 * inline spans above. The agent wrote these files, so nothing is innerHTML.
 * @param {string} src
 * @returns {HTMLElement[]}
 */
function renderMd(src) {
  const lines = String(src ?? '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; ) {
    const l = lines[i];
    const open = l.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (open) {
      const f = open[1];
      const code = [];
      let depth = 0;
      i++;
      for (; i < lines.length; code.push(lines[i++])) {
        const m = lines[i].match(/^\s*(`{3,}|~{3,})\s*(\S*)/);
        if (!m || m[1][0] !== f[0] || m[1].length < f.length) {
          continue;
        }
        if (m[2]) {
          depth++;
        } else if (depth) {
          depth--;
        } else {
          break;
        }
      }
      const pre = document.createElement('pre');
      const codeEl = document.createElement('code');
      codeEl.textContent = code.join('\n');
      pre.appendChild(codeEl);
      out.push(pre);
      i++;
      continue;
    }
    if (/^#{1,6}\s/.test(l)) {
      const n = Math.min(4, (l.match(/^#+/) || [''])[0].length);
      const h = document.createElement(`h${n}`);
      h.append(...inlineNodes(l.replace(/^#+\s*/, '')));
      out.push(h);
      i++;
      continue;
    }
    if (/^\s*(---|\*\*\*)\s*$/.test(l)) {
      out.push(document.createElement('hr'));
      i++;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) {
      const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(l);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        rows.push(cells(lines[i++]));
      }
      const table = document.createElement('table');
      const tr = document.createElement('tr');
      for (const c of head) {
        const th = document.createElement('th');
        th.append(...inlineNodes(c));
        tr.appendChild(th);
      }
      table.appendChild(tr);
      for (const r of rows) {
        const tr2 = document.createElement('tr');
        for (const c of r) {
          const td = document.createElement('td');
          td.append(...inlineNodes(c));
          tr2.appendChild(td);
        }
        table.appendChild(tr2);
      }
      out.push(table);
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      const ordered = /^\s*\d/.test(l);
      const items = [];
      while (i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, ''));
        } else {
          items[items.length - 1] += ' ' + lines[i].trim();
        }
        i++;
      }
      const list = document.createElement(ordered ? 'ol' : 'ul');
      for (const t of items) {
        const li = document.createElement('li');
        li.append(...inlineNodes(t));
        list.appendChild(li);
      }
      out.push(list);
      continue;
    }
    if (/^>\s?/.test(l)) {
      const q = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        q.push(lines[i++].replace(/^>\s?/, ''));
      }
      const bq = document.createElement('blockquote');
      bq.append(...inlineNodes(q.join(' ')));
      out.push(bq);
      continue;
    }
    if (!l.trim()) {
      i++;
      continue;
    }
    const p = [];
    while (i < lines.length && lines[i].trim() && !/^(\s{0,3}(```|~~~)|#{1,6}\s|>|\s*([-*+]|\d+[.)])\s+|\s*\|)/.test(lines[i])) {
      p.push(lines[i++]);
    }
    if (!p.length) {
      p.push(lines[i++]);
    }
    const para = document.createElement('p');
    for (let k = 0; k < p.length; k++) {
      if (k > 0) {
        para.appendChild(document.createElement('br'));
      }
      para.append(...inlineNodes(p[k]));
    }
    out.push(para);
  }
  return out;
}

/**
 * Open a task's pop-up.
 * @param {object} task
 */
function openPop(task) {
  pop = { slug: task.slug, thread: null, input: null, titleInput: null, promptInput: null, note: null, chat: null, records: null, cap: null, last: '', lastRec: null };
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

    const seg = document.createElement('div');
    seg.className = 'seg text';
    const thumb = document.createElement('span');
    thumb.className = 'thumb';
    seg.appendChild(thumb);
    for (const [val, label] of [['chat', 'Chat'], ['log', 'Log'], ['decisions', 'Decisions']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.val = val;
      b.textContent = label;
      seg.appendChild(b);
    }
    head.appendChild(seg);
    popSeg = seg;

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

    const records = document.createElement('div');
    records.className = 'records';
    const md = document.createElement('div');
    md.className = 'md';
    records.appendChild(md);
    const cap = document.createElement('p');
    cap.className = 'caption';
    popBody.append(head, cap, chat, records);

    pop.thread = thread;
    pop.input = ta;
    pop.chat = chat;
    pop.records = records;
    pop.cap = cap;

    if (task.status === 'building') {
      const note = document.createElement('p');
      note.className = 'mergenote';
      note.hidden = true;
      compose.prepend(note);
      pop.note = note;
    }

    const changes = document.createElement('button');
    changes.type = 'button';
    changes.textContent = 'Changes';
    changes.addEventListener('click', () => {
      openDiff(task);
    });
    popActs.appendChild(changes);

    if (task.status === 'building') {
      const mergeBtn = document.createElement('button');
      mergeBtn.type = 'button';
      mergeBtn.className = 'primary';
      mergeBtn.textContent = 'Check and merge';
      mergeBtn.title = "Runs the repo's check on this branch and merges it into main locally. Nothing is pushed.";
      mergeBtn.addEventListener('click', () => {
        mergeTask(task, mergeBtn);
      });
      popActs.appendChild(mergeBtn);
    }

    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-val]');
      if (b === null) {
        return;
      }
      popMode = b.dataset.val;
      try {
        localStorage.setItem('popMode', popMode);
      } catch {
        // private mode or blocked storage: just this visit
      }
      placePopSeg();
      showPopTab();
      refreshPop();
    });
    showPopTab();
    requestAnimationFrame(placePopSeg);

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
  if (pop.note !== null) {
    pop.note.hidden = true;
  }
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

/**
 * Fit the compose box to its content, up to its max height.
 */
function fitCompose() {
  const ta = pop.input;
  ta.style.height = 'auto';
  ta.style.height = `${Math.min(ta.scrollHeight, 262)}px`;
}

/**
 * Check and merge the open building task.
 * @param {object} task
 * @param {HTMLButtonElement} btn
 */
async function mergeTask(task, btn) {
  if (!(await ask(`Check and merge “${task.title}”?`, "Runs the repo's check on the branch, then merges it into main locally. Nothing is pushed.", 'Check and merge'))) {
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Checking…';
  const note = pop.note;
  note.hidden = true;
  let merged = false;
  let drafted = false;
  try {
    const res = await fetch(`/api/tasks/${encodeURIComponent(task.slug)}/merge`, { method: 'POST' });
    if (!res.ok) {
      note.textContent = await serverError(res);
    } else {
      const r = await res.json();
      if (r.merged === true) {
        merged = true;
      } else if (r.merged === false && r.reason === 'check') {
        note.textContent = 'The check failed. A message for the agent is ready below.';
        pop.input.value = r.draft;
        drafted = true;
      } else if (r.merged === false && r.reason === 'conflict') {
        const n = Array.isArray(r.files) ? r.files.length : 0;
        note.textContent = `Merging conflicts in ${n} ${n === 1 ? 'file' : 'files'}. A message for the agent is ready below.`;
        pop.input.value = r.draft;
        drafted = true;
      } else {
        note.textContent = 'Unexpected response from the server.';
      }
    }
  } catch {
    note.textContent = 'Could not reach the server.';
  }
  if (merged) {
    popDlg.close();
    refresh();
    return;
  }
  if (drafted) {
    fitCompose();
    pop.input.focus();
  }
  note.hidden = false;
  btn.disabled = false;
  btn.textContent = 'Check and merge';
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

askDlg.addEventListener('close', () => {
  askDlg.classList.remove('in');
  popDlg.classList.remove('under');
});

for (const el of askDlg.querySelectorAll('[data-close]')) {
  el.addEventListener('click', () => {
    askDlg.close();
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

// ---------- Changes: a started task's diff ----------

/** The open diff's state. @type {{ files: object[], patch: string } | null} */
let diffData = null;

/** Split or unified, remembered across visits. */
let diffMode = 'split';
try {
  diffMode = localStorage.getItem('diffMode') || 'split';
} catch {
  // private mode or blocked storage: keep the default
}

/** Bumped when a diff is opened, so a slow fetch can't overwrite a newer one. */
let diffSeq = 0;

/** The status letter's class. */
const DIFF_STATUS = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed' };

/**
 * Open a task's Changes view.
 * @param {object} task
 */
/**
 * Split a path at its last slash: the folder part (grey) in an <i>, the file name after it.
 * @param {HTMLElement} el
 * @param {string} path
 */
function splitPath(el, path) {
  const k = path.lastIndexOf('/');
  if (k >= 0) {
    const i = document.createElement('i');
    i.textContent = path.slice(0, k + 1);
    el.append(i, path.slice(k + 1));
  } else {
    el.textContent = path;
  }
}

async function openDiff(task) {
  const seq = ++diffSeq;
  diffTitle.textContent = `Changes in “${task.title}”`;
  diffSum.textContent = 'Loading…';
  diffFiles.replaceChildren();
  diffMain.replaceChildren();
  diffDlg.showModal();
  diffDlg.classList.add('in');
  requestAnimationFrame(placeDiffSeg);
  const res = await fetch(`/api/tasks/${encodeURIComponent(task.slug)}/diff`);
  if (seq !== diffSeq) {
    return; // another diff was opened meanwhile
  }
  if (!res.ok) {
    diffSum.textContent = '';
    const note = document.createElement('div');
    note.className = 'dnote';
    note.textContent = await serverError(res);
    diffMain.appendChild(note);
    return;
  }
  const r = await res.json();
  diffData = { files: r.files, patch: r.patch };
  const add = r.files.reduce((s, x) => s + (x.added || 0), 0);
  const del = r.files.reduce((s, x) => s + (x.removed || 0), 0);
  diffSum.replaceChildren();
  if (r.files.length) {
    diffSum.append(`${r.files.length} ${r.files.length === 1 ? 'file' : 'files'} · `);
    const ba = document.createElement('b');
    ba.className = 'da';
    ba.textContent = `+${add}`;
    const bd = document.createElement('b');
    bd.className = 'dd';
    bd.textContent = `−${del}`;
    diffSum.append(ba, ' ', bd);
  }
  if (!r.files.length) {
    const note = document.createElement('div');
    note.className = 'dnote';
    note.textContent = 'No changes yet';
    diffMain.appendChild(note);
    return;
  }
  const parsed = parsePatch(r.patch);
  for (const x of parsed) {
    const f = r.files.find((y) => y.path === x.path);
    if (f !== undefined) {
      f.hunks = x.hunks;
    }
  }
  r.files.forEach((x, i) => {
    const word = DIFF_STATUS[x.status] || x.status;
    const a = document.createElement('a');
    a.href = '#';
    a.dataset.i = String(i);
    a.title = `${word[0].toUpperCase()}${word.slice(1)} ${x.path}`;
    const dst = document.createElement('span');
    dst.className = `dst ${DIFF_STATUS[x.status] || ''}`;
    dst.textContent = x.status[0].toUpperCase();
    dst.title = `${word[0].toUpperCase()}${word.slice(1)} ${x.path}`;
    const nm = document.createElement('span');
    nm.className = 'nm';
    splitPath(nm, x.path);
    const count = document.createElement('span');
    count.className = 'dcount';
    const ba = document.createElement('b');
    ba.className = 'da';
    ba.textContent = `+${x.added || 0}`;
    const bd = document.createElement('b');
    bd.className = 'dd';
    bd.textContent = `−${x.removed || 0}`;
    count.append(ba, ' ', bd);
    a.append(dst, nm, count);
    diffFiles.appendChild(a);

    const sec = document.createElement('section');
    sec.className = 'dfile';
    sec.dataset.i = String(i);
    const head = document.createElement('div');
    head.className = 'dhead';
    head.dataset.fold = '';
    const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chev.classList.add('chev');
    chev.setAttribute('viewBox', '0 0 16 16');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M4 6l4 4 4-4');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    chev.appendChild(path);
    const dst2 = document.createElement('span');
    dst2.className = `dst ${DIFF_STATUS[x.status] || ''}`;
    dst2.textContent = x.status[0].toUpperCase();
    dst2.title = `${word[0].toUpperCase()}${word.slice(1)} ${x.path}`;
    const p = document.createElement('span');
    p.className = 'p';
    splitPath(p, x.path);
    const grow = document.createElement('span');
    grow.className = 'grow';
    const count2 = document.createElement('span');
    count2.className = 'dcount';
    const ba2 = document.createElement('b');
    ba2.className = 'da';
    ba2.textContent = `+${x.added || 0}`;
    const bd2 = document.createElement('b');
    bd2.className = 'dd';
    bd2.textContent = `−${x.removed || 0}`;
    count2.append(ba2, ' ', bd2);
    const t = (x.added || 0) + (x.removed || 0);
    const g = t ? Math.round((x.added || 0) / t * 5) : 0;
    const r = t ? Math.min(5 - g, Math.ceil((x.removed || 0) / t * 5)) : 0;
    const bar = document.createElement('span');
    bar.className = 'dbar';
    for (let k = 0; k < 5; k++) {
      const s = document.createElement('s');
      if (k < g) {
        s.className = 'a';
      } else if (k < g + r) {
        s.className = 'd';
      }
      bar.appendChild(s);
    }
    count2.append(bar);
    head.append(chev, dst2, p, grow, count2);
    const body = document.createElement('div');
    body.className = 'dbody';
    sec.append(head, body);
    if (!x.hunks || !x.hunks.length) {
      sec.classList.add('shut');
    }
    diffMain.appendChild(sec);
    if (!sec.classList.contains('shut')) {
      drawFile(sec);
    }
  });
}

/**
 * Parse a git unified diff patch into files with hunks.
 * @param {string} patch
 * @returns {{ path: string, hunks: { ctx: string, raw: string, lines: (string | ?number)[][] }[] }[]}
 */
function parsePatch(patch) {
  const files = [];
  const lines = patch.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (raw.startsWith('diff --git ')) {
      files.push({ path: raw.slice('diff --git '.length).split(' b/')[0].slice(2), hunks: [] });
      continue;
    }
    const cur = files[files.length - 1];
    if (cur === undefined || !raw.startsWith('@@ ')) {
      continue;
    }
    const m = raw.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/);
    if (m === null) {
      continue;
    }
    let o = Number(m[1]);
    let n = Number(m[3]);
    const hunk = { ctx: m[5].trim(), raw, o, n, lines: [] };
    for (i++; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith('diff --git ') || l.startsWith('@@ ')) {
        i--;
        break;
      }
      if (l.startsWith('\\')) {
        continue;
      } else if (l.startsWith('-')) {
        hunk.lines.push(['-', o, null, l.slice(1)]);
        o++;
      } else if (l.startsWith('+')) {
        hunk.lines.push(['+', null, n, l.slice(1)]);
        n++;
      } else if (l.startsWith(' ')) {
        hunk.lines.push([' ', o, n, l.slice(1)]);
        o++;
        n++;
      } else {
        break;
      }
    }
    cur.hunks.push(hunk);
  }
  return files;
}

/**
 * One file's lines, drawn when it's first opened (and again for Split/Unified).
 * @param {HTMLElement} el
 */
function drawFile(el) {
  const x = diffData.files[el.dataset.i];
  const body = el.querySelector('.dbody');
  if (!x.hunks || !x.hunks.length) {
    const note = document.createElement('div');
    note.className = 'dnote';
    note.textContent = 'No changes to its lines';
    body.replaceChildren(note);
    return;
  }
  const split = diffMode === 'split' && innerWidth > 900; // narrower is too tight to sit side by side
  const table = document.createElement('table');
  table.className = `dt ${split ? 'split' : 'unified'}`;
  const colN = document.createElement('col');
  colN.className = 'n';
  const colC = document.createElement('col');
  const colN2 = document.createElement('col');
  colN2.className = 'n';
  const colC2 = document.createElement('col');
  if (split) {
    table.append(colN, colC, colN2, colC2);
  } else {
    table.append(colN, colN2, colC);
  }
  for (const h of x.hunks) {
    const tr = document.createElement('tr');
    tr.className = 'hunk';
    const td = document.createElement('td');
    td.colSpan = split ? 4 : 3;
    const ctx = h.ctx ? ` ${h.ctx}` : '';
    td.textContent = `@@ −${h.o === 0 ? h.n : h.o} +${h.n} @@${ctx}`;
    tr.appendChild(td);
    table.appendChild(tr);
    const runs = changeRuns(h);
    const words = [];
    for (const rs of runs) {
      for (const [d, a, same] of rs) {
        if (same) {
          words[d] = same[0];
          words[a] = same[1];
        }
      }
    }
    if (!split) {
      h.lines.forEach((l, i) => {
        const k = l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '';
        const tr2 = document.createElement('tr');
        tr2.append(num(k, l[1]), num(k, l[2]), cell(k, l[3], words[i]));
        table.appendChild(tr2);
      });
      continue;
    }
    // Split: context on both sides; a run of removed lines sits beside the added lines that follow it.
    for (let i = 0, r = 0; i < h.lines.length;) {
      if (h.lines[i][0] === ' ') {
        const l = h.lines[i];
        const tr2 = document.createElement('tr');
        tr2.append(num('', l[1]), cell('', l[3]), num('', l[2]), cell('', l[3]));
        table.appendChild(tr2);
        i++;
        continue;
      }
      const run = runs[r++];
      i = Math.max(...run.flat().filter((n) => typeof n === 'number')) + 1;
      for (const [d, a] of run) {
        const tr2 = document.createElement('tr');
        if (d === undefined) {
          tr2.append(emptyNum(), emptyCell());
        } else {
          tr2.append(num('del', h.lines[d][1]), cell('del', h.lines[d][3], words[d]));
        }
        if (a === undefined) {
          tr2.append(emptyNum(), emptyCell());
        } else {
          tr2.append(num('add', h.lines[a][2]), cell('add', h.lines[a][3], words[a]));
        }
        table.appendChild(tr2);
      }
    }
  }
  body.replaceChildren(table);
  markWords(body);
}

/**
 * A line-number cell.
 * @param {string} cls
 * @param {?number} n
 * @returns {HTMLTableCellElement}
 */
function num(cls, n) {
  const td = document.createElement('td');
  td.className = `n ${cls}`;
  td.textContent = n || '';
  return td;
}

/**
 * A code cell.
 * @param {string} cls
 * @param {string} text
 * @param {?string} w
 * @returns {HTMLTableCellElement}
 */
function cell(cls, text, w) {
  const td = document.createElement('td');
  td.className = `c ${cls}`;
  td.textContent = text;
  if (w) {
    td.dataset.w = w;
  }
  return td;
}

/**
 * An empty line-number cell, for the side of a split pair that has no line.
 * @returns {HTMLTableCellElement}
 */
function emptyNum() {
  const td = document.createElement('td');
  td.className = 'n e';
  return td;
}

/**
 * An empty code cell, for the side of a split pair that has no line.
 * @returns {HTMLTableCellElement}
 */
function emptyCell() {
  const td = document.createElement('td');
  td.className = 'c e';
  return td;
}

// Each run of removed lines and the added lines after it, as rows of
// [removed, added, same]. A removed line sits beside the added line it most
// resembles (most shared start and end), and `same` then holds the changed
// part of each, "start,end", widened to whole words. Lines that don't
// resemble anything are zipped side by side in order, as GitHub does.
function changeRuns(h) {
  const L = h.lines, runs = [];
  for (let i = 0; i < L.length;) {
    if (L[i][0] === ' ') { i++; continue; }
    const dels = []; while (i < L.length && L[i][0] === '-') dels.push(i++);
    const adds = []; while (i < L.length && L[i][0] === '+') adds.push(i++);
    const rows = []; let ai = 0, pend = [];
    const flush = (upto) => { const pa = adds.slice(ai, upto); for (let k = 0; k < Math.max(pend.length, pa.length); k++) rows.push([pend[k], pa[k]]); pend = []; ai = upto; };
    // best match is a scan of every later added line, so a huge rewritten block (>200x200) just zips in order
    const look = dels.length * adds.length <= 40000;
    for (const d of dels) {
      let best = -1, bs = 0, bc = null;
      if (look) for (let k = ai; k < adds.length; k++) { const c = common(L[d][3], L[adds[k]][3]); if (c.score > bs) { bs = c.score; best = k; bc = c; } }
      if (bs >= 0.5) { flush(best); rows.push([d, adds[best], bc.marks]); ai = best + 1; } else pend.push(d);
    }
    flush(adds.length);
    runs.push(rows);
  }
  return runs;
}

function common(a, b) {
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const score = (s + e) / Math.max(a.length, b.length, 1);
  // Widen to whole words: only when the cut is inside a word.
  const w = (c) => /\w/.test(c || '');
  while (s > 0 && w(a[s - 1]) && (w(a[s]) || w(b[s]))) s--;
  while (e > 0 && w(a[a.length - e]) && (w(a[a.length - e - 1]) || w(b[b.length - e - 1]))) e--;
  // Only whitespace or nothing changed, or nothing left in common: no marks.
  const marks = s + e >= 4 && !(a.length === b.length && a.length === s + e) ? [`${s},${a.length - e}`, `${s},${b.length - e}`] : null;
  return { score, marks };
}

// Marks changed words with the CSS Custom Highlight API: ranges over the text,
// so the syntax colours' spans are left alone.
const hiAdd = window.Highlight && new Highlight(), hiDel = window.Highlight && new Highlight();
if (hiAdd) { CSS.highlights.set('dadd', hiAdd); CSS.highlights.set('ddel', hiDel); }
function markWords(body) {
  if (!hiAdd) return;
  for (const td of body.querySelectorAll('td[data-w]')) {
    const [s, e] = td.dataset.w.split(',').map(Number); if (e <= s) continue;
    const r = new Range(), walk = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
    let at = 0, n, set = 0;
    while ((n = walk.nextNode()) && set < 2) {
      const len = n.data.length;
      if (!set && s <= at + len) { r.setStart(n, s - at); set = 1; }
      if (set === 1 && e <= at + len) { r.setEnd(n, e - at); set = 2; }
      at += len;
    }
    if (set === 2) (td.classList.contains('add') ? hiAdd : hiDel).add(r);
  }
}

/**
 * Slide a segmented control's thumb under the chosen mode.
 * @param {HTMLElement} seg
 * @param {string} mode
 */
function placeSeg(seg, mode) {
  const on = seg.querySelector(`[data-val="${mode}"]`);
  const thumb = seg.querySelector('.thumb');
  if (on === null) {
    return;
  }
  thumb.style.left = `${on.offsetLeft}px`;
  thumb.style.width = `${on.offsetWidth}px`;
  for (const b of seg.querySelectorAll('button')) {
    b.classList.toggle('on', b === on);
  }
}

/**
 * Slide the Changes view's thumb under Split or Unified.
 */
function placeDiffSeg() {
  placeSeg(diffSeg, diffMode);
}

/**
 * Slide the pop-up's thumb under Chat, Log or Decisions.
 */
function placePopSeg() {
  placeSeg(popSeg, popMode);
}

diffFiles.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-i]');
  if (a === null) {
    return;
  }
  e.preventDefault();
  const el = diffMain.querySelector(`.dfile[data-i="${a.dataset.i}"]`);
  if (el !== null && el.classList.contains('shut')) {
    el.classList.remove('shut');
    drawFile(el);
  }
  el?.scrollIntoView({ block: 'start' });
});

diffMain.addEventListener('click', (e) => {
  const h = e.target.closest('[data-fold]');
  if (h === null) {
    return;
  }
  const el = h.closest('.dfile');
  el.classList.toggle('shut');
  if (!el.classList.contains('shut')) {
    drawFile(el);
  }
});

diffSeg.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-val]');
  if (b === null) {
    return;
  }
  diffMode = b.dataset.val;
  try {
    localStorage.setItem('diffMode', diffMode);
  } catch {
    // private mode or blocked storage: just this visit
  }
  placeDiffSeg();
  for (const el of diffMain.querySelectorAll('.dfile')) {
    drawFile(el);
  }
});

// Redraw when the window crosses the 900px breakpoint: narrow screens always draw unified.
matchMedia('(max-width: 900px)').addEventListener('change', () => {
  for (const el of diffMain.querySelectorAll('.dfile')) {
    drawFile(el);
  }
});

diffDlg.addEventListener('close', () => {
  diffDlg.classList.remove('in');
  hiAdd?.clear();
  hiDel?.clear();
  diffMain.replaceChildren();
  diffData = null;
});

for (const el of diffDlg.querySelectorAll('[data-close]')) {
  el.addEventListener('click', () => {
    diffDlg.close();
  });
}

refresh();
setInterval(refresh, 3000);
