import { formatMediaUrl } from '../src/utils/audio-logic';

describe('Reproduction: Specific User Path', () => {
  const userPath = '/Users/kevinagnes/Music/Logic/cidadesubmersa_sounds/Ambience, Underwater, Designed Water, Aquarium, Bubbles 03 SND77053 1.mp3';

  test('Protocol formatting and decoding for special characters', () => {
    const mediaUrl = formatMediaUrl(userPath);
    expect(mediaUrl).toContain('media://local/Users/kevinagnes/Music/Logic/cidadesubmersa_sounds/');
    
    const pathPart = mediaUrl.replace('media://local', '');
    const decodedPath = decodeURIComponent(pathPart);
    expect(decodedPath).toBe(userPath);
  });
});
