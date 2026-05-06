import { formatMediaUrl } from '../src/utils/audio-logic';

describe('Integration Path Mapping', () => {
  test('End-to-end path mapping (Unix)', () => {
    const originalPath = '/Users/test/music/file.mp3';
    const mediaUrl = formatMediaUrl(originalPath);
    expect(mediaUrl).toBe('media://local/Users/test/music/file.mp3');
    
    const pathPart = mediaUrl.replace('media://local', '');
    const decodedPath = decodeURIComponent(pathPart);
    expect(decodedPath).toBe(originalPath);
  });

  test('End-to-end path mapping (Windows)', () => {
    const originalPath = 'C:\\Users\\test\\music\\file.mp3';
    const mediaUrl = formatMediaUrl(originalPath);
    expect(mediaUrl).toBe('media://local/C:/Users/test/music/file.mp3');
    
    const pathPart = mediaUrl.replace('media://local', '');
    const decodedPath = decodeURIComponent(pathPart);
    expect(decodedPath).toBe('/C:/Users/test/music/file.mp3');
  });
});
