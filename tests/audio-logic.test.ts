import {
  buildOutputPath,
  generateFfmpegFilter,
  formatMediaUrl,
  getCrossfadeOptions,
  getExportFormats,
  getFfmpegOutputFormat,
  inferExportFormat,
} from '../src/utils/audio-logic';

describe('audio-logic', () => {
  test('generateFfmpegFilter creates valid filter string', () => {
    const filter = generateFfmpegFilter(10, 20, 2);
    expect(filter).toContain('atrim=start=10:end=20');
    expect(filter).toContain('acrossfade=d=2');
  });

  test('formatMediaUrl handles paths correctly', () => {
    expect(formatMediaUrl('/Users/test/audio.wav')).toBe('media://local/Users/test/audio.wav');
    expect(formatMediaUrl('C:\\test\\audio.wav')).toBe('media://local/C:/test/audio.wav');
  });

  test('generateFfmpegFilter rejects crossfades longer than the selection', () => {
    expect(() => generateFfmpegFilter(1, 2, 1)).toThrow('Selection is too short for crossfade.');
  });

  test('getCrossfadeOptions returns 5, 15, and 25 percent preview options', () => {
    const options = getCrossfadeOptions(10);
    expect(options).toHaveLength(3);
    expect(options.map((option) => option.id)).toEqual(['tight', 'balanced', 'smooth']);
    expect(options.map((option) => option.seconds)).toEqual([0.5, 1.5, 2.5]);
  });

  test('getExportFormats includes AIFF only on macOS', () => {
    expect(getExportFormats('darwin').map((format) => format.extension)).toEqual(['wav', 'mp3', 'aac', 'aif', 'ogg']);
    expect(getExportFormats('linux').map((format) => format.extension)).toEqual(['wav', 'mp3', 'aac', 'ogg']);
  });

  test('inferExportFormat and ffmpeg format mapping handle save dialog paths', () => {
    expect(inferExportFormat('/tmp/loop.aiff')).toBe('aif');
    expect(inferExportFormat('/tmp/loop.unknown')).toBe('wav');
    expect(getFfmpegOutputFormat('aac')).toBe('adts');
    expect(getFfmpegOutputFormat('aif')).toBe('aiff');
  });

  test('buildOutputPath appends a fallback extension when the dialog path has none', () => {
    expect(buildOutputPath('/tmp/loop', 'wav')).toBe('/tmp/loop.wav');
    expect(buildOutputPath('/tmp/loop.mp3', 'wav')).toBe('/tmp/loop.mp3');
  });
});
