import React, { useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import { formatMediaUrl } from '../utils/audio-logic';

interface GeneratedLoopWaveformProps {
  filePath: string | null;
  progress: number;
  active: boolean;
}

const GeneratedLoopWaveform: React.FC<GeneratedLoopWaveformProps> = ({ filePath, progress, active }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const wavesurfer = useRef<WaveSurfer | null>(null);
  const resizeObserver = useRef<ResizeObserver | null>(null);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const ws = WaveSurfer.create({
      container,
      waveColor: '#6366f1',
      progressColor: '#a5b4fc',
      cursorColor: '#ffffff',
      cursorWidth: 1,
      height: 38,
      interact: false,
      fillParent: true,
    });

    wavesurfer.current = ws;
    ws.on('ready', () => {
      setDuration(ws.getDuration());
    });

    resizeObserver.current = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width && width > 0) {
        ws.setOptions({ width: `${Math.round(width)}px` });
      }
    });
    resizeObserver.current.observe(container);

    return () => {
      resizeObserver.current?.disconnect();
      resizeObserver.current = null;
      ws.destroy();
      wavesurfer.current = null;
    };
  }, []);

  useEffect(() => {
    const ws = wavesurfer.current;
    if (!ws || !filePath) return;

    setDuration(0);
    ws.load(formatMediaUrl(filePath)).catch((error) => {
      console.error('[GeneratedLoopWaveform] load failed:', error);
    });
  }, [filePath]);

  useEffect(() => {
    const ws = wavesurfer.current;
    if (!ws || duration <= 0) return;

    ws.setTime(Math.min(duration, Math.max(0, progress * duration)));
  }, [duration, progress]);

  return (
    <div className="generated-loop-waveform">
      <div ref={containerRef} className="generated-loop-waveform-engine" />
      {!filePath && <div className="generated-loop-placeholder">Rendering...</div>}
      <span
        className={`generated-loop-playhead ${active ? 'is-active' : ''}`}
        style={{ left: `${Math.min(100, Math.max(0, progress * 100))}%` }}
      />
    </div>
  );
};

export default GeneratedLoopWaveform;
