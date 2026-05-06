import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileAudio, Pause, Play, RotateCcw, Trash2, Upload } from 'lucide-react';
import GeneratedLoopWaveform from './components/GeneratedLoopWaveform';
import WaveformView from './components/WaveformView';
import { formatMediaUrl, getCrossfadeOptions } from './utils/audio-logic';
import type { CrossfadeOption } from './utils/audio-logic';

const getDisplayName = (filePath: string) => filePath.split(/[\\/]/).pop() || filePath;

const App: React.FC = () => {
  const [filePath, setFilePath] = useState<string | null>(null);
  const [showSpectrogram, setShowSpectrogram] = useState(false);
  const [region, setRegion] = useState<{ start: number; end: number } | null>(null);
  const [pendingInPoint, setPendingInPoint] = useState<number | null>(null);
  const [fileDuration, setFileDuration] = useState(0);
  const [activePreview, setActivePreview] = useState<string | null>(null);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewProgress, setPreviewProgress] = useState(0);
  const [autoGenerate, setAutoGenerate] = useState(true);
  const [generatedOptions, setGeneratedOptions] = useState<CrossfadeOption[]>([]);
  const [previewPaths, setPreviewPaths] = useState<Record<string, string>>({});
  const [isSelectionPreviewPlaying, setIsSelectionPreviewPlaying] = useState(false);
  const [busyOption, setBusyOption] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const previewSource = useRef<AudioBufferSourceNode | null>(null);
  const previewRequestId = useRef(0);
  const previewStartedAt = useRef(0);
  const previewDuration = useRef(0);
  const previewProgressFrame = useRef<number | null>(null);
  const sourceBuffer = useRef<AudioBuffer | null>(null);
  const sourceBufferPath = useRef<string | null>(null);
  const autoGenerateRef = useRef(autoGenerate);
  const optionGenerationRequestId = useRef(0);

  const selectionDuration = region ? region.end - region.start : 0;
  const pendingOptions = useMemo(() => getCrossfadeOptions(selectionDuration), [selectionDuration]);
  const waveformPlaybackTime = region && isPreviewPlaying
    ? region.start + (previewProgress * selectionDuration)
    : null;

  useEffect(() => {
    autoGenerateRef.current = autoGenerate;
  }, [autoGenerate]);

  const loadFile = (path: string) => {
    stopPreview();
    setFilePath(path);
    setRegion(null);
    setPendingInPoint(null);
    setGeneratedOptions([]);
    setPreviewPaths({});
    setFileDuration(0);
    setActivePreview(null);
    setIsPreviewPlaying(false);
    setIsSelectionPreviewPlaying(false);
    setPreviewProgress(0);
    setMessage(null);
  };

  const handleSelectFile = async () => {
    const path = await window.electronAPI.selectFile();
    if (path) loadFile(path);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const file = event.dataTransfer.files[0];
    const droppedPath = file ? window.electronAPI.getDroppedFilePath(file) : '';
    if (droppedPath) {
      loadFile(droppedPath);
    } else {
      setMessage('Drop an audio file from your system.');
    }
  };

  const handleRegionSelected = (start: number, end: number) => {
    stopPreview();
    setRegion({ start, end });
    setPendingInPoint(null);
    setGeneratedOptions(autoGenerateRef.current ? getCrossfadeOptions(end - start) : []);
    setPreviewPaths({});
    setActivePreview(null);
    setIsPreviewPlaying(false);
    setIsSelectionPreviewPlaying(false);
    setPreviewProgress(0);
    setMessage(null);
  };

  const handleSelectionBoundarySet = (boundary: 'in' | 'out', time: number) => {
    const minimumDuration = 0.05;
    const clampedTime = Math.min(fileDuration, Math.max(0, time));
    if (boundary === 'in') {
      setPendingInPoint(clampedTime);
      setMessage(`In set at ${clampedTime.toFixed(2)}s`);
      return;
    }

    const startPoint = pendingInPoint ?? region?.start;
    if (startPoint === undefined) {
      setPendingInPoint(clampedTime);
      setMessage(`In set at ${clampedTime.toFixed(2)}s`);
      return;
    }

    const nextRegion = (() => {
      if (clampedTime >= startPoint + minimumDuration) {
        return {
          start: startPoint,
          end: clampedTime,
        };
      }

      return {
        start: Math.max(0, clampedTime - minimumDuration),
        end: clampedTime,
      };
    })();

    handleRegionSelected(nextRegion.start, nextRegion.end);
  };

  const restart = () => {
    stopPreview();
    setFilePath(null);
    setRegion(null);
    setPendingInPoint(null);
    setGeneratedOptions([]);
    setPreviewPaths({});
    setFileDuration(0);
    setActivePreview(null);
    setIsPreviewPlaying(false);
    setIsSelectionPreviewPlaying(false);
    setPreviewProgress(0);
    setMessage(null);
  };

  const clearSelection = () => {
    stopPreview();
    setRegion(null);
    setPendingInPoint(null);
    setGeneratedOptions([]);
    setPreviewPaths({});
    setActivePreview(null);
    setIsPreviewPlaying(false);
    setIsSelectionPreviewPlaying(false);
    setPreviewProgress(0);
    setMessage(null);
  };

  const generateOptionsForSelection = () => {
    if (!region) return [];
    const nextOptions = getCrossfadeOptions(region.end - region.start);
    setGeneratedOptions(nextOptions);
    setPreviewPaths({});
    return nextOptions;
  };

  const renderPreviewPaths = async (options: CrossfadeOption[], mode: 'auto' | 'manual') => {
    if (!filePath || !region || options.length === 0) return null;
    if (mode === 'auto' && !autoGenerateRef.current) return null;

    const requestId = optionGenerationRequestId.current + 1;
    optionGenerationRequestId.current = requestId;
    setBusyOption('generate');
    setMessage(null);

    try {
      const entries = await Promise.all(options.map(async (option) => {
        const previewPath = await window.electronAPI.generatePreviewLoop({
          filePath,
          start: region.start,
          end: region.end,
          crossfade: option.seconds,
        });
        return [option.id, previewPath] as const;
      }));

      if (requestId !== optionGenerationRequestId.current) return null;
      if (mode === 'auto' && !autoGenerateRef.current) return null;

      const nextPreviewPaths = Object.fromEntries(entries.filter((entry): entry is [string, string] => Boolean(entry[1])));
      setPreviewPaths(nextPreviewPaths);
      return nextPreviewPaths;
    } catch (error) {
      console.error(error);
      setMessage('Preview generation failed. Try a shorter crossfade or a different region.');
      return null;
    } finally {
      if (requestId === optionGenerationRequestId.current) {
        setBusyOption(null);
      }
    }
  };

  const handleAutoGenerateChange = (enabled: boolean) => {
    autoGenerateRef.current = enabled;
    setAutoGenerate(enabled);

    if (!enabled) {
      stopPreview();
      setGeneratedOptions([]);
      setPreviewPaths({});
      setActivePreview(null);
      setPreviewProgress(0);
      setBusyOption(null);
      return;
    }

    if (region) {
      generateOptionsForSelection();
    }
  };

  const stopPreviewProgress = () => {
    if (previewProgressFrame.current !== null) {
      cancelAnimationFrame(previewProgressFrame.current);
      previewProgressFrame.current = null;
    }
  };

  const startPreviewProgress = () => {
    stopPreviewProgress();

    const tick = () => {
      const context = audioContext.current;
      const duration = previewDuration.current;
      if (!context || duration <= 0 || !previewSource.current) return;

      const elapsed = context.currentTime - previewStartedAt.current;
      setPreviewProgress((elapsed % duration) / duration);
      previewProgressFrame.current = requestAnimationFrame(tick);
    };

    previewProgressFrame.current = requestAnimationFrame(tick);
  };

  const stopPreview = () => {
    previewRequestId.current += 1;
    stopPreviewProgress();
    if (previewSource.current) {
      try {
        previewSource.current.stop();
      } catch {
        // Source nodes can only be stopped once.
      }
      previewSource.current.disconnect();
      previewSource.current = null;
    }
    setIsPreviewPlaying(false);
    setIsSelectionPreviewPlaying(false);
  };

  const playDecodedPreview = async (previewPath: string, requestId: number) => {
    if (!audioContext.current) {
      audioContext.current = new AudioContext();
    }

    const context = audioContext.current;
    await context.resume();

    const response = await fetch(formatMediaUrl(previewPath), { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`Preview fetch failed: ${response.status}`);
    }

    const audioData = await response.arrayBuffer();
    const buffer = await context.decodeAudioData(audioData.slice(0));
    if (requestId !== previewRequestId.current) return false;

    stopPreview();
    previewRequestId.current = requestId;

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = buffer.duration;
    source.connect(context.destination);
    previewDuration.current = buffer.duration;
    previewStartedAt.current = context.currentTime;
    source.start();
    previewSource.current = source;
    setPreviewProgress(0);
    setIsPreviewPlaying(true);
    setIsSelectionPreviewPlaying(false);
    startPreviewProgress();
    return true;
  };

  const getAudioContext = async () => {
    if (!audioContext.current) {
      audioContext.current = new AudioContext();
    }
    await audioContext.current.resume();
    return audioContext.current;
  };

  const getSourceBuffer = async () => {
    if (!filePath) return null;
    const context = await getAudioContext();
    if (sourceBuffer.current && sourceBufferPath.current === filePath) {
      return sourceBuffer.current;
    }

    const response = await fetch(formatMediaUrl(filePath), { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`Source fetch failed: ${response.status}`);
    }

    const audioData = await response.arrayBuffer();
    const buffer = await context.decodeAudioData(audioData.slice(0));
    sourceBuffer.current = buffer;
    sourceBufferPath.current = filePath;
    return buffer;
  };

  const playSelectionPreview = async () => {
    if (!region) return;

    if (isSelectionPreviewPlaying) {
      stopPreview();
      return;
    }

    setBusyOption('selection');
    setMessage(null);
    const requestId = previewRequestId.current + 1;
    previewRequestId.current = requestId;

    try {
      const context = await getAudioContext();
      const buffer = await getSourceBuffer();
      if (!buffer || requestId !== previewRequestId.current) return;

      stopPreview();
      previewRequestId.current = requestId;

      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = region.start;
      source.loopEnd = region.end;
      source.connect(context.destination);

      const duration = Math.max(0.05, region.end - region.start);
      previewDuration.current = duration;
      previewStartedAt.current = context.currentTime;
      source.start(0, region.start);
      previewSource.current = source;
      setActivePreview('selection');
      setPreviewProgress(0);
      setIsSelectionPreviewPlaying(true);
      setIsPreviewPlaying(true);
      startPreviewProgress();
    } catch (error) {
      console.error(error);
      setMessage('Selection preview failed.');
    } finally {
      setBusyOption(null);
    }
  };

  const playPreview = async (option: CrossfadeOption, mode: 'auto' | 'manual' = 'manual', generatedPath?: string) => {
    if (!filePath || !region) return;
    if (mode === 'auto' && !autoGenerateRef.current) return;

    if (activePreview === option.id && isPreviewPlaying) {
      stopPreview();
      setActivePreview(option.id);
      return;
    }

    setBusyOption(option.id);
    setMessage(null);
    const requestId = previewRequestId.current + 1;
    previewRequestId.current = requestId;
    try {
      const previewPath = generatedPath || previewPaths[option.id] || await window.electronAPI.generatePreviewLoop({
          filePath,
          start: region.start,
          end: region.end,
          crossfade: option.seconds,
        });

      if (!previewPath) return;
      if (!previewPaths[option.id]) {
        setPreviewPaths((current) => ({ ...current, [option.id]: previewPath }));
      }
      if (requestId !== previewRequestId.current) return;
      if (mode === 'auto' && !autoGenerateRef.current) return;

      const didStart = await playDecodedPreview(previewPath, requestId);
      if (!didStart || requestId !== previewRequestId.current) return;
      if (mode === 'auto' && !autoGenerateRef.current) return;

      setActivePreview(option.id);
    } catch (error) {
      console.error(error);
      setMessage('Preview failed. Try a shorter crossfade or a different region.');
    } finally {
      setBusyOption(null);
    }
  };

  useEffect(() => {
    if (!autoGenerate || !filePath || !region || generatedOptions.length < 2) return;

    const balancedOption = generatedOptions[1];
    const timeout = window.setTimeout(() => {
      renderPreviewPaths(generatedOptions, 'auto').then((paths) => {
        const balancedPath = paths?.[balancedOption.id];
        if (balancedPath) {
          playPreview(balancedOption, 'auto', balancedPath);
        }
      });
    }, 350);

    return () => window.clearTimeout(timeout);
  }, [autoGenerate, filePath, region?.start, region?.end, generatedOptions]);

  useEffect(() => () => {
    stopPreview();
    audioContext.current?.close();
  }, []);

  const downloadLoop = async (option: CrossfadeOption) => {
    if (!filePath || !region) return;

    setBusyOption(option.id);
    setMessage(null);
    try {
      const outputPath = await window.electronAPI.generateLoop({
        filePath,
        start: region.start,
        end: region.end,
        crossfade: option.seconds,
      });
      if (outputPath) {
        setMessage(`Saved ${getDisplayName(outputPath)}`);
      }
    } catch (error) {
      console.error(error);
      setMessage('Export failed. Check the selected region and output format.');
    } finally {
      setBusyOption(null);
    }
  };

  if (!filePath) {
    return (
      <main className="app-shell">
        <section
          className="drop-zone"
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
          onClick={handleSelectFile}
        >
          <Upload size={36} aria-hidden="true" />
          <h1>Autoloop Sound</h1>
          <p>Drop an audio file to start selecting a loop region.</p>
          <button type="button">
            <FileAudio size={16} aria-hidden="true" />
            Choose Audio
          </button>
          {message && <div className="inline-message">{message}</div>}
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <section className="workspace">
        <header className="top-bar">
          <div className="file-summary">
            <FileAudio size={18} aria-hidden="true" />
            <div>
              <strong>{getDisplayName(filePath)}</strong>
              <span>{fileDuration ? `${fileDuration.toFixed(2)}s loaded` : 'Loading audio...'}</span>
            </div>
          </div>
          <div className="top-actions">
            <button type="button" className="secondary icon-button" onClick={() => setShowSpectrogram((value) => !value)} title="Toggle waveform and spectral view">
              <RotateCcw size={16} aria-hidden="true" />
              {showSpectrogram ? 'Waveform' : 'Spectral'}
            </button>
            <button type="button" className="secondary icon-button" onClick={restart} title="Restart with another file">
              <Trash2 size={16} aria-hidden="true" />
              Restart
            </button>
          </div>
        </header>

        <div className="waveform-panel">
          <WaveformView
            filePath={filePath}
            onRegionSelected={handleRegionSelected}
            onDurationAvailable={setFileDuration}
            onPeaksAvailable={() => undefined}
            showSpectrogram={showSpectrogram}
            externalRegion={region}
            playbackTime={waveformPlaybackTime}
            onSourcePlaybackStart={stopPreview}
            onSelectionCleared={clearSelection}
            onSelectionBoundarySet={handleSelectionBoundarySet}
          />
        </div>

        <section className="selection-panel">
          <div>
            <span className="eyebrow">Selection</span>
            <strong>
              {region
                ? `${region.start.toFixed(2)}s - ${region.end.toFixed(2)}s`
                : pendingInPoint !== null
                  ? `In ${pendingInPoint.toFixed(2)}s - press O to set out`
                : 'Drag across the audio to select a region'}
            </strong>
          </div>
          <div className="selection-actions">
            {region && <span className="status-badge">{selectionDuration.toFixed(2)}s</span>}
            <label className="toggle-control">
              <input
                type="checkbox"
                checked={autoGenerate}
                onChange={(event) => handleAutoGenerateChange(event.target.checked)}
              />
              Auto generate
            </label>
            {region && (
              <button
                type="button"
                className="secondary compact-button icon-compact"
                onClick={playSelectionPreview}
                disabled={busyOption !== null}
                title="Preview selected source region"
              >
                {isSelectionPreviewPlaying ? (
                  <Pause size={14} aria-hidden="true" />
                ) : (
                  <Play size={14} aria-hidden="true" />
                )}
                Selection
              </button>
            )}
            {region && !autoGenerate && (
              <button
                type="button"
                className="compact-button"
                onClick={async () => {
                  const nextOptions = generateOptionsForSelection();
                  const paths = await renderPreviewPaths(nextOptions, 'manual');
                  const balancedPath = paths?.[nextOptions[1]?.id];
                  if (nextOptions.length >= 2 && balancedPath) {
                    playPreview(nextOptions[1], 'manual', balancedPath);
                  }
                }}
                disabled={busyOption !== null || pendingOptions.length < 2}
              >
                Generate
              </button>
            )}
            {region && (
              <button type="button" className="secondary compact-button" onClick={clearSelection}>
                Clear selection
              </button>
            )}
          </div>
        </section>

        {region && generatedOptions.length > 0 && (
          <section className="options-grid" aria-label="Crossfade options">
            {generatedOptions.map((option) => (
              <article key={option.id} className={`option-card ${activePreview === option.id ? 'is-active' : ''}`}>
                <div>
                  <span className="eyebrow">{option.seconds.toFixed(2)}s crossfade</span>
                  <h2>{option.label}</h2>
                  <GeneratedLoopWaveform
                    filePath={previewPaths[option.id] || null}
                    active={activePreview === option.id && isPreviewPlaying}
                    progress={activePreview === option.id ? previewProgress : 0}
                  />
                </div>
                <div className="option-actions">
                  <button type="button" className="secondary icon-only" onClick={() => playPreview(option)} disabled={busyOption !== null} title={`Preview ${option.label}`}>
                    {activePreview === option.id && isPreviewPlaying ? (
                      <Pause size={16} aria-hidden="true" />
                    ) : (
                      <Play size={16} aria-hidden="true" />
                    )}
                  </button>
                  <button type="button" className="icon-only" onClick={() => downloadLoop(option)} disabled={busyOption !== null} title={`Download ${option.label}`}>
                    <Download size={16} aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </section>
        )}

        {message && <div className="inline-message">{message}</div>}
      </section>
    </main>
  );
};

export default App;
