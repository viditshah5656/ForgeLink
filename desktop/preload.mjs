import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('localFiles', {
  getState: () => ipcRenderer.invoke('app:get-state'),
  browserAgentStatus: () => ipcRenderer.invoke('browser-agent:status'),
  setBrowserAgentEnabled: (enabled) => ipcRenderer.invoke('browser-agent:set-enabled', enabled),
  browserAgentOwnerAction: (input) => ipcRenderer.invoke('browser-agent:owner-action', input),
  dashboardRequest: (request) => ipcRenderer.invoke('dashboard:request', request),
  chooseFolders: () => ipcRenderer.invoke('folders:choose'),
  saveConfiguration: (configuration) => ipcRenderer.invoke('config:save', configuration),
  saveSharedConfiguration: (configuration) => ipcRenderer.invoke('config:save-shared', configuration),
  saveConnection: (configuration) => ipcRenderer.invoke('connections:save', configuration),
  deleteConnection: (id) => ipcRenderer.invoke('connections:delete', id),
  setConnectionEnabled: (id, enabled) => ipcRenderer.invoke('connections:set-enabled', id, enabled),
  start: () => ipcRenderer.invoke('runtime:start'),
  stop: () => ipcRenderer.invoke('runtime:stop'),
  tripSafety: () => ipcRenderer.invoke('safety:trip'),
  resetSafety: () => ipcRenderer.invoke('safety:reset'),
  localControlToken: () => ipcRenderer.invoke('safety:local-control-token'),
  setLocalSecurityMaintenance: (enabled) => ipcRenderer.invoke('security:set-local-maintenance', enabled),
  universalConnectorStatus: () => ipcRenderer.invoke('universal-connector:status'),
  universalConnectorStart: () => ipcRenderer.invoke('universal-connector:start'),
  universalConnectorStop: () => ipcRenderer.invoke('universal-connector:stop'),
  universalConnectorCredentials: () => ipcRenderer.invoke('universal-connector:credentials'),
  universalConnectorSettings: () => ipcRenderer.invoke('universal-connector:settings'),
  setUniversalConnectorSettings: (input) => ipcRenderer.invoke('universal-connector:settings-save', input),
  setUniversalConnectorAutoStart: (enabled) => ipcRenderer.invoke('universal-connector:auto-start', enabled),
  universalConnectorClientsStatus: () => ipcRenderer.invoke('universal-connector:clients-status'),
  setUniversalConnectorClient: (input) => ipcRenderer.invoke('universal-connector:client-set', input),
  connectedAccounts: () => ipcRenderer.invoke('connected-accounts:list'),
  revokeConnectedAccount: (input) => ipcRenderer.invoke('connected-accounts:revoke', input),
  openDashboard: () => ipcRenderer.invoke('links:dashboard'),
  openExternal: (name) => ipcRenderer.invoke('links:open', name),
  setLaunchAtLogin: (enabled) => ipcRenderer.invoke('app:launch-at-login', enabled),
  setAutomationMode: (mode) => ipcRenderer.invoke('app:set-automation-mode', mode),
  setHeadlessBackground: (enabled) => ipcRenderer.invoke('app:set-headless-background', enabled),
  windowAction: (action) => ipcRenderer.invoke('window:action', action),
  onStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('runtime:status', listener);
    return () => ipcRenderer.removeListener('runtime:status', listener);
  },
});
