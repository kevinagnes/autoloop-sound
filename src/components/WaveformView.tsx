import React, { useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.js';
import SpectrogramPlugin from 'wavesurfer.js/dist/plugins/spectrogram.js';
import { formatMediaUrl } from '../utils/audio-logic';

const MIN_ZOOM_SCALE = 1;
const MAX_ZOOM_SCALE = 40;
const ZOOM_FACTOR = 2;
const KEY_ZOOM_IDLE_MS = 80;
const PINCH_ZOOM_IDLE_MS = 220;
interface WaveformViewProps {
  filePath: string;
  onRegionSelected: (start: number, end: number) => void;
  onDurationAvailable: (duration: number) => void;
  onPeaksAvailable: (peaks: number[]) => void;
  showSpectrogram: boolean;
  externalRegion: { start: number; end: number } | null;
  playbackTime: number | null;
  onSourcePlaybackStart: () => void;
  onSelectionCleared: () => void;
  onSelectionBoundarySet: (boundary: 'in' | 'out', time: number) => void;
}

const WaveformView: React.FC<WaveformViewProps> = ({ 
  filePath, 
  onRegionSelected, 
  onDurationAvailable, 
  onPeaksAvailable,
  showSpectrogram,
  externalRegion,
  playbackTime,
  onSourcePlaybackStart,
  onSelectionCleared,
  onSelectionBoundarySet
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const spectrogramRef = useRef<HTMLDivElement>(null);
  const spectralSelectionRef = useRef<HTMLDivElement>(null);
  const wavesurfer = useRef<WaveSurfer | null>(null);
  const regionsPlugin = useRef<any>(null);
  const spectrogramPlugin = useRef<any>(null);
  const spectrogramWarmupTimer = useRef<number | null>(null);
  const spectralDragStart = useRef<number | null>(null);
  const reverseAudioContext = useRef<AudioContext | null>(null);
  const reverseSource = useRef<AudioBufferSourceNode | null>(null);
  const reverseStartedAt = useRef(0);
  const reverseStartedFrom = useRef(0);
  const reverseProgressFrame = useRef<number | null>(null);
  const reverseBufferCache = useRef<{ filePath: string; buffer: AudioBuffer } | null>(null);
  const sourceLoopFrame = useRef<number | null>(null);
  const externalRegionRef = useRef(externalRegion);
  const playbackTimeRef = useRef(playbackTime);
  const onSourcePlaybackStartRef = useRef(onSourcePlaybackStart);
  const onSelectionClearedRef = useRef(onSelectionCleared);
  const onSelectionBoundarySetRef = useRef(onSelectionBoundarySet);
  const zoomScale = useRef(MIN_ZOOM_SCALE);
  const queuedZoomScale = useRef<number | null>(null);
  const zoomTimer = useRef<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [duration, setDuration] = useState(0);
  const [sourcePlaybackTime, setSourcePlaybackTime] = useState<number | null>(null);
  const [spectralDraft, setSpectralDraft] = useState<{ start: number; end: number } | null>(null);
  const [renderedZoomScale, setRenderedZoomScale] = useState(MIN_ZOOM_SCALE);

  useEffect(() => {
    externalRegionRef.current = externalRegion;
  }, [externalRegion]);

  useEffect(() => {
    playbackTimeRef.current = playbackTime;
  }, [playbackTime]);

  useEffect(() => {
    onSourcePlaybackStartRef.current = onSourcePlaybackStart;
  }, [onSourcePlaybackStart]);

  useEffect(() => {
    onSelectionClearedRef.current = onSelectionCleared;
  }, [onSelectionCleared]);

  useEffect(() => {
    onSelectionBoundarySetRef.current = onSelectionBoundarySet;
  }, [onSelectionBoundarySet]);

  const getVisiblePlaybackTime = () => {
    return clampToLoopRegion(playbackTimeRef.current ?? sourcePlaybackTime ?? wavesurfer.current?.getCurrentTime() ?? 0);
  };

  const clampToLoopRegion = (time: number) => {
    const loopRegion = externalRegionRef.current;
    if (!loopRegion) return time;

    return Math.min(loopRegion.end, Math.max(loopRegion.start, time));
  };

  const stopReverseProgress = () => {
    if (reverseProgressFrame.current !== null) {
      cancelAnimationFrame(reverseProgressFrame.current);
      reverseProgressFrame.current = null;
    }
  };

  const stopReversePlayback = () => {
    stopReverseProgress();
    if (reverseSource.current) {
      try {
        reverseSource.current.stop();
      } catch {
        // Source nodes can only be stopped once.
      }
      reverseSource.current.disconnect();
      reverseSource.current = null;
    }
  };

  const stopSourceLoopGuard = () => {
    if (sourceLoopFrame.current !== null) {
      cancelAnimationFrame(sourceLoopFrame.current);
      sourceLoopFrame.current = null;
    }
  };

  const startSourceLoopGuard = () => {
    stopSourceLoopGuard();

    const tick = () => {
      const ws = wavesurfer.current;
      const loopRegion = externalRegionRef.current;
      if (!ws || !loopRegion || reverseSource.current) {
        sourceLoopFrame.current = null;
        return;
      }

      const currentTime = ws.getCurrentTime();
      if (currentTime < loopRegion.start || currentTime >= loopRegion.end) {
        ws.setTime(loopRegion.start);
        setSourcePlaybackTime(loopRegion.start);
        if (ws.isPlaying()) {
          ws.play(loopRegion.start, loopRegion.end).catch((error) => {
            console.error('[WaveformView] Loop restart failed:', error);
          });
        }
      } else {
        setSourcePlaybackTime(currentTime);
      }

      sourceLoopFrame.current = requestAnimationFrame(tick);
    };

    sourceLoopFrame.current = requestAnimationFrame(tick);
  };

  const stopSourcePlayback = () => {
    stopSourceLoopGuard();
    wavesurfer.current?.pause();
    stopReversePlayback();
  };

  const getReverseAudioContext = async () => {
    if (!reverseAudioContext.current) {
      reverseAudioContext.current = new AudioContext();
    }
    await reverseAudioContext.current.resume();
    return reverseAudioContext.current;
  };

  const getReversedBuffer = async () => {
    const ws = wavesurfer.current;
    const decodedData = ws?.getDecodedData();
    if (!decodedData) return null;

    if (reverseBufferCache.current?.filePath === filePath) {
      return reverseBufferCache.current.buffer;
    }

    const context = await getReverseAudioContext();
    const reversedBuffer = context.createBuffer(
      decodedData.numberOfChannels,
      decodedData.length,
      decodedData.sampleRate,
    );

    for (let channelIndex = 0; channelIndex < decodedData.numberOfChannels; channelIndex += 1) {
      const sourceChannel = decodedData.getChannelData(channelIndex);
      const reversedChannel = reversedBuffer.getChannelData(channelIndex);
      for (let index = 0; index < sourceChannel.length; index += 1) {
        reversedChannel[index] = sourceChannel[sourceChannel.length - 1 - index];
      }
    }

    reverseBufferCache.current = { filePath, buffer: reversedBuffer };
    return reversedBuffer;
  };

  const startReverseProgress = () => {
    stopReverseProgress();

    const tick = () => {
      const context = reverseAudioContext.current;
      const ws = wavesurfer.current;
      if (!context || !ws || !reverseSource.current) return;

      const elapsed = context.currentTime - reverseStartedAt.current;
      const nextTime = Math.max(0, reverseStartedFrom.current - elapsed);
      const loopRegion = externalRegionRef.current;
      if (loopRegion && nextTime <= loopRegion.start) {
        stopReversePlayback();
        playReverseFrom(loopRegion.end);
        return;
      }

      ws.setTime(nextTime);
      setSourcePlaybackTime(nextTime);

      if (nextTime <= 0) {
        stopReversePlayback();
        return;
      }

      reverseProgressFrame.current = requestAnimationFrame(tick);
    };

    reverseProgressFrame.current = requestAnimationFrame(tick);
  };

  const playForwardFrom = async (time = wavesurfer.current?.getCurrentTime() || 0) => {
    const ws = wavesurfer.current;
    if (!ws || duration <= 0) return;

    onSourcePlaybackStartRef.current();
    stopReversePlayback();
    const startTime = clampToLoopRegion(Math.min(duration, Math.max(0, time)));
    setSourcePlaybackTime(startTime);
    const loopRegion = externalRegionRef.current;

    try {
      if (loopRegion) {
        await ws.play(startTime, loopRegion.end);
        startSourceLoopGuard();
      } else {
        stopSourceLoopGuard();
        await ws.play(startTime);
      }
    } catch (error) {
      console.error('[WaveformView] Forward playback failed:', error);
    }
  };

  const playReverseFrom = async (time = wavesurfer.current?.getCurrentTime() || 0) => {
    const ws = wavesurfer.current;
    if (!ws || duration <= 0) return;

    onSourcePlaybackStartRef.current();
    ws.pause();
    stopReversePlayback();

    const startTime = clampToLoopRegion(Math.min(duration, Math.max(0, time)));
    if (startTime <= 0) {
      ws.setTime(0);
      setSourcePlaybackTime(0);
      return;
    }

    const reversedBuffer = await getReversedBuffer();
    if (!reversedBuffer) return;

    const context = await getReverseAudioContext();
    const source = context.createBufferSource();
    const reverseOffset = Math.max(0, reversedBuffer.duration - startTime);
    source.buffer = reversedBuffer;
    source.connect(context.destination);
    source.onended = () => {
      if (reverseSource.current === source) {
        stopReverseProgress();
        reverseSource.current = null;
      }
    };

    reverseStartedAt.current = context.currentTime;
    reverseStartedFrom.current = startTime;
    reverseSource.current = source;
    source.start(0, reverseOffset);
    setSourcePlaybackTime(startTime);
    startReverseProgress();
  };

  const toggleForwardPlayback = async () => {
    const ws = wavesurfer.current;
    if (!ws || duration <= 0) return;

    if (reverseSource.current) {
      stopReversePlayback();
      return;
    }

    if (ws.isPlaying()) {
      ws.pause();
      return;
    }

    await playForwardFrom(ws.getCurrentTime());
  };

  useEffect(() => {
    if (!containerRef.current || !spectrogramRef.current) return;

    try {
      const ws = WaveSurfer.create({
        container: containerRef.current,
        waveColor: '#6366f1',
        progressColor: '#a5b4fc',
        height: 150,
      });

      const regions = ws.registerPlugin(RegionsPlugin.create());
      regionsPlugin.current = regions;
      wavesurfer.current = ws;

      ws.on('ready', () => {
        const loadedDuration = ws.getDuration();
        setDuration(loadedDuration);
        onDurationAvailable(loadedDuration);
        setIsLoading(false);
        setError(null);
      });

      ws.on('decode', () => {
        const decodedData = ws.getDecodedData();
        if (!decodedData) return;

        const samples = 160;
        const channel = decodedData.getChannelData(0);
        const blockSize = Math.max(1, Math.floor(channel.length / samples));
        const peaks = Array.from({ length: samples }, (_, index) => {
          const start = index * blockSize;
          const end = Math.min(channel.length, start + blockSize);
          let peak = 0;
          for (let i = start; i < end; i += 1) {
            peak = Math.max(peak, Math.abs(channel[i] || 0));
          }
          return Number(peak.toFixed(4));
        });

        onPeaksAvailable(peaks);
      });

      ws.on('timeupdate', (currentTime) => {
        if (!reverseSource.current) {
          const loopRegion = externalRegionRef.current;
          if (loopRegion && currentTime >= loopRegion.end) {
            ws.setTime(loopRegion.start);
            setSourcePlaybackTime(loopRegion.start);
            playForwardFrom(loopRegion.start);
            return;
          }

          setSourcePlaybackTime(currentTime);
        }
      });

      ws.on('pause', () => {
        if (!reverseSource.current) {
          setSourcePlaybackTime(ws.getCurrentTime());
        }
      });

      ws.on('finish', () => {
        const loopRegion = externalRegionRef.current;
        if (loopRegion) {
          playForwardFrom(loopRegion.start);
          return;
        }

        setSourcePlaybackTime(ws.getCurrentTime());
      });

      ws.on('click', (relativeX) => {
        const targetTime = Math.min(ws.getDuration(), Math.max(0, relativeX * ws.getDuration()));
        if (externalRegionRef.current) {
          onSelectionClearedRef.current();
        }
        playForwardFrom(targetTime);
      });

      ws.on('error', (err) => {
        console.error('[WaveformView] WaveSurfer Error:', err);
        setError(`Audio Load Error: ${err}`);
        setIsLoading(false);
      });

      regions.on('region-created', (region) => {
          console.log('[WaveformView] Region created:', region.start, region.end);
          regions.getRegions().forEach(r => {
              if (r !== region) r.remove();
          });
          onRegionSelected(region.start, region.end);
      });

      regions.on('region-updated', (region) => {
          console.log('[WaveformView] Region updated:', region.start, region.end);
          onRegionSelected(region.start, region.end);
      });

      regions.enableDragSelection({
          color: 'rgba(99, 102, 241, 0.2)',
      });

      return () => {
        if (zoomTimer.current !== null) {
          window.clearTimeout(zoomTimer.current);
          zoomTimer.current = null;
        }
        if (spectrogramWarmupTimer.current !== null) {
          window.clearTimeout(spectrogramWarmupTimer.current);
          spectrogramWarmupTimer.current = null;
        }
        spectrogramPlugin.current?.destroy();
        spectrogramPlugin.current = null;
        stopSourceLoopGuard();
        stopSourcePlayback();
        reverseAudioContext.current?.close();
        ws.destroy();
      };
    } catch (e) {
      console.error('[WaveformView] Init Error:', e);
      setError(`Init Error: ${e}`);
    }
  }, []);

  const getViewportWidth = () => rootRef.current?.clientWidth || wavesurfer.current?.getWidth() || 0;

  const getEffectivePxPerSecond = () => {
    const currentDuration = duration || wavesurfer.current?.getDuration() || 0;
    const width = getViewportWidth();
    return currentDuration > 0 && width > 0 ? (width * zoomScale.current) / currentDuration : 0;
  };

  const centerScrollOnSelectedRegion = () => {
    const viewport = rootRef.current;
    if (!viewport) return;

    const pxPerSecond = getEffectivePxPerSecond();
    if (pxPerSecond <= 0) return;

    const visibleWidth = viewport.clientWidth;
    const currentCenterTime = (viewport.scrollLeft + (visibleWidth / 2)) / pxPerSecond;
    const anchorTime = externalRegion
      ? (externalRegion.start + externalRegion.end) / 2
      : currentCenterTime;
    const anchorX = anchorTime * pxPerSecond;
    const maxScroll = Math.max(0, viewport.scrollWidth - visibleWidth);
    const nextScroll = Math.min(maxScroll, Math.max(0, anchorX - (visibleWidth / 2)));
    viewport.scrollLeft = nextScroll;
  };

  const normalizeZoom = (nextZoom: number) => {
    return Math.min(MAX_ZOOM_SCALE, Math.max(MIN_ZOOM_SCALE, nextZoom));
  };

  const cacheSpectrogram = () => {
    const ws = wavesurfer.current;
    const spectrogramElement = spectrogramRef.current;
    if (!ws || !spectrogramElement || spectrogramPlugin.current || duration <= 0) return;

    spectrogramPlugin.current = ws.registerPlugin(SpectrogramPlugin.create({
      container: spectrogramElement,
      labels: true,
      height: 150,
    }));
  };

  useEffect(() => {
    if (duration <= 0) return;

    if (spectrogramWarmupTimer.current !== null) {
      window.clearTimeout(spectrogramWarmupTimer.current);
    }

    spectrogramWarmupTimer.current = window.setTimeout(() => {
      spectrogramWarmupTimer.current = null;
      cacheSpectrogram();
    }, 250);

    return () => {
      if (spectrogramWarmupTimer.current !== null) {
        window.clearTimeout(spectrogramWarmupTimer.current);
        spectrogramWarmupTimer.current = null;
      }
    };
  }, [duration]);

  useEffect(() => {
    if (showSpectrogram) {
      cacheSpectrogram();
    }
  }, [showSpectrogram, duration]);

  const commitZoom = () => {
    zoomTimer.current = null;

    const nextZoom = queuedZoomScale.current;
    queuedZoomScale.current = null;
    if (!wavesurfer.current || nextZoom === null || duration <= 0 || nextZoom === zoomScale.current) return;

    zoomScale.current = nextZoom;
    setRenderedZoomScale(nextZoom);
    requestAnimationFrame(centerScrollOnSelectedRegion);
  };

  const queueZoom = (nextZoom: number, idleDelay: number) => {
    queuedZoomScale.current = normalizeZoom(nextZoom);

    if (zoomTimer.current !== null) {
      window.clearTimeout(zoomTimer.current);
    }

    zoomTimer.current = window.setTimeout(commitZoom, idleDelay);
  };

  const applyZoom = (direction: 'in' | 'out') => {
    if (!wavesurfer.current || duration <= 0) return;

    const current = queuedZoomScale.current ?? zoomScale.current;
    let nextZoom = direction === 'in'
      ? current * ZOOM_FACTOR
      : current / ZOOM_FACTOR;

    queueZoom(nextZoom, KEY_ZOOM_IDLE_MS);
  };

  const applyPinchZoom = (deltaY: number) => {
    if (!wavesurfer.current || duration <= 0) return;

    const baseZoom = queuedZoomScale.current ?? zoomScale.current;
    const multiplier = Math.pow(ZOOM_FACTOR, -deltaY / 120);
    queueZoom(baseZoom * multiplier, PINCH_ZOOM_IDLE_MS);
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTextInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTextInput) return;

      if (event.key === ']') {
        event.preventDefault();
        applyZoom('in');
      } else if (event.key === '[') {
        event.preventDefault();
        applyZoom('out');
      } else if (event.key === ' ' || event.key.toLowerCase() === 'k') {
        event.preventDefault();
        toggleForwardPlayback();
      } else if (event.key.toLowerCase() === 'l') {
        event.preventDefault();
        playForwardFrom(getVisiblePlaybackTime());
      } else if (event.key.toLowerCase() === 'j') {
        event.preventDefault();
        playReverseFrom(getVisiblePlaybackTime());
      } else if (event.key.toLowerCase() === 'i') {
        event.preventDefault();
        const boundaryTime = clampToLoopRegion(getVisiblePlaybackTime());
        stopSourcePlayback();
        wavesurfer.current?.setTime(boundaryTime);
        setSourcePlaybackTime(boundaryTime);
        onSelectionBoundarySetRef.current('in', boundaryTime);
        playForwardFrom(boundaryTime);
      } else if (event.key.toLowerCase() === 'o') {
        event.preventDefault();
        onSelectionBoundarySetRef.current('out', clampToLoopRegion(getVisiblePlaybackTime()));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [duration]);

  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;

    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;

      event.preventDefault();
      applyPinchZoom(event.deltaY);
    };

    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, [duration]);

  useEffect(() => {
    if (wavesurfer.current && filePath) {
      setError(null);
      setIsLoading(true);
      zoomScale.current = MIN_ZOOM_SCALE;
      queuedZoomScale.current = null;
      setRenderedZoomScale(MIN_ZOOM_SCALE);
      if (rootRef.current) rootRef.current.scrollLeft = 0;
      if (zoomTimer.current !== null) {
        window.clearTimeout(zoomTimer.current);
        zoomTimer.current = null;
      }
      if (spectrogramWarmupTimer.current !== null) {
        window.clearTimeout(spectrogramWarmupTimer.current);
        spectrogramWarmupTimer.current = null;
      }
      spectrogramPlugin.current?.destroy();
      spectrogramPlugin.current = null;
      stopSourcePlayback();
      reverseBufferCache.current = null;
      setSourcePlaybackTime(null);
      spectrogramRef.current?.replaceChildren();
      const mediaUrl = formatMediaUrl(filePath);
      wavesurfer.current.load(mediaUrl).catch(err => {
        setError(`Failed to fetch: ${err.message || err}`);
        setIsLoading(false);
      });
      setSpectralDraft(null);
    }
  }, [filePath]);

  useEffect(() => {
    if (wavesurfer.current && regionsPlugin.current) {
        if (externalRegion) {
            const regions = regionsPlugin.current.getRegions();
            const exists = regions.find((r: any) => 
                Math.abs(r.start - externalRegion.start) < 0.01 && 
                Math.abs(r.end - externalRegion.end) < 0.01
            );
            
            if (!exists) {
                regionsPlugin.current.clearRegions();
                regionsPlugin.current.addRegion({
                    start: externalRegion.start,
                    end: externalRegion.end,
                    color: 'rgba(99, 102, 241, 0.2)',
                });
            }
        } else {
            if (regionsPlugin.current.getRegions().length > 0) {
                regionsPlugin.current.clearRegions();
            }
        }
    }
  }, [externalRegion]);

  useEffect(() => {
    const ws = wavesurfer.current;
    if (!ws || !externalRegion) return;

    ws.setTime(externalRegion.start);
    setSourcePlaybackTime(externalRegion.start);
    playForwardFrom(externalRegion.start);
  }, [externalRegion]);

  useEffect(() => {
    if (playbackTime !== null) {
      stopSourcePlayback();
    }
  }, [playbackTime]);

  const getSpectralTime = (clientX: number) => {
    const element = spectralSelectionRef.current;
    if (!element || duration <= 0) return 0;

    const rect = element.getBoundingClientRect();
    const pxPerSecond = getEffectivePxPerSecond();
    if (pxPerSecond <= 0) return 0;

    const localX = Math.min(rect.width, Math.max(0, clientX - rect.left));
    const currentScroll = rootRef.current?.scrollLeft || 0;
    return Math.min(duration, Math.max(0, (currentScroll + localX) / pxPerSecond));
  };

  const handleSpectralPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!showSpectrogram || duration <= 0) return;

    const start = getSpectralTime(event.clientX);
    spectralDragStart.current = start;
    setSpectralDraft({ start, end: start });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleSpectralPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (spectralDragStart.current === null) return;

    setSpectralDraft({
      start: spectralDragStart.current,
      end: getSpectralTime(event.clientX),
    });
  };

  const handleSpectralPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (spectralDragStart.current === null) return;

    const start = spectralDragStart.current;
    const end = getSpectralTime(event.clientX);
    spectralDragStart.current = null;
    setSpectralDraft(null);

    const orderedStart = Math.min(start, end);
    const orderedEnd = Math.max(start, end);
    if (orderedEnd - orderedStart >= 0.05) {
      onRegionSelected(orderedStart, orderedEnd);
    } else {
      if (externalRegionRef.current) {
        onSelectionClearedRef.current();
      }
      playForwardFrom(orderedStart);
    }
  };

  const displayedSpectralRegion = spectralDraft || externalRegion;
  const visiblePlaybackTime = playbackTime !== null || sourcePlaybackTime !== null
    ? clampToLoopRegion(playbackTime ?? sourcePlaybackTime ?? 0)
    : null;
  const playbackTimeStyle = visiblePlaybackTime !== null && duration > 0
    ? (() => {
        const pxPerSecond = getEffectivePxPerSecond();
        if (pxPerSecond <= 0) return undefined;

        return {
          left: `${Math.min(duration, Math.max(0, visiblePlaybackTime)) * pxPerSecond}px`,
        };
      })()
    : undefined;
  const spectralRegionStyle = displayedSpectralRegion && duration > 0
    ? (() => {
        const pxPerSecond = getEffectivePxPerSecond();
        if (pxPerSecond <= 0) return undefined;

        const start = Math.min(displayedSpectralRegion.start, displayedSpectralRegion.end);
        const end = Math.max(displayedSpectralRegion.start, displayedSpectralRegion.end);
        const currentScroll = rootRef.current?.scrollLeft || 0;
        return {
          left: `${(start * pxPerSecond) - currentScroll}px`,
          width: `${Math.max(2, (end - start) * pxPerSecond)}px`,
        };
      })()
    : undefined;

  return (
    <div ref={rootRef} className="wave-viewport">
      {isLoading && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10, background: 'rgba(15, 23, 42, 0.5)' }}>
          <div className="status-badge">Loading...</div>
        </div>
      )}
      {error && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10, background: 'rgba(15, 23, 42, 0.85)', color: '#ef4444', padding: '24px', textAlign: 'center' }}>
          <div>
            <strong>Error:</strong> {error}
            <br />
            <button className="secondary" onClick={() => window.location.reload()} style={{ marginTop: '10px' }}>Reload</button>
          </div>
        </div>
      )}
      <div
        ref={containerRef}
        className={`visual-layer ${showSpectrogram ? 'is-hidden' : 'is-visible'}`}
        style={{ width: `${renderedZoomScale * 100}%` }}
      />
      <div
        ref={spectrogramRef}
        className={`visual-layer ${showSpectrogram ? 'is-visible' : 'is-hidden'}`}
        style={{ width: `${renderedZoomScale * 100}%` }}
      />
      {showSpectrogram && (
        <div
          ref={spectralSelectionRef}
          className="spectral-selection-layer"
          onPointerDown={handleSpectralPointerDown}
          onPointerMove={handleSpectralPointerMove}
          onPointerUp={handleSpectralPointerUp}
          onPointerCancel={() => {
            spectralDragStart.current = null;
            setSpectralDraft(null);
          }}
        >
          {spectralRegionStyle && <div className="spectral-region" style={spectralRegionStyle} />}
        </div>
      )}
      {playbackTimeStyle && <div className="waveform-playhead" style={playbackTimeStyle} />}
    </div>
  );
};

export default WaveformView;
