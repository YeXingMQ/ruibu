'use strict';

const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');


const SMOKE = process.argv.indexOf('--smoke-test') >= 0 || process.env.MINDNOTE_SMOKE === '1';
const APP_DIR = path.join(__dirname, 'app');
const DATA_FILE = path.join(app.getPath('userData'), 'sync-data.json');
let installationId = '';
try {
  const marker = fs.readFileSync(path.join(path.dirname(process.execPath), '.ruibu-guide'), 'utf8').trim();
  if (/^[0-9a-f]{32}$/.test(marker)) installationId = marker;
} catch (_) { /* Portable and development builds use the app version. */ }

// 启动诊断日志（打包后排查用）
const DIAG = path.join(require('os').tmpdir(), 'ruibu-main.log');
function diag(msg) {
  try { fs.appendFileSync(DIAG, new Date().toISOString() + ' ' + msg + '\n'); } catch (e) { }
}
diag('--- boot, __dirname=' + __dirname + ' appDir=' + APP_DIR + ' dataFile=' + DATA_FILE + ' argv=' + JSON.stringify(process.argv));
const PORT_FROM = 8899;
const PORT_TO = 8930;

let mainWindow = null;
let localUrl = '';

/** 首次运行：把随包的数据文件种到用户数据目录，打开就有内容 */
function seedData() {
  try {
    if (fs.existsSync(DATA_FILE)) return;
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    const seed = path.join(APP_DIR, 'sync-data.json');
    if (fs.existsSync(seed)) fs.copyFileSync(seed, DATA_FILE);
  } catch (e) {
    console.error('种子数据复制失败：', e.message);
  }
}

/** 起本地服务，端口被占就顺延 */
async function startServer() {
  const sync = require(path.join(APP_DIR, 'sync-server.js'));
  let lastErr = null;
  for (let port = PORT_FROM; port <= PORT_TO; port++) {
    try {
      const r = await sync.start({ port, root: APP_DIR, dataFile: DATA_FILE, host: '127.0.0.1', quiet: true, installationId });
      return r.url;
    } catch (err) {
      lastErr = err;
      if (!err || err.code !== 'EADDRINUSE') throw err;
    }
  }
  throw lastErr || new Error('找不到可用端口');
}

function createWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 900,
    minHeight: 620,
    show: !SMOKE,
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    title: 'RUIBU',
    icon: path.join(process.resourcesPath, 'RUIBU.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });

  mainWindow.once('ready-to-show', function () { if (!SMOKE) mainWindow.show(); });
  mainWindow.loadURL(url);

  // 外链走系统浏览器，别在应用里裸奔
  mainWindow.webContents.setWindowOpenHandler(function (info) {
    if (/^https?:/i.test(info.url) && info.url.indexOf(localUrl) !== 0) shell.openExternal(info.url);
    return { action: 'deny' };
  });

  // 自检模式：加载完把结果写到 userData，然后退出（打包后验证用）
  if (SMOKE) {
    mainWindow.webContents.once('did-finish-load', function () {
      setTimeout(async function () {
        let report;
        try {
          const info = await mainWindow.webContents.executeJavaScript(
            "({title: document.title, cards: document.querySelectorAll('.note-card').length, " +
            "ready: typeof window.__aiFillSettings === 'function', version: window.__BUILD, models: Object.keys(AI.providers).length})"
          );
          report = { ok: true, url: localUrl, info: info, dataFile: DATA_FILE };
        } catch (e) {
          report = { ok: false, url: localUrl, error: String(e && e.message ? e.message : e) };
        }
        try {
          fs.writeFileSync(path.join(app.getPath('userData'), 'smoke-result.json'), JSON.stringify(report, null, 2));
        } catch (e) { }
        console.log('SMOKE ' + JSON.stringify(report));
        setTimeout(function () { app.quit(); }, 300);
      }, 2500);
    });
  }

  mainWindow.on('closed', function () { mainWindow = null; });
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: '文件',
      submenu: [
        { label: '打开数据目录', click: function () { shell.openPath(app.getPath('userData')); } },
        { type: 'separator' },
        isMac ? { role: 'close', label: '关闭窗口' } : { role: 'quit', label: '退出' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新载入' },
        { role: 'forceReload', label: '强制重新载入' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于',
          click: function () {
            dialog.showMessageBox({
              message: 'RUIBU 桌面版',
              detail: '版本 ' + app.getVersion() + '\n数据目录： ' + app.getPath('userData')
            });
          }
        }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// 单实例：第二次启动时聚焦已有窗口（自检模式不抢占锁）
if (!SMOKE && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', function () {
    diag('second instance');
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async function () {
    app.setAppUserModelId('com.mindnote.canvas');
    diag('ready');
    seedData();
    diag('seeded');
    try {
      localUrl = await startServer();
      diag('server ok ' + localUrl);
    } catch (err) {
      diag('server FAIL ' + (err && err.stack ? err.stack : err));
      dialog.showErrorBox('启动失败', '本地服务没能起来：\n' + (err && err.message ? err.message : err));
      app.quit();
      return;
    }
    buildMenu();
    diag('menu ok');
    createWindow(localUrl + '/index.html');
    diag('window created');

    app.on('activate', function () {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(localUrl + '/index.html');
    });
  });

  app.on('window-all-closed', function () {
    diag('all windows closed');
    if (process.platform !== 'darwin') app.quit();
  });
}
