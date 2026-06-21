// Gabby — Living Core · Electron main process
// Wraps the existing single-file web app (../index.html) and gives it
// native, OS-level situational awareness the browser can't reach:
// system-wide idle time, screen lock/unlock, suspend/resume, power
// source, CPU/RAM load and native notifications.

const { app, BrowserWindow, Tray, Menu, ipcMain, powerMonitor, nativeImage, Notification, shell } = require('electron');
const path = require('path');
const os = require('os');

let win = null;
let tray = null;

const ICON = path.join(__dirname, '..', 'icon-512.png');
// In dev we load the sibling index.html; once packaged it lives under resources/web.
const INDEX = app.isPackaged
  ? path.join(process.resourcesPath, 'web', 'index.html')
  : path.join(__dirname, '..', 'index.html');

// ---- CPU load sampler (delta between calls; works cross-platform) ----
let prevCpu = os.cpus();
function cpuLoadPct(){
  const cur = os.cpus();
  let idleD = 0, totalD = 0;
  for (let i = 0; i < cur.length && i < prevCpu.length; i++){
    const a = prevCpu[i].times, b = cur[i].times;
    const idle = b.idle - a.idle;
    const total = (b.user - a.user) + (b.nice - a.nice) + (b.sys - a.sys) + (b.irq - a.irq) + idle;
    idleD += idle; totalD += total;
  }
  prevCpu = cur;
  if (totalD <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - idleD / totalD) * 100)));
}

function systemStats(){
  const total = os.totalmem(), free = os.freemem();
  let idleSec = 0, onBattery = false;
  try { idleSec = powerMonitor.getSystemIdleTime(); } catch (e) {}
  try { onBattery = powerMonitor.isOnBatteryPower(); } catch (e) {}
  return {
    cpuLoad: cpuLoadPct(),
    memUsedPct: Math.round((1 - free / total) * 100),
    memTotalGB: Math.round(total / 1073741824 * 10) / 10,
    onBattery,
    idleSec,
    uptimeSec: Math.round(os.uptime()),
    hostname: os.hostname(),
    platform: process.platform,
    cpuModel: (os.cpus()[0] || {}).model || 'CPU'
  };
}

function sendPower(ev){
  if (win && !win.isDestroyed()) win.webContents.send('jervis:power', ev);
}

function createWindow(){
  win = new BrowserWindow({
    width: 900, height: 1000, minWidth: 380, minHeight: 600,
    backgroundColor: '#02060c',
    title: 'Gabby — Living Core',
    icon: ICON,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  win.loadFile(INDEX);

  // External links open in the OS browser, never inside the app shell.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // Closing hides to tray instead of quitting, so Gabby keeps watching.
  win.on('close', (e) => {
    if (!app.isQuiting) { e.preventDefault(); win.hide(); }
  });
}

function buildTray(){
  try {
    const img = nativeImage.createFromPath(ICON).resize({ width: 18, height: 18 });
    tray = new Tray(img);
    tray.setToolTip('Gabby — Living Core');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Show Gabby', click: () => { if (win) { win.show(); win.focus(); } } },
      { type: 'separator' },
      { label: 'Quit', click: () => { app.isQuiting = true; app.quit(); } }
    ]));
    tray.on('click', () => { if (win) { win.isVisible() ? win.focus() : win.show(); } });
  } catch (e) { /* tray unavailable on some Linux setups — non-fatal */ }
}

// Single-instance: a second launch just focuses the running window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  });

  app.whenReady().then(() => {
    createWindow();
    buildTray();

    ipcMain.handle('jervis:stats', () => systemStats());
    ipcMain.handle('jervis:notify', (e, payload) => {
      const { title, body } = payload || {};
      if (Notification.isSupported()) {
        new Notification({ title: title || 'Gabby', body: body || '', icon: ICON }).show();
      }
      return true;
    });

    // Forward OS power/presence events to the renderer's SENSE module.
    powerMonitor.on('lock-screen',  () => sendPower('lock'));
    powerMonitor.on('unlock-screen',() => sendPower('unlock'));
    powerMonitor.on('suspend',      () => sendPower('suspend'));
    powerMonitor.on('resume',       () => sendPower('resume'));
    powerMonitor.on('on-battery',   () => sendPower('on-battery'));
    powerMonitor.on('on-ac',        () => sendPower('on-ac'));

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else if (win) win.show();
    });
  });

  // Keep running in the tray; only a real Quit ends the process.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && app.isQuiting) app.quit();
  });
}
