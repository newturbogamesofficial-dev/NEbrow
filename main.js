const { app, BrowserWindow, session, shell, ipcMain, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

let mainWindow = null;

// ---------- Загрузки ----------
let downloadCounter = 0;
const downloads = new Map(); // id -> { item, savePath }

function uniquePath(dir, name) {
  const safeName = path.basename(name) || 'download';
  const ext = path.extname(safeName);
  const base = path.basename(safeName, ext);
  let candidate = path.join(dir, safeName);
  let n = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${n})${ext}`);
    n++;
  }
  return candidate;
}

function sendToUi(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function setupDownloads() {
  const ses = session.fromPartition('persist:main');

  ses.on('will-download', (_event, item) => {
    const id = ++downloadCounter;
    const savePath = uniquePath(app.getPath('downloads'), item.getFilename());
    item.setSavePath(savePath);
    downloads.set(id, { item, savePath });

    const info = (state) => ({
      id,
      name: path.basename(savePath),
      received: item.getReceivedBytes(),
      total: item.getTotalBytes(),
      state // progressing | paused | completed | cancelled | interrupted
    });

    sendToUi('download-update', info('progressing'));

    item.on('updated', (_e, state) => {
      if (state === 'interrupted') sendToUi('download-update', info('interrupted'));
      else sendToUi('download-update', info(item.isPaused() ? 'paused' : 'progressing'));
    });

    item.once('done', (_e, state) => {
      sendToUi('download-update', info(state));
    });
  });

  ipcMain.handle('download-open', async (_e, id) => {
    const d = downloads.get(id);
    if (d && fs.existsSync(d.savePath)) await shell.openPath(d.savePath);
  });

  ipcMain.handle('download-show', (_e, id) => {
    const d = downloads.get(id);
    if (d && fs.existsSync(d.savePath)) shell.showItemInFolder(d.savePath);
  });

  ipcMain.handle('download-cancel', (_e, id) => {
    const d = downloads.get(id);
    if (d) d.item.cancel();
  });
}

// ---------- Тема ----------
// Переключает тему и самого браузера, и страниц, которые умеют тёмный режим.
ipcMain.handle('set-theme', (_e, theme) => {
  if (theme === 'system' || theme === 'light' || theme === 'dark') {
    nativeTheme.themeSource = theme;
  }
});

// ---------- Окно ----------
// На Windows берём icon.ico (надёжнее), иначе avatar.png
function getIconPath() {
  const ico = path.join(__dirname, 'icon.ico');
  const png = path.join(__dirname, 'avatar.png');
  return process.platform === 'win32' && fs.existsSync(ico) ? ico : png;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 640,
    minHeight: 400,
    title: 'NEbrow',
    icon: getIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile('index.html');
  mainWindow.on('closed', () => { mainWindow = null; });
}

// ---------- Горячие клавиши внутри страниц ----------
// Работают по коду клавиши, поэтому и в русской раскладке.
const KEYMAP = {
  KeyT: 'new-tab',
  KeyW: 'close-tab',
  KeyL: 'focus-url',
  KeyR: 'reload',
  KeyJ: 'downloads',
  KeyD: 'bookmark',
  KeyH: 'history',
  Comma: 'settings'
};

function hotkeyFor(input) {
  if (input.type !== 'keyDown') return null;
  const mod = input.control || input.meta;
  if (mod && input.code === 'Tab' && !input.alt) return input.shift ? 'prev-tab' : 'next-tab';
  if (mod && !input.alt && !input.shift && KEYMAP[input.code]) return KEYMAP[input.code];
  if (input.alt && !mod && !input.shift) {
    if (input.code === 'ArrowLeft') return 'back';
    if (input.code === 'ArrowRight') return 'forward';
  }
  if (input.code === 'F5' && !mod && !input.alt) return 'reload';
  return null;
}

app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() !== 'webview') return;

  // Ссылки с target=_blank / window.open внутри страниц открываем во вкладке
  contents.setWindowOpenHandler(({ url }) => {
    sendToUi('open-tab', url);
    return { action: 'deny' };
  });

  contents.on('before-input-event', (event, input) => {
    const action = hotkeyFor(input);
    if (action) {
      event.preventDefault();
      sendToUi('hotkey', action);
    }
  });
});

app.whenReady().then(() => {
  // Нужен Windows, чтобы на панели задач показывалась иконка приложения, а не Electron
  app.setAppUserModelId('com.example.nebrow');
  setupDownloads();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
