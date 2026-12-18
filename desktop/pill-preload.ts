import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('omnideskPill', {
  setExpanded: (mode: boolean | 'none' | 'models' | 'prompt' | 'actions') => {
    const normalized =
      typeof mode === 'string' ? mode : mode ? 'models' : 'none';
    ipcRenderer.send('omnidesk:pill-resize', normalized);
  },
  setCompact: (compact: boolean) => {
    ipcRenderer.send('omnidesk:pill-compact', Boolean(compact));
  },
  openProviderSettings: () => {
    ipcRenderer.send('omnidesk:open-provider-settings');
  },
  openConsole: () => {
    ipcRenderer.send('omnidesk:open-console');
  },
  hidePill: () => {
    ipcRenderer.send('omnidesk:hide-pill');
  },
});
