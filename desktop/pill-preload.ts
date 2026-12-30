import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('omnideskPill', {
  setExpanded: (
    mode: boolean | 'none' | 'reply' | 'models' | 'prompt' | 'prompt-compact' | 'actions',
  ) => {
    const normalized =
      typeof mode === 'string' ? mode : mode ? 'models' : 'none';
    ipcRenderer.send('omnidesk:pill-resize', normalized);
  },
  setCompact: (compact: boolean, compactWidth?: number) => {
    ipcRenderer.send(
      'omnidesk:pill-compact',
      Boolean(compact),
      typeof compactWidth === 'number' && Number.isFinite(compactWidth)
        ? Math.round(compactWidth)
        : undefined,
    );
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
  autoFloat: () => {
    ipcRenderer.send('omnidesk:pill-auto-float');
  },
});
