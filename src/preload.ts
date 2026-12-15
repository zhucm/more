import { contextBridge, ipcRenderer } from 'electron';
import type { Bridge } from './bridge';

const bridge: Bridge = {
  projects: () => ipcRenderer.invoke('projects:list'),
  addProject: () => ipcRenderer.invoke('projects:add'),
  removeProject: path => ipcRenderer.invoke('projects:remove', path),
  latestSession: path => ipcRenderer.invoke('projects:latest-session', path),
  start: (id, path, cols, rows, resume) => ipcRenderer.invoke('terminal:start', id, path, cols, rows, resume),
  write: (id, data) => ipcRenderer.send('terminal:write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('terminal:resize', id, cols, rows),
  close: id => ipcRenderer.invoke('terminal:close', id),
  onTerminalEvent: listener => ipcRenderer.on('terminal:event', (_event, payload) => listener(payload)),
};

contextBridge.exposeInMainWorld('pstation', bridge);
