export function generateFfmpegFilter(start: number, end: number, crossfade: number): string {
  const duration = end - start;
  if (duration <= crossfade) {
    throw new Error('Selection is too short for crossfade.');
  }

  return `atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,asplit[a][b];` +
         `[a]atrim=start=0:end=${duration - crossfade},asetpts=PTS-STARTPTS[main];` +
         `[b]atrim=start=${duration - crossfade}:end=${duration},asetpts=PTS-STARTPTS[tail];` +
         `[tail][main]acrossfade=d=${crossfade}:c1=tri:c2=tri`;
}

export function formatMediaUrl(filePath: string): string {
  // Using media://local/path to ensure new URL(url).pathname works correctly
  const normalizedPath = filePath.replace(/\\/g, '/');
  const pathPart = normalizedPath.startsWith('/') ? normalizedPath : '/' + normalizedPath;
  return `media://local${pathPart}`;
}

export type ExportFormat = 'wav' | 'mp3' | 'aac' | 'aif' | 'ogg';

export interface ExportFormatOption {
  label: string;
  extension: ExportFormat;
}

export interface CrossfadeOption {
  id: string;
  label: string;
  seconds: number;
}

export function getExportFormats(platform: string = process.platform): ExportFormatOption[] {
  const formats: ExportFormatOption[] = [
    { label: 'WAV', extension: 'wav' },
    { label: 'MP3', extension: 'mp3' },
    { label: 'AAC', extension: 'aac' },
    { label: 'OGG', extension: 'ogg' },
  ];

  if (platform === 'darwin') {
    formats.splice(3, 0, { label: 'AIFF', extension: 'aif' });
  }

  return formats;
}

export function getFfmpegOutputFormat(format: ExportFormat): string {
  if (format === 'aac') return 'adts';
  if (format === 'aif') return 'aiff';
  return format;
}

export function inferExportFormat(filePath: string): ExportFormat {
  const extension = filePath.split('.').pop()?.toLowerCase();
  if (extension === 'mp3' || extension === 'aac' || extension === 'aif' || extension === 'ogg' || extension === 'wav') {
    return extension;
  }
  if (extension === 'aiff') return 'aif';
  return 'wav';
}

export function buildOutputPath(filePath: string, fallbackFormat: ExportFormat): string {
  const extensionPattern = /\.(wav|mp3|aac|aif|aiff|ogg)$/i;
  if (extensionPattern.test(filePath)) {
    return filePath;
  }
  return `${filePath}.${fallbackFormat}`;
}

export function getCrossfadeOptions(selectionDuration: number): CrossfadeOption[] {
  return [
    { id: 'tight', label: 'Tight', seconds: Number((selectionDuration * 0.05).toFixed(2)) },
    { id: 'balanced', label: 'Balanced', seconds: Number((selectionDuration * 0.15).toFixed(2)) },
    { id: 'smooth', label: 'Smooth', seconds: Number((selectionDuration * 0.25).toFixed(2)) },
  ];
}
