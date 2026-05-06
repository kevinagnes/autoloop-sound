export interface IElectronAPI {
  selectFile: () => Promise<string | null>;
  getDroppedFilePath: (file: File) => string;
  generateLoop: (params: { 
    filePath: string; 
    start: number; 
    end: number; 
    crossfade: number;
  }) => Promise<string | null>;
  generatePreviewLoop: (params: {
    filePath: string;
    start: number;
    end: number;
    crossfade: number;
  }) => Promise<string | null>;
}

declare global {
  interface Window {
    electronAPI: IElectronAPI;
  }
}

declare module "*.css";
