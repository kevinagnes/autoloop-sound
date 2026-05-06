import { app, BrowserWindow, ipcMain, dialog, protocol, session } from 'electron';
import path from 'path';
import ffmpegStatic from 'ffmpeg-static';
import fs from 'fs';
import os from 'os';
import { spawn } from 'child_process';
import {
  buildOutputPath,
  generateFfmpegFilter,
  getExportFormats,
  getFfmpegOutputFormat,
  inferExportFormat,
} from './utils/audio-logic';
import type { ExportFormat } from './utils/audio-logic';
import { Readable } from 'stream';

// Register custom protocol as privileged
protocol.registerSchemesAsPrivileged([
  { 
    scheme: 'media', 
    privileges: { 
      standard: true, 
      secure: true, 
      supportFetchAPI: true, 
      corsEnabled: true,
      stream: true 
    } 
  }
]);

const ffmpegBinaryName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';

const getExistingPath = (paths: Array<string | null | undefined>) => paths.find((candidate) => {
  if (!candidate) return false;

  try {
    return fs.existsSync(candidate) && fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
});

const resolveFfmpegPath = () => {
  const staticPath = typeof ffmpegStatic === 'string' ? ffmpegStatic : null;
  const unpackedStaticPath = staticPath?.replace('app.asar', 'app.asar.unpacked');
  const resourcePath = process.resourcesPath || '';

  return getExistingPath([
    path.join(resourcePath, ffmpegBinaryName),
    unpackedStaticPath,
    path.join(resourcePath, 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', ffmpegBinaryName),
    path.join(resourcePath, 'app.asar.unpacked', '.webpack', 'main', 'native_modules', ffmpegBinaryName),
    staticPath,
    path.resolve(app.getAppPath(), '..', 'node_modules', 'ffmpeg-static', ffmpegBinaryName),
    path.resolve(app.getAppPath(), 'node_modules', 'ffmpeg-static', ffmpegBinaryName),
  ]);
};

const ffmpegPath = resolveFfmpegPath();
if (!ffmpegPath) {
  console.error('[Main] FFmpeg binary was not found.', {
    ffmpegStatic,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
  });
} else {
  console.log('[Main] FFmpeg path:', ffmpegPath);
}

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

const createWindow = (): void => {
  const mainWindow = new BrowserWindow({
    height: 850,
    width: 1200,
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
    },
  });

  mainWindow.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
};

app.whenReady().then(() => {
  // FORCE CSP HEADERS
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': ["default-src 'self' 'unsafe-inline' data:; connect-src 'self' media: blob:; media-src 'self' media: blob:; img-src 'self' data:; script-src 'self' 'unsafe-eval' 'unsafe-inline';"]
      }
    });
  });

  protocol.handle('media', async (request) => {
    try {
      const url = new URL(request.url);
      let absolutePath = decodeURIComponent(url.pathname);
      
      if (process.platform === 'win32' && absolutePath.startsWith('/')) {
          absolutePath = absolutePath.slice(1);
      }

      if (!fs.existsSync(absolutePath)) {
        return new Response('Not Found', { status: 404 });
      }

      const stats = fs.statSync(absolutePath);
      const stream = fs.createReadStream(absolutePath);
      
      const ext = path.extname(absolutePath).toLowerCase();
      let contentType = 'audio/wav';
      if (ext === '.mp3') contentType = 'audio/mpeg';
      else if (ext === '.ogg') contentType = 'audio/ogg';
      else if (ext === '.flac') contentType = 'audio/flac';
      else if (ext === '.m4a') contentType = 'audio/mp4';

      const webStream = Readable.toWeb(stream) as ReadableStream;

      return new Response(webStream, {
        headers: {
          'Content-Type': contentType,
          'Content-Length': stats.size.toString(),
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*'
        }
      });
    } catch (err) {
      console.error(`[Protocol] Error:`, err);
      return new Response('Internal error', { status: 500 });
    }
  });
  
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('select-file', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aiff', 'aif'] }]
  });
  if (result.canceled) return null;
  return result.filePaths[0];
});

const renderLoop = ({
  filePath,
  start,
  end,
  crossfade,
  outputPath,
  outputFormat,
}: {
  filePath: string;
  start: number;
  end: number;
  crossfade: number;
  outputPath: string;
  outputFormat: ExportFormat;
}) => new Promise<string>((resolve, reject) => {
  try {
    if (!ffmpegPath) {
      throw new Error('FFmpeg binary was not found in packaged resources.');
    }

    const filter = generateFfmpegFilter(start, end, crossfade);
    const args = [
      '-hide_banner',
      '-y',
      '-i',
      filePath,
      '-filter_complex',
      `${filter}[out]`,
      '-map',
      '[out]',
      '-vn',
      ...getAudioOutputArgs(outputFormat),
      '-f',
      getFfmpegOutputFormat(outputFormat),
      outputPath,
    ];
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      console.error('FFmpeg spawn error:', err);
      reject(err);
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve(outputPath);
        return;
      }

      const error = new Error(`FFmpeg exited with code ${code}: ${stderr.trim()}`);
      console.error(error);
      reject(error);
    });
  } catch (err) {
    reject(err);
  }
});

const getAudioOutputArgs = (format: ExportFormat) => {
  if (format === 'wav') return ['-c:a', 'pcm_s16le'];
  if (format === 'aif') return ['-c:a', 'pcm_s16be'];
  if (format === 'mp3') return ['-c:a', 'libmp3lame', '-b:a', '192k'];
  if (format === 'aac') return ['-c:a', 'aac', '-b:a', '192k'];
  if (format === 'ogg') return ['-c:a', 'libvorbis', '-q:a', '5'];
  return [];
};

ipcMain.handle('generate-preview-loop', async (event, { filePath, start, end, crossfade }) => {
  const previewPath = path.join(os.tmpdir(), `autoloop-preview-${Date.now()}-${Math.round(crossfade * 1000)}.wav`);
  return renderLoop({
    filePath,
    start,
    end,
    crossfade,
    outputPath: previewPath,
    outputFormat: 'wav',
  });
});

ipcMain.handle('generate-loop', async (event, { filePath, start, end, crossfade }) => {
  const filters = getExportFormats(process.platform).map((format) => ({
    name: format.label,
    extensions: [format.extension],
  }));

  const finalOutput = await dialog.showSaveDialog({
    title: 'Save Loop',
    defaultPath: 'loop.wav',
    filters,
  });

  if (finalOutput.canceled) return null;

  const outputFormat = inferExportFormat(finalOutput.filePath);
  const outputPath = buildOutputPath(finalOutput.filePath, outputFormat);

  return renderLoop({
    filePath,
    start,
    end,
    crossfade,
    outputPath,
    outputFormat,
  });
});
