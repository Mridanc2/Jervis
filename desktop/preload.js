// Secure bridge between the renderer (index.html) and the native main process.
// Exposes a minimal, read-only surface — no Node access leaks into the page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jervisNative', {
  isDesktop: true,
  platform: process.platform,
  // Pull a fresh snapshot of OS stats (cpu, memory, system-wide idle, power source).
  getSystemStats: () => ipcRenderer.invoke('jervis:stats'),
  // Fire a native OS notification.
  notify: (title, body) => ipcRenderer.invoke('jervis:notify', { title, body }),
  // Subscribe to OS power/presence events: lock | unlock | suspend | resume | on-battery | on-ac.
  onPowerEvent: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('jervis:power', (e, ev) => cb(ev));
  }
});
