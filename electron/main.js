/**
 * 虹启智 Code Electron 桌面版主进程（简化稳定版）
 * 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
 */

const { app, BrowserWindow, shell, Tray, Menu, ipcMain, dialog, clipboard, Notification, session, desktopCapturer, screen } = require('electron');
const { spawn } = require('child_process');
const { existsSync } = require('fs');
const { join } = require('path');
const http = require('http');

// 内置 Web 服务器（主进程内直接启动，避免 spawn 路径问题）
let runServe = null;
try {
  ({ runServe } = require('../dist/cli/cmds/integrations'));
} catch (e) {
  console.error('[Electron] 无法加载服务器模块:', e.message);
}

// 更新检查（独立模块，缺失时不阻塞启动）
let updateCheck = null;
try {
  updateCheck = require('./update-check');
} catch (e) {
  console.warn('[Electron] 更新检查模块加载失败:', e.message);
}

// 禁用安全警告
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

// 配置
let PORT = parseInt(process.env.FH_WEB_PORT || '8089');
const isDev = !app.isPackaged;

// 桌面端专用 Token：生成后注入环境变量，服务器和前端共用同一个 token，免登录
const crypto = require('crypto');
const DESKTOP_TOKEN = crypto.randomBytes(24).toString('hex');
process.env.FH_WEB_TOKEN = DESKTOP_TOKEN;

// 全局变量
let mainWindow = null;
let serverProcess = null;
let tray = null;

// 获取应用根目录
function getAppPath() {
  if (isDev) return join(__dirname, '..');
  return app.getAppPath();
}
const APP_PATH = getAppPath();

/**
 * 等待服务器就绪
 */
function waitForServer(port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const startTime = Date.now();
    const check = () => {
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        if (res.statusCode === 200) {
          resolve();
        } else {
          res.resume();
          retry();
        }
      });
      req.on('error', () => retry());
      req.setTimeout(2000, () => { req.destroy(); retry(); });
    };
    const retry = () => {
      if (Date.now() - startTime > timeoutMs) {
        reject(new Error('服务器启动超时'));
      } else {
        setTimeout(check, 500);
      }
    };
    check();
  });
}

/**
 * 检测端口是否被占用
 */
function isPortInUse(port) {
  return new Promise((resolve) => {
    const net = require('net');
    const tester = net.createServer();
    tester.once('error', (err) => {
      if (err.code === 'EADDRINUSE') resolve(true);
      else resolve(false);
    });
    tester.once('listening', () => { tester.close(); resolve(false); });
    tester.listen(port);
  });
}

/**
 * 启动内置 Web 服务器（端口被占用时自动切换）
 */
async function startServer() {
  if (!runServe) throw new Error('未找到服务器入口文件，请先运行 npm run build');
  let tries = 0;
  while (await isPortInUse(PORT) && tries < 20) {
    console.log('[Electron] 端口 ' + PORT + ' 被占用，尝试 ' + (PORT + 1));
    PORT++; tries++;
  }
  console.log('[Electron] 启动服务器，端口: ' + PORT);
  try { runServe(PORT); } catch (err) { throw new Error('启动服务器失败: ' + (err instanceof Error ? err.message : String(err))); }
  await waitForServer(PORT, 60000);
  console.log('[Electron] 服务器已就绪');
}

/**
 * 创建主窗口
 */
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: '虹启智 Code',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    },
    show: false,
    backgroundColor: '#1a1a2e'
  });

  const url = `http://127.0.0.1:${PORT}/?token=${DESKTOP_TOKEN}&phone=desktop`;
  console.log('[Electron] 加载页面: ' + url);
  mainWindow.loadURL(url);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // 外部链接用系统浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // M2 阶段 B：浏览器视图 <webview> 安全加固
  // 每个 guest webview 强制隔离 + 沙箱，禁用 node，避免 XSS 越权访问主进程/文件系统。
  // 注意：标准做法仅覆写 webPreferences 安全参数，切勿调用 event.preventDefault()（会销毁 webview）。
  mainWindow.webContents.on('will-attach-webview', (_event, webPreferences, params) => {
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    // 可选：限制仅允许 http/https 与 about: 协议，拦截非常规协议
    if (params && params.url && !/^(https?:|about:)/i.test(params.url)) {
      console.warn('[Electron] 拒绝附加非 http(s) webview 源:', params.url);
      _event.preventDefault();
    }
  });

  // 关闭时最小化到托盘
  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/**
 * 检查更新
 * @param {boolean} manual 手动触发时给出明确结果提示；自动检查只在新版本首次出现时发系统通知
 */
async function runUpdateCheck(manual) {
  if (!updateCheck) {
    if (manual) dialog.showMessageBox(mainWindow, { type: 'warning', title: '检查更新', message: '更新模块不可用', detail: '请重新安装或联系技术支持。' });
    return;
  }
  const result = await updateCheck.checkForUpdates();
  const { current, latest, hasUpdate, url, error } = result;

  if (manual) {
    if (error) {
      dialog.showMessageBox(mainWindow, { type: 'warning', title: '检查更新', message: '暂时无法检查更新', detail: '网络不可达或接口限流，不影响当前使用。\n' + error });
      return;
    }
    if (!hasUpdate) {
      dialog.showMessageBox(mainWindow, { type: 'info', title: '检查更新', message: `已是最新版本 v${current}` });
      return;
    }
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: '发现新版本',
      message: `发现新版本 v${latest}（当前 v${current}）`,
      buttons: ['前往下载', '稍后'],
      defaultId: 0,
      cancelId: 1
    });
    if (response === 0 && url) shell.openExternal(url);
    return;
  }

  // 自动检查：静默失败；仅新版本首次出现时通知一次
  if (hasUpdate && updateCheck.shouldNotify(latest)) {
    updateCheck.markNotified(latest);
    if (Notification.isSupported()) {
      const n = new Notification({
        title: '虹启智 Code 有新版本',
        body: `v${latest} 已发布（当前 v${current}），点击查看更新内容`
      });
      n.on('click', () => { if (url) shell.openExternal(url); });
      n.show();
    }
    if (tray) tray.setToolTip(`虹启智 Code · 可更新至 v${latest}`);
  }
}

/**
 * 创建系统托盘
 */
function createTray() {
  try {
    const iconPath = join(__dirname, 'icon.png');
    let trayIcon;
    if (existsSync(iconPath)) {
      trayIcon = require('electron').nativeImage.createFromPath(iconPath);
    } else {
      trayIcon = require('electron').nativeImage.createEmpty();
    }

    tray = new Tray(trayIcon);
    tray.setToolTip('虹启智 Code');

    const contextMenu = Menu.buildFromTemplate([
      { label: '显示主窗口', click: () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } } },
      { type: 'separator' },
      { label: '检查更新', click: () => { runUpdateCheck(true); } },
      { type: 'separator' },
      { label: '退出', click: () => { app.isQuitting = true; app.quit(); } }
    ]);
    tray.setContextMenu(contextMenu);

    tray.on('click', () => {
      if (mainWindow) {
        if (mainWindow.isVisible()) mainWindow.hide();
        else { mainWindow.show(); mainWindow.focus(); }
      }
    });
  } catch (e) {
    console.warn('[Electron] 创建托盘失败: ' + e.message);
  }
}

/**
 * 创建应用菜单（关键：没有菜单会导致复制粘贴等快捷键失效）
 */
function createMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '刷新', role: 'reload' },
        { label: '强制刷新', role: 'forceReload' },
        { type: 'separator' },
        { label: '退出', role: 'quit' }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', role: 'undo' },
        { label: '重做', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { label: '放大', role: 'zoomIn' },
        { label: '缩小', role: 'zoomOut' },
        { label: '重置缩放', role: 'resetZoom' },
        { type: 'separator' },
        { label: '全屏', role: 'togglefullscreen' },
        { label: '开发者工具', role: 'toggleDevTools' }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { label: '最小化', role: 'minimize' },
        { label: '关闭', role: 'close' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        { label: '检查更新', click: () => { runUpdateCheck(true); } },
        { type: 'separator' },
        { label: '关于虹启智 Code', click: () => {
          dialog.showMessageBox(mainWindow, {
            type: 'info',
            title: '关于虹启智 Code',
            message: '虹启智 Code v' + app.getVersion(),
            detail: '终端 AI 编程智能体\n晋江市虹启智信息咨询工作室'
          });
        }}
      ]
    }
  ];
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

/**
 * 设置权限（麦克风、摄像头、屏幕捕获）
 */
function setupPermissions() {
  // 允许所有权限请求（语音输入、视频通话、截图等）
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    console.log('[Electron] 权限请求: ' + permission);
    // 允许所有权限
    callback(true);
  });

  // 屏幕捕获：自动选择主屏幕，不需要每次都请求权限
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    console.log('[Electron] 屏幕捕获请求，自动选择主屏幕');
    desktopCapturer.getSources({ types: ['screen'] }).then(sources => {
      if (sources.length > 0) {
        // 自动选择第一个屏幕（主屏幕）
        callback({ video: sources[0] });
      } else {
        callback({});
      }
    }).catch(err => {
      console.error('[Electron] 获取屏幕源失败:', err.message);
      callback({});
    });
  });
}

/**
 * 设置 IPC
 */
function setupIpc() {
  ipcMain.on('window:minimize', () => { if (mainWindow) mainWindow.minimize(); });
  ipcMain.on('window:maximize', () => { if (mainWindow) mainWindow.maximize(); });
  ipcMain.on('window:unmaximize', () => { if (mainWindow) mainWindow.unmaximize(); });
  ipcMain.on('window:close', () => { if (mainWindow) mainWindow.close(); });
  ipcMain.handle('window:isMaximized', () => mainWindow ? mainWindow.isMaximized() : false);

  ipcMain.on('app:quit', () => { app.isQuitting = true; app.quit(); });
  ipcMain.on('app:restart', () => { app.relaunch(); app.exit(0); });
  ipcMain.handle('app:getPath', (_, name) => { try { return app.getPath(name); } catch { return null; } });

  ipcMain.handle('shell:openExternal', (_, url) => shell.openExternal(url));
  ipcMain.handle('shell:openPath', (_, path) => shell.openPath(path));

  ipcMain.handle('dialog:showOpen', (_, options) => dialog.showOpenDialog(mainWindow, options));
  ipcMain.handle('dialog:showSave', (_, options) => dialog.showSaveDialog(mainWindow, options));
  ipcMain.handle('dialog:showMessage', (_, options) => dialog.showMessageBox(mainWindow, options));

  ipcMain.handle('clipboard:writeText', (_, text) => { clipboard.writeText(text); return true; });
  ipcMain.handle('clipboard:readText', () => clipboard.readText());

  ipcMain.handle('notification:show', (_, { title, body }) => {
    if (Notification.isSupported()) { new Notification({ title, body }).show(); return true; }
    return false;
  });

  // 截图功能：截取主屏幕，返回 dataURL
  ipcMain.handle('screenshot:capture', async () => {
    try {
      const primaryDisplay = screen.getPrimaryDisplay();
      const { width, height } = primaryDisplay.size;
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width, height }
      });
      const primarySource = sources.find(s => s.display_id === String(primaryDisplay.id)) || sources[0];
      if (!primarySource) throw new Error('未找到屏幕源');
      return {
        success: true,
        dataUrl: primarySource.thumbnail.toDataURL(),
        width: width,
        height: height
      };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });
}

// App 就绪
app.whenReady().then(async () => {
  console.log('[Electron] App 已就绪');
  console.log('[Electron] 应用路径: ' + APP_PATH);

  try {
    setupIpc();
    setupPermissions();
    createMenu();
    await startServer();
    createWindow();
    createTray();

    // 启动 10 秒后静默检查更新（不阻塞启动，不打扰首次使用）
    setTimeout(() => { runUpdateCheck(false); }, 10000);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  } catch (err) {
    console.error('[Electron] 启动失败: ' + err.message);

    // 显示错误窗口
    const errorWin = new BrowserWindow({
      width: 700,
      height: 500,
      title: '启动失败',
      webPreferences: { nodeIntegration: true, contextIsolation: false }
    });

    const errorHtml = `
      <html><body style="font-family:Microsoft YaHei,sans-serif;padding:30px;background:#1a1a2e;color:#fff;margin:0;">
        <h2 style="color:#ff6b6b;">虹启智 Code 启动失败</h2>
        <p style="color:#aaa;">错误详情：</p>
        <pre style="background:#0d1117;padding:15px;border-radius:8px;overflow:auto;white-space:pre-wrap;font-size:12px;max-height:300px;">${String(err.message).replace(/</g, '&lt;')}</pre>
        <p style="color:#888;margin-top:20px;">请检查：1) 是否已运行 npm run build  2) 端口 ${PORT} 是否被占用  3) Node.js 版本是否 >= 18</p>
        <p style="color:#666;margin-top:20px;font-size:12px;">关闭此窗口后退出</p>
      </body></html>
    `;
    errorWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(errorHtml));
    errorWin.on('closed', () => app.quit());
  }
});

// 所有窗口关闭时不退出（保持托盘运行）
app.on('window-all-closed', () => {});

// 退出前清理
app.on('before-quit', () => {
  app.isQuitting = true;
});

// 防止多开
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}
