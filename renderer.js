// ---------- Хранилище ----------
const ENGINES = {
  duckduckgo: 'https://duckduckgo.com/?q=%s',
  google: 'https://www.google.com/search?q=%s',
  yandex: 'https://yandex.ru/search/?text=%s',
  bing: 'https://www.bing.com/search?q=%s'
};

const DEFAULT_SETTINGS = {
  engine: 'duckduckgo',
  custom: '',
  home: 'https://duckduckgo.com',
  theme: 'system',
  bmbar: true
};

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* диск полон / запрещено */ }
}

let settings = Object.assign({}, DEFAULT_SETTINGS, load('nebrow.settings', {}));
let bookmarks = load('nebrow.bookmarks', []);   // [{ url, title }]
let history = load('nebrow.history', []);       // [{ url, title, time }], новые в начале
if (!Array.isArray(bookmarks)) bookmarks = [];
if (!Array.isArray(history)) history = [];

const HISTORY_LIMIT = 2000;

function searchTemplate() {
  if (settings.engine === 'custom' && validTemplate(settings.custom)) return settings.custom;
  return ENGINES[settings.engine] || ENGINES.duckduckgo;
}
function validTemplate(t) {
  return /^https?:\/\/\S+$/i.test(t) && t.includes('%s');
}
function homeUrl() {
  return /^https?:\/\//i.test(settings.home) ? settings.home : DEFAULT_SETTINGS.home;
}

// ---------- Элементы ----------
const tabsEl = document.getElementById('tabs');
const viewsEl = document.getElementById('views');
const urlInput = document.getElementById('url');
const backBtn = document.getElementById('back');
const forwardBtn = document.getElementById('forward');
const reloadBtn = document.getElementById('reload');
const newTabBtn = document.getElementById('new-tab');
const starBtn = document.getElementById('star');
const menuBtn = document.getElementById('menu-btn');
const dlBtn = document.getElementById('downloads-btn');

let tabs = [];
let activeId = null;
let counter = 0;

// ---------- Адрес / поиск ----------
function normalize(input) {
  input = input.trim();
  if (!input) return homeUrl();
  if (/^https?:\/\//i.test(input)) return input;
  const looksLikeHost =
    /^localhost(:\d+)?(\/.*)?$/i.test(input) ||
    /^(\d{1,3}\.){3}\d{1,3}(:\d+)?(\/.*)?$/.test(input) ||
    /^[^\s/]+\.[^\s/]{2,}(:\d+)?(\/.*)?$/.test(input);
  if (looksLikeHost) return 'https://' + input;
  return searchTemplate().replace('%s', encodeURIComponent(input));
}

// ---------- Вкладки ----------
function getTab(id) { return tabs.find((t) => t.id === id); }
function activeTab() { return getTab(activeId); }

function createTab(url) {
  const id = ++counter;

  const view = document.createElement('webview');
  view.setAttribute('partition', 'persist:main');
  view.setAttribute('allowpopups', '');
  view.src = normalize(url == null ? homeUrl() : url);

  const tabEl = document.createElement('div');
  tabEl.className = 'tab';
  tabEl.innerHTML =
    '<img hidden alt="" /><span class="title">Новая вкладка</span>' +
    '<button class="close" title="Закрыть (Ctrl+W)">×</button>';

  const tab = {
    id, view, tabEl,
    icon: tabEl.querySelector('img'),
    titleEl: tabEl.querySelector('.title'),
    title: ''
  };

  tabEl.addEventListener('click', () => activateTab(id));
  tabEl.addEventListener('auxclick', (e) => { if (e.button === 1) closeTab(id); });
  tabEl.querySelector('.close').addEventListener('click', (e) => {
    e.stopPropagation();
    closeTab(id);
  });

  view.addEventListener('page-title-updated', (e) => {
    tab.title = e.title || '';
    tab.titleEl.textContent = e.title || 'Без названия';
    updateHistoryTitle(safeUrl(tab), tab.title);
  });
  view.addEventListener('page-favicon-updated', (e) => {
    if (e.favicons && e.favicons[0]) {
      tab.icon.src = e.favicons[0];
      tab.icon.hidden = false;
    }
  });
  view.addEventListener('did-navigate', (e) => {
    addHistory(e.url, tab.title);
    if (id === activeId) syncToolbar();
  });
  view.addEventListener('did-navigate-in-page', (e) => {
    if (e.isMainFrame !== false) addHistory(e.url, tab.title);
    if (id === activeId) syncToolbar();
  });
  view.addEventListener('did-start-loading', () => { tab.loading = true; if (id === activeId) syncToolbar(); });
  view.addEventListener('did-stop-loading', () => { tab.loading = false; if (id === activeId) syncToolbar(); });

  tabs.push(tab);
  tabsEl.appendChild(tabEl);
  viewsEl.appendChild(view);
  activateTab(id);
  return tab;
}

function safeUrl(tab) {
  try { return tab.view.getURL(); } catch (_) { return ''; }
}

function activateTab(id) {
  activeId = id;
  for (const t of tabs) {
    const on = t.id === id;
    t.tabEl.classList.toggle('active', on);
    t.view.classList.toggle('active', on);
  }
  syncToolbar();
}

function closeTab(id) {
  const idx = tabs.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const [tab] = tabs.splice(idx, 1);
  tab.tabEl.remove();
  tab.view.remove();
  if (tabs.length === 0) {
    createTab();
  } else if (id === activeId) {
    activateTab(tabs[Math.max(0, idx - 1)].id);
  }
}

function switchTab(delta) {
  if (tabs.length < 2) return;
  const idx = tabs.findIndex((t) => t.id === activeId);
  activateTab(tabs[(idx + delta + tabs.length) % tabs.length].id);
}

// ---------- Панель инструментов ----------
function syncToolbar() {
  const tab = activeTab();
  if (!tab) return;
  let url = '', canBack = false, canForward = false;
  try {
    url = tab.view.getURL();
    canBack = tab.view.canGoBack();
    canForward = tab.view.canGoForward();
  } catch (_) { /* webview ещё не готов */ }
  if (document.activeElement !== urlInput) urlInput.value = url;
  backBtn.disabled = !canBack;
  forwardBtn.disabled = !canForward;
  reloadBtn.textContent = tab.loading ? '✕' : '⟳';
  syncStar(url);
}

function navigate(input) {
  const tab = activeTab();
  if (tab) tab.view.loadURL(normalize(input));
}

function goBack() { const t = activeTab(); if (t && t.view.canGoBack()) t.view.goBack(); }
function goForward() { const t = activeTab(); if (t && t.view.canGoForward()) t.view.goForward(); }
function reloadOrStop() {
  const t = activeTab();
  if (!t) return;
  if (t.loading) t.view.stop(); else t.view.reload();
}
function reloadPage() { const t = activeTab(); if (t) t.view.reload(); }

urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    navigate(urlInput.value);
    urlInput.blur();
  }
});
urlInput.addEventListener('focus', () => urlInput.select());

backBtn.addEventListener('click', goBack);
forwardBtn.addEventListener('click', goForward);
reloadBtn.addEventListener('click', reloadOrStop);
newTabBtn.addEventListener('click', newTab);

function newTab() { createTab(); urlInput.focus(); }

// ---------- История ----------
function isRealUrl(url) { return /^https?:\/\//i.test(url || ''); }

function addHistory(url, title) {
  if (!isRealUrl(url)) return;
  if (history[0] && history[0].url === url && Date.now() - history[0].time < 5000) {
    if (title) history[0].title = title;
  } else {
    history.unshift({ url, title: title || '', time: Date.now() });
    if (history.length > HISTORY_LIMIT) history.length = HISTORY_LIMIT;
  }
  save('nebrow.history', history);
  if (!historyPanel.hidden) renderHistory();
}

function updateHistoryTitle(url, title) {
  if (!url || !title) return;
  const entry = history.find((h) => h.url === url);
  if (entry && !entry.title) {
    entry.title = title;
    save('nebrow.history', history);
  } else if (entry && entry === history[0]) {
    entry.title = title;
    save('nebrow.history', history);
  }
}

function clearHistory() {
  history = [];
  save('nebrow.history', history);
  renderHistory();
}

function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Сегодня';
  if (d.toDateString() === y.toDateString()) return 'Вчера';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

function hhmm(ts) {
  return new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function itemRow(url, title, extra, onOpen, onDelete) {
  const row = document.createElement('div');
  row.className = 'item';

  const open = document.createElement('button');
  open.className = 'open';
  open.title = url;
  const t = document.createElement('span');
  t.className = 't';
  t.textContent = title || url;
  const u = document.createElement('span');
  u.className = 'u';
  u.textContent = url;
  open.append(t, u);
  open.addEventListener('click', onOpen);
  row.append(open);

  if (extra) {
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = extra;
    row.append(time);
  }

  const del = document.createElement('button');
  del.className = 'del';
  del.textContent = '×';
  del.title = 'Удалить';
  del.addEventListener('click', onDelete);
  row.append(del);
  return row;
}

function emptyMsg(text) {
  const el = document.createElement('div');
  el.className = 'list-empty';
  el.textContent = text;
  return el;
}

function renderHistory() {
  const q = histSearch.value.trim().toLowerCase();
  const items = q
    ? history.filter((h) => (h.title || '').toLowerCase().includes(q) || h.url.toLowerCase().includes(q))
    : history;

  histList.replaceChildren();
  if (items.length === 0) {
    histList.append(emptyMsg(q ? 'Ничего не найдено' : 'История пуста'));
    return;
  }

  let lastDay = '';
  for (const h of items.slice(0, 300)) {
    const label = dayLabel(h.time);
    if (label !== lastDay) {
      lastDay = label;
      const d = document.createElement('div');
      d.className = 'day';
      d.textContent = label;
      histList.append(d);
    }
    histList.append(itemRow(
      h.url, h.title, hhmm(h.time),
      () => { openUrl(h.url); closePanels(); },
      () => {
        history = history.filter((x) => x !== h);
        save('nebrow.history', history);
        renderHistory();
      }
    ));
  }
}

// ---------- Закладки ----------
function isBookmarked(url) { return bookmarks.some((b) => b.url === url); }

function syncStar(url) {
  const on = isBookmarked(url);
  starBtn.textContent = on ? '★' : '☆';
  starBtn.classList.toggle('on', on);
  starBtn.title = on ? 'Убрать из закладок (Ctrl+D)' : 'Добавить в закладки (Ctrl+D)';
}

function toggleBookmark() {
  const tab = activeTab();
  if (!tab) return;
  const url = safeUrl(tab);
  if (!isRealUrl(url)) return;
  if (isBookmarked(url)) {
    bookmarks = bookmarks.filter((b) => b.url !== url);
  } else {
    bookmarks.push({ url, title: tab.title || url });
  }
  save('nebrow.bookmarks', bookmarks);
  syncStar(url);
  renderBookmarks();
}

function removeBookmark(url) {
  bookmarks = bookmarks.filter((b) => b.url !== url);
  save('nebrow.bookmarks', bookmarks);
  const tab = activeTab();
  syncStar(tab ? safeUrl(tab) : '');
  renderBookmarks();
}

function openUrl(url) {
  const tab = activeTab();
  if (tab) tab.view.loadURL(url); else createTab(url);
}

function renderBookmarks() {
  // панель под адресной строкой
  bmBar.replaceChildren();
  if (bookmarks.length === 0) {
    const e = document.createElement('span');
    e.className = 'bm-empty';
    e.textContent = 'Закладок пока нет — нажмите ☆ в адресной строке';
    bmBar.append(e);
  }
  for (const b of bookmarks) {
    const btn = document.createElement('button');
    btn.className = 'bm';
    btn.textContent = b.title || b.url;
    btn.title = b.url;
    btn.addEventListener('click', () => openUrl(b.url));
    btn.addEventListener('auxclick', (e) => { if (e.button === 1) createTab(b.url); });
    bmBar.append(btn);
  }

  // список в панели
  bmList.replaceChildren();
  if (bookmarks.length === 0) {
    bmList.append(emptyMsg('Закладок пока нет'));
    return;
  }
  for (const b of bookmarks) {
    bmList.append(itemRow(
      b.url, b.title, '',
      () => { openUrl(b.url); closePanels(); },
      () => removeBookmark(b.url)
    ));
  }
}

starBtn.addEventListener('click', toggleBookmark);

// ---------- Загрузки ----------
const dlPanel = document.getElementById('downloads-panel');
const dlList = document.getElementById('downloads-list');
const dlRows = new Map();

function formatBytes(bytes) {
  if (!bytes || bytes < 0) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return (i === 0 ? bytes : bytes.toFixed(1)) + ' ' + units[i];
}

function makeButton(text, onClick) {
  const b = document.createElement('button');
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

function renderDownload(d) {
  let row = dlRows.get(d.id);

  if (!row) {
    const empty = dlList.querySelector('.dl-empty');
    if (empty) empty.remove();

    const el = document.createElement('div');
    el.className = 'dl-row';
    const name = document.createElement('div');
    name.className = 'dl-name';
    const bar = document.createElement('progress');
    bar.max = 100;
    const status = document.createElement('div');
    status.className = 'dl-status';
    const actions = document.createElement('div');
    actions.className = 'dl-actions';
    el.append(name, bar, status, actions);
    dlList.prepend(el);

    row = { el, name, bar, status, actions, kind: null };
    dlRows.set(d.id, row);
    openPanel('downloads');
  }

  row.name.textContent = d.name;
  row.name.title = d.name;

  if (d.total > 0) {
    row.bar.value = Math.min(100, (d.received / d.total) * 100);
  } else {
    row.bar.removeAttribute('value'); // размер неизвестен — «бегущая» полоса
  }

  const active = d.state === 'progressing' || d.state === 'paused';
  row.bar.hidden = !active;

  if (d.state === 'progressing') {
    row.status.textContent = d.total > 0
      ? formatBytes(d.received) + ' из ' + formatBytes(d.total)
      : formatBytes(d.received);
  } else if (d.state === 'paused') {
    row.status.textContent = 'Пауза · ' + formatBytes(d.received);
  } else if (d.state === 'completed') {
    row.status.textContent = 'Готово · ' + formatBytes(d.total || d.received);
  } else if (d.state === 'cancelled') {
    row.status.textContent = 'Отменено';
  } else {
    row.status.textContent = 'Ошибка загрузки';
  }

  const kind = active ? 'active' : d.state;
  if (row.kind !== kind) {
    row.kind = kind;
    row.actions.replaceChildren();
    if (active) {
      row.actions.append(makeButton('Отмена', () => window.browserApi.cancelDownload(d.id)));
    } else if (d.state === 'completed') {
      row.actions.append(
        makeButton('Открыть', () => window.browserApi.openDownload(d.id)),
        makeButton('В папке', () => window.browserApi.showDownload(d.id))
      );
    }
  }
}

window.browserApi.onDownloadUpdate(renderDownload);

// ---------- Панели и меню ----------
const menuEl = document.getElementById('menu');
const bmBar = document.getElementById('bmbar');
const bmPanel = document.getElementById('bookmarks-panel');
const bmList = document.getElementById('bm-list');
const historyPanel = document.getElementById('history-panel');
const histList = document.getElementById('hist-list');
const histSearch = document.getElementById('hist-search');

const PANELS = {
  menu: { el: menuEl, btn: menuBtn },
  downloads: { el: dlPanel, btn: dlBtn },
  bookmarks: { el: bmPanel, btn: menuBtn },
  history: { el: historyPanel, btn: menuBtn }
};

function closePanels() {
  for (const p of Object.values(PANELS)) p.el.hidden = true;
  menuBtn.classList.remove('active');
  dlBtn.classList.remove('active');
}

function openPanel(name) {
  closePanels();
  const p = PANELS[name];
  p.el.hidden = false;
  if (name === 'downloads') dlBtn.classList.add('active');
  else menuBtn.classList.add('active');
  if (name === 'history') { histSearch.value = ''; renderHistory(); histSearch.focus(); }
  if (name === 'bookmarks') renderBookmarks();
}

function togglePanel(name) {
  if (PANELS[name].el.hidden) openPanel(name); else closePanels();
}

menuBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePanel('menu'); });
dlBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePanel('downloads'); });

menuEl.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-action]');
  if (!b) return;
  const a = b.dataset.action;
  if (a === 'settings') { closePanels(); openSettings(); }
  else openPanel(a);
});

document.addEventListener('click', (e) => {
  for (const p of Object.values(PANELS)) {
    if (!p.el.hidden && (p.el.contains(e.target) || p.btn.contains(e.target))) return;
  }
  closePanels();
});

histSearch.addEventListener('input', renderHistory);
document.getElementById('hist-clear').addEventListener('click', clearHistory);

// ---------- Настройки ----------
const settingsEl = document.getElementById('settings');
const setEngine = document.getElementById('set-engine');
const setCustom = document.getElementById('set-custom');
const setHome = document.getElementById('set-home');
const setTheme = document.getElementById('set-theme');
const setBmbar = document.getElementById('set-bmbar');
const customRow = document.getElementById('custom-row');
const setError = document.getElementById('set-error');

function applyTheme() {
  const root = document.documentElement;
  if (settings.theme === 'light' || settings.theme === 'dark') root.dataset.theme = settings.theme;
  else delete root.dataset.theme;
  window.browserApi.setTheme(settings.theme);
}

function applyBmbar() {
  bmBar.hidden = !settings.bmbar;
}

function saveSettings() {
  save('nebrow.settings', settings);
}

function openSettings() {
  setEngine.value = settings.engine;
  setCustom.value = settings.custom;
  setHome.value = settings.home;
  setTheme.value = settings.theme;
  setBmbar.checked = settings.bmbar;
  customRow.hidden = settings.engine !== 'custom';
  setError.hidden = true;
  settingsEl.hidden = false;
}

function closeSettings() { settingsEl.hidden = true; }

setEngine.addEventListener('change', () => {
  settings.engine = setEngine.value;
  customRow.hidden = settings.engine !== 'custom';
  saveSettings();
});

setCustom.addEventListener('input', () => {
  const v = setCustom.value.trim();
  if (v && !validTemplate(v)) {
    setError.textContent = 'Нужен адрес вида https://… с символами %s вместо запроса';
    setError.hidden = false;
    return;
  }
  setError.hidden = true;
  settings.custom = v;
  saveSettings();
});

setHome.addEventListener('change', () => {
  let v = setHome.value.trim();
  if (v && !/^https?:\/\//i.test(v)) v = 'https://' + v;
  settings.home = v || DEFAULT_SETTINGS.home;
  setHome.value = settings.home;
  saveSettings();
});

setTheme.addEventListener('change', () => {
  settings.theme = setTheme.value;
  saveSettings();
  applyTheme();
});

setBmbar.addEventListener('change', () => {
  settings.bmbar = setBmbar.checked;
  saveSettings();
  applyBmbar();
});

document.getElementById('set-clear-history').addEventListener('click', clearHistory);
document.getElementById('settings-close').addEventListener('click', closeSettings);
settingsEl.addEventListener('mousedown', (e) => { if (e.target === settingsEl) closeSettings(); });

// ---------- Горячие клавиши ----------
function runAction(action) {
  switch (action) {
    case 'new-tab': newTab(); break;
    case 'close-tab': closeTab(activeId); break;
    case 'focus-url': urlInput.focus(); break;
    case 'reload': reloadPage(); break;
    case 'downloads': togglePanel('downloads'); break;
    case 'bookmark': toggleBookmark(); break;
    case 'history': togglePanel('history'); break;
    case 'settings': closePanels(); openSettings(); break;
    case 'back': goBack(); break;
    case 'forward': goForward(); break;
    case 'next-tab': switchTab(1); break;
    case 'prev-tab': switchTab(-1); break;
  }
}

// Горячие клавиши из страниц приходят из main-процесса
window.browserApi.onHotkey(runAction);

// Когда фокус на интерфейсе — по коду клавиши, чтобы работало и в русской раскладке
const CODE_ACTIONS = {
  KeyT: 'new-tab', KeyW: 'close-tab', KeyL: 'focus-url', KeyR: 'reload',
  KeyJ: 'downloads', KeyD: 'bookmark', KeyH: 'history', Comma: 'settings'
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!settingsEl.hidden) closeSettings(); else closePanels();
    return;
  }
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.code === 'Tab' && !e.altKey) { e.preventDefault(); runAction(e.shiftKey ? 'prev-tab' : 'next-tab'); return; }
  if (ctrl && !e.altKey && !e.shiftKey && CODE_ACTIONS[e.code]) {
    e.preventDefault();
    runAction(CODE_ACTIONS[e.code]);
  } else if (e.altKey && !ctrl && e.key === 'ArrowLeft') { goBack(); }
  else if (e.altKey && !ctrl && e.key === 'ArrowRight') { goForward(); }
  else if (e.key === 'F5') { e.preventDefault(); reloadPage(); }
});

// Ссылки target=_blank из страниц приходят из main-процесса
window.browserApi.onOpenTab((url) => createTab(url));

// ---------- Старт ----------
applyTheme();
applyBmbar();
renderBookmarks();
createTab();
