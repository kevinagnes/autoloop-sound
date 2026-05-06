import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  selectFile: () => ipcRenderer.invoke('select-file'),
  getDroppedFilePath: (file: File) => webUtils.getPathForFile(file),
  generatePreviewLoop: (params: { filePath: string; start: number; end: number; crossfade: number }) =>
    ipcRenderer.invoke('generate-preview-loop', params),
  generateLoop: (params: { filePath: string; start: number; end: number; crossfade: number }) => 
    ipcRenderer.invoke('generate-loop', params),
});
