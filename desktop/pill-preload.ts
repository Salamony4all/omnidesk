import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('omnideskPill', {
  setExpanded: (expanded: boolean) => {
    ipcRenderer.send('omnidesk:pill-resize', Boolean(expanded));
  },
  openProviderSettings: () => {
    ipcRenderer.send('omnidesk:open-provider-settings');
  },
});
