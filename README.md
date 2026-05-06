# Autoloop Sound

Autoloop Sound is an Electron app for making seamless audio loops from a selected region of an existing audio file. Very useful for creating loopable ambiences for game/vr projects. Drop in an audio file, drag across the waveform to choose the loop source, preview three crossfade options, then export the option you want.

## Screenshots

Before loading a file:

![Autoloop Sound before dropping a file](extra/drop.jpg)

After selecting a region, Autoloop Sound generates three loop options:

![Autoloop Sound after selecting a region with three generated options](extra/loop.jpg)

## Features

- Drag-and-drop audio import, with a file picker fallback.
- Waveform and spectral views for selecting loop regions.
- Automatic loop playback after a region is selected.
- Three crossfade preview options: Tight, Balanced, and Smooth.
- System save dialog export to WAV, MP3, AAC, OGG, and AIFF on macOS.
- FFmpeg-based rendering through `ffmpeg-static`.

## Requirements

- Node.js
- npm

The project bundles FFmpeg through `ffmpeg-static`, so a system FFmpeg install is not required for normal development.

## Development

Install dependencies:

```bash
npm install
```

Start the Electron app:

```bash
npm start
```

Run tests:

```bash
npm test
```

Package the app:

```bash
npm run package
```

## Usage

1. Drop an audio file into the app, or click the drop zone to choose one.
2. Drag across the waveform to select the section you want to loop.
3. Playback starts automatically in loop mode for the selected region.
4. Preview Tight, Balanced, or Smooth crossfade rendering with the play buttons.
5. Click the download button for the option you want and choose the output format and location in the system save dialog.

## Zooming

- Press `]` to zoom in on the waveform or spectrogram.
- Press `[` to zoom out.
- Use `Ctrl` + mouse wheel or trackpad pinch over the waveform area for continuous zoom control.
- When a region is selected, zoom changes stay centered on the selected region.

## Keyboard Shortcuts

Keyboard shortcuts are ignored while typing in text inputs.

| Shortcut | Action |
| --- | --- |
| `Space` or `K` | Toggle forward playback from the current playhead position. |
| `L` | Play forward from the current playhead position. |
| `J` | Play backward from the current playhead position. |
| `I` | Set the selection in point at the current playhead position. |
| `O` | Set the selection out point at the current playhead position. |
| `]` | Zoom in. |
| `[` | Zoom out. |

## Project Structure

- `src/App.tsx` - main renderer UI and preview/export flow.
- `src/components/WaveformView.tsx` - WaveSurfer waveform, spectrogram, region selection, and loop playback.
- `src/index.ts` - Electron main process, media protocol, save dialogs, and FFmpeg rendering.
- `src/preload.ts` - safe IPC bridge exposed to the renderer.
- `src/utils/audio-logic.ts` - shared path, FFmpeg filter, crossfade, and export-format helpers.
- `tests/` - Jest tests for audio logic and media path handling.
