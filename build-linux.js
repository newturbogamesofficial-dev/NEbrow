#!/usr/bin/env node
// Сборка NEbrow для Linux (.deb и .tar.gz) на любой системе, в том числе на Windows.
//
// Нужен архив Electron для Linux, например electron-v33.4.11-linux-x64.zip
// (положите его в папку проекта или в «Загрузки»), затем:
//     node build-linux.js
// Можно указать путь явно:
//     node build-linux.js C:\путь\electron-v33.4.11-linux-x64.zip
//
// Скрипт сам пишет tar и deb, поэтому права на запуск файлов получаются правильными,
// даже если сборка идёт на Windows.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { once } = require('events');
const { execFileSync } = require('child_process');

const ROOT = __dirname;
const APP_NAME = 'NEbrow';
const PKG = 'nebrow';
const APP_FILES = ['main.js', 'preload.js', 'index.html', 'renderer.js', 'styles.css', 'package.json', 'avatar.png', 'icon.ico'];
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const BUILD = path.join(ROOT, 'build', 'linux');
const MTIME = Math.floor(Date.now() / 1000);

// ---------- Поиск исходника Electron ----------
function findSource() {
  if (process.argv[2]) return path.resolve(process.argv[2]);
  const re = /^electron-v.+-linux-.+\.zip$/;
  const dirs = [ROOT, path.join(os.homedir(), 'Downloads')];
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    const hit = fs.readdirSync(d).find((f) => re.test(f));
    if (hit) return path.join(d, hit);
  }
  return null;
}

function detectArch(sourcePath) {
  const m = /linux-(x64|arm64|armv7l)/.exec(path.basename(sourcePath));
  const kind = m ? m[1] : (process.argv[3] || 'x64');
  return { x64: ['amd64', 'x64'], arm64: ['arm64', 'arm64'], armv7l: ['armhf', 'armv7l'] }[kind] || ['amd64', 'x64'];
}

// ---------- Набор файлов приложения ----------
function walk(dir, rel = '') {
  const out = [];
  const items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const it of items) {
    const r = rel ? rel + '/' + it.name : it.name;
    const abs = path.join(dir, it.name);
    if (it.isDirectory()) {
      out.push({ rel: r, type: 'dir', mode: 0o755 });
      out.push(...walk(abs, r));
    } else if (it.isFile()) {
      out.push({ rel: r, type: 'file', mode: 0o644, src: abs, size: fs.statSync(abs).size });
    } else {
      console.warn('[WARN] skipped (not a regular file):', r);
    }
  }
  return out;
}

const EXECUTABLES = new Set(['electron', 'chrome_crashpad_handler', 'chrome-sandbox']);

function collectApp(distDir) {
  const entries = walk(distDir).map((e) => {
    if (e.type === 'file' && EXECUTABLES.has(e.rel)) e.mode = 0o755;
    if (e.rel === 'electron') e.rel = PKG; // electron -> nebrow
    return e;
  });
  if (!entries.some((e) => e.rel === PKG)) throw new Error('В архиве нет файла electron');
  if (!entries.some((e) => e.rel === 'resources')) entries.push({ rel: 'resources', type: 'dir', mode: 0o755 });
  entries.push({ rel: 'resources/app', type: 'dir', mode: 0o755 });
  for (const f of APP_FILES) {
    const abs = path.join(ROOT, f);
    if (fs.existsSync(abs)) {
      entries.push({ rel: 'resources/app/' + f, type: 'file', mode: 0o644, src: abs, size: fs.statSync(abs).size });
    } else {
      console.warn('[WARN] ' + f + ' not found, skipped');
    }
  }
  return entries;
}

const withPrefix = (entries, prefix) => entries.map((e) => ({ ...e, path: prefix + e.rel }));
const dirEntry = (p) => ({ path: p, type: 'dir', mode: 0o755 });
const dataFile = (p, text, mode = 0o644) => {
  const data = Buffer.from(text, 'utf8');
  return { path: p, type: 'file', mode, data, size: data.length };
};

// ---------- tar ----------
const oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';

function tarHeader(e) {
  const h = Buffer.alloc(512);
  let p = e.path;
  if (e.type === 'dir' && !p.endsWith('/')) p += '/';
  let name = p;
  let prefix = '';
  if (Buffer.byteLength(p) > 100) {
    let ok = false;
    for (let i = 0; i < p.length - 1; i++) {
      if (p[i] === '/' && i <= 155 && Buffer.byteLength(p.slice(i + 1)) <= 100) {
        prefix = p.slice(0, i);
        name = p.slice(i + 1);
        ok = true;
        break;
      }
    }
    if (!ok) throw new Error('Слишком длинный путь для tar: ' + p);
  }
  const put = (s, off, len) => h.write(s, off, len, 'utf8');
  put(name, 0, 100);
  put(oct(e.mode, 8), 100, 8);
  put(oct(0, 8), 108, 8);
  put(oct(0, 8), 116, 8);
  put(oct(e.type === 'file' ? e.size : 0, 12), 124, 12);
  put(oct(MTIME, 12), 136, 12);
  h.fill(0x20, 148, 156);
  h.write(e.type === 'dir' ? '5' : e.type === 'symlink' ? '2' : '0', 156, 1, 'ascii');
  if (e.type === 'symlink') put(e.link, 157, 100);
  put('ustar\0', 257, 6);
  put('00', 263, 2);
  put('root', 265, 32);
  put('root', 297, 32);
  put(prefix, 345, 155);
  let sum = 0;
  for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}

async function writeTarGz(outPath, entries) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const out = fs.createWriteStream(outPath);
  const gz = zlib.createGzip({ level: 6 });
  gz.pipe(out);
  const write = async (buf) => {
    if (!gz.write(buf)) await once(gz, 'drain');
  };
  for (const e of entries) {
    await write(tarHeader(e));
    if (e.type === 'file') {
      const data = e.data || fs.readFileSync(e.src);
      await write(data);
      const rest = (512 - (data.length % 512)) % 512;
      if (rest) await write(Buffer.alloc(rest));
    }
  }
  await write(Buffer.alloc(1024));
  gz.end();
  await once(out, 'finish');
}

// ---------- deb (ar-архив) ----------
function arMember(name, data) {
  const head = Buffer.from(
    name.padEnd(16) + String(MTIME).padEnd(12) + '0'.padEnd(6) + '0'.padEnd(6) +
    '100644'.padEnd(8) + String(data.length).padEnd(10) + '`\n', 'latin1');
  return data.length % 2 ? [head, data, Buffer.from('\n')] : [head, data];
}

async function writeDeb(outPath, controlTarGz, dataTarGz) {
  const out = fs.createWriteStream(outPath);
  const parts = [
    Buffer.from('!<arch>\n'),
    ...arMember('debian-binary', Buffer.from('2.0\n')),
    ...arMember('control.tar.gz', controlTarGz),
    ...arMember('data.tar.gz', dataTarGz)
  ];
  for (const p of parts) {
    if (!out.write(p)) await once(out, 'drain');
  }
  out.end();
  await once(out, 'finish');
}

// ---------- Главная часть ----------
async function main() {
  const source = findSource();
  if (!source || !fs.existsSync(source)) {
    console.error('[ОШИБКА] Не найден архив Electron для Linux (electron-v...-linux-x64.zip).');
    console.error('Скачайте его и положите в папку проекта или в «Загрузки»:');
    console.error('  https://npmmirror.com/mirrors/electron/33.4.11/electron-v33.4.11-linux-x64.zip');
    process.exit(1);
  }
  const [debArch, zipArch] = detectArch(source);
  console.log('Источник Electron:', source);

  fs.rmSync(BUILD, { recursive: true, force: true });
  fs.mkdirSync(BUILD, { recursive: true });

  let distDir = source;
  if (fs.statSync(source).isFile()) {
    distDir = path.join(BUILD, 'electron-dist');
    fs.mkdirSync(distDir, { recursive: true });
    console.log('Распаковываю архив...');
    const attempts = [];
    if (process.platform === 'win32') {
      const sysTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
      if (fs.existsSync(sysTar)) attempts.push([sysTar, ['-xf', source, '-C', distDir]]);
      const q = (p) => "'" + p.replace(/'/g, "''") + "'";
      attempts.push(['powershell', ['-NoProfile', '-Command',
        'Expand-Archive -LiteralPath ' + q(source) + ' -DestinationPath ' + q(distDir) + ' -Force']]);
    } else {
      attempts.push(['tar', ['-xf', source, '-C', distDir]]);
      attempts.push(['unzip', ['-q', source, '-d', distDir]]);
    }
    let ok = false;
    for (const [cmd, args] of attempts) {
      try {
        execFileSync(cmd, args, { stdio: 'inherit' });
        ok = true;
        break;
      } catch (e) {
        console.error('Не вышло через ' + cmd + ', пробую другой способ...');
      }
    }
    if (!ok) {
      console.error('[ОШИБКА] Не удалось распаковать архив. Распакуйте его вручную в папку и укажите её: node build-linux.js <папка>');
      process.exit(1);
    }
  }

  const app = collectApp(distDir);
  const tarOut = path.join(BUILD, `${APP_NAME}-${VERSION}-linux-${zipArch}.tar.gz`);
  const debOut = path.join(BUILD, `${PKG}_${VERSION}_${debArch}.deb`);

  // 1) переносимый архив
  console.log('Собираю .tar.gz (это может занять около минуты)...');
  await writeTarGz(tarOut, [dirEntry(`${APP_NAME}-linux/`), ...withPrefix(app, `${APP_NAME}-linux/`)]);

  // 2) пакет .deb
  console.log('Собираю .deb...');
  const installedKb = Math.ceil(app.reduce((s, e) => s + (e.size || 0), 0) / 1024);
  const control = [
    `Package: ${PKG}`,
    `Version: ${VERSION}`,
    'Section: web',
    'Priority: optional',
    `Architecture: ${debArch}`,
    `Installed-Size: ${installedKb}`,
    'Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libasound2 | libasound2t64, xdg-utils',
    'Maintainer: NEbrow <nebrow@example.com>',
    'Description: NEbrow web browser',
    ' Simple Chromium-based browser built with Electron.',
    ''
  ].join('\n');
  const postinst = `#!/bin/sh\nchmod 4755 /opt/${APP_NAME}/chrome-sandbox 2>/dev/null || true\nexit 0\n`;
  const desktop = [
    '[Desktop Entry]',
    `Name=${APP_NAME}`,
    'Comment=Simple Chromium-based browser',
    `Exec=/opt/${APP_NAME}/${PKG} %U`,
    `Icon=${PKG}`,
    'Terminal=false',
    'Type=Application',
    'Categories=Network;WebBrowser;',
    `StartupWMClass=${PKG}`,
    ''
  ].join('\n');

  const controlTar = path.join(BUILD, 'control.tar.gz');
  const dataTar = path.join(BUILD, 'data.tar.gz');

  await writeTarGz(controlTar, [
    dirEntry('./'),
    dataFile('./control', control),
    dataFile('./postinst', postinst, 0o755)
  ]);

  const data = [
    dirEntry('./'),
    dirEntry('./opt/'),
    dirEntry(`./opt/${APP_NAME}/`),
    ...withPrefix(app, `./opt/${APP_NAME}/`),
    dirEntry('./usr/'),
    dirEntry('./usr/bin/'),
    { path: `./usr/bin/${PKG}`, type: 'symlink', mode: 0o777, link: `/opt/${APP_NAME}/${PKG}` },
    dirEntry('./usr/share/'),
    dirEntry('./usr/share/applications/'),
    dataFile(`./usr/share/applications/${PKG}.desktop`, desktop)
  ];
  const avatar = path.join(ROOT, 'avatar.png');
  if (fs.existsSync(avatar)) {
    data.push(
      dirEntry('./usr/share/icons/'),
      dirEntry('./usr/share/icons/hicolor/'),
      dirEntry('./usr/share/icons/hicolor/256x256/'),
      dirEntry('./usr/share/icons/hicolor/256x256/apps/'),
      { path: `./usr/share/icons/hicolor/256x256/apps/${PKG}.png`, type: 'file', mode: 0o644, src: avatar, size: fs.statSync(avatar).size }
    );
  }
  await writeTarGz(dataTar, data);

  await writeDeb(debOut, fs.readFileSync(controlTar), fs.readFileSync(dataTar));
  fs.rmSync(controlTar);
  fs.rmSync(dataTar);
  fs.rmSync(path.join(BUILD, 'electron-dist'), { recursive: true, force: true });

  console.log('\nГотово. Результат в папке ' + BUILD + ':');
  console.log('  ' + path.basename(debOut));
  console.log('  ' + path.basename(tarOut));
}

main().catch((e) => {
  console.error('[ОШИБКА]', e.message);
  process.exit(1);
});
