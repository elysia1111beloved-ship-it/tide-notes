import { app, BrowserWindow, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const APP_URL = 'https://tide-notes-today.netlify.app';
const APP_ORIGIN = new URL(APP_URL).origin;
const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

let mainWindow = null;

function isSameAppUrl(rawUrl) {
  try {
    return new URL(rawUrl).origin === APP_ORIGIN;
  } catch {
    return false;
  }
}

function openInSystemBrowser(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (ALLOWED_EXTERNAL_PROTOCOLS.has(url.protocol)) {
      shell.openExternal(url.toString());
    }
  } catch {
    // 无效 URL 直接忽略，不给渲染进程任何额外能力。
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    title: '潮汐清单 / Tide Notes',
    width: 1280,
    height: 800,
    minWidth: 380,
    minHeight: 640,
    show: true,
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  });

  mainWindow.loadURL(APP_URL);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() !== 'window') {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    return;
  }

  contents.setWindowOpenHandler(({ url }) => {
    if (isSameAppUrl(url)) {
      return { action: 'allow' };
    }
    openInSystemBrowser(url);
    return { action: 'deny' };
  });

  contents.on('will-navigate', (event, url) => {
    if (!isSameAppUrl(url)) {
      event.preventDefault();
      openInSystemBrowser(url);
    }
  });
});

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// 没有引入 electron-updater，也没有配置 publish provider：桌面壳不自动更新。
