import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Bridge } from './bridge';

const bridge: Bridge = {
  platform: process.platform,
  projects: () => ipcRenderer.invoke('projects:list'),
  openProject: path => ipcRenderer.invoke('projects:open', path),
  addProject: () => ipcRenderer.invoke('projects:add'),
  removeProject: path => ipcRenderer.invoke('projects:remove', path),
  latestSession: path => ipcRenderer.invoke('projects:latest-session', path),
  history: path => ipcRenderer.invoke('projects:history', path),
  agentModel: (id, agent, thread) => ipcRenderer.invoke('terminal:model', id, agent, thread),
  availableAgents: () => ipcRenderer.invoke('agent:available'),
  rateLimits: agent => ipcRenderer.invoke('agent:rate-limits', agent),
  codexTitle: (id, title) => ipcRenderer.invoke('terminal:codex-title', id, title),
  kimiTitle: (id, title) => ipcRenderer.invoke('terminal:kimi-title', id, title),
  saveAlias: (path, thread, name) => ipcRenderer.invoke('projects:save-alias', path, thread, name),
  clipboardImages: (id, files) => ipcRenderer.invoke('terminal:clipboard-images', id,
    files.map(file => webUtils.getPathForFile(file)).filter(Boolean)),
  start: (id, path, cols, rows, resumeId, agent) => ipcRenderer.invoke('terminal:start', id, path, cols, rows, resumeId, agent),
  write: (id, data) => ipcRenderer.send('terminal:write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('terminal:resize', id, cols, rows),
  close: id => ipcRenderer.invoke('terminal:close', id),
  reportRunningTasks: count => ipcRenderer.send('window:running-tasks', count),
  quit: () => ipcRenderer.invoke('window:quit'),
  onQuitRequested: listener => ipcRenderer.on('window:confirm-quit', (_event, count) => listener(count)),
  onStylesChanged: listener => ipcRenderer.on('dev:style-changed', listener),
  onTerminalEvent: listener => ipcRenderer.on('terminal:event', (_event, payload) => listener(payload)),
};

contextBridge.exposeInMainWorld('pstation', bridge);
