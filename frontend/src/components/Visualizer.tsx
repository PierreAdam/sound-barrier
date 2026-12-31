import { useEffect, useMemo, useRef, useState } from "react";

import { frameLoop } from "../frames";
import { analyserFor, detailAnalyser } from "../player/audioGraph";
import { usePlayer } from "../player/PlayerContext";
import { useFrameRate } from "../preferences/lowPower";
import { createRenderer, usesWebGL, type VisualizerStyle } from "./visualizerStyles";

/**
 * What is playing, drawn in a style (visualizerStyles.ts) in the canvas' CSS color (the
 * accent). Animates only while playing (and browsers pause animation frames in hidden
 * tabs), at fewer frames with "Lighter animations".
 */
export function Visualizer({
  className = "",
  style = "bars",
  bars = 48,
}: {
  className?: string;
  style?: VisualizerStyle;
  bars?: number; // the "bars" style
}) {
  const { engine, state, remote } = usePlayer();
  const canvas = useRef<HTMLCanvasElement>(null);
  const playing = state.playing;
  const track = state.current?.id ?? null;
  const fps = useFrameRate();
  // Not shown (hidden by the layout, e.g. Now playing on phones): no Web Audio at all
  // until it is, playback then goes straight to the speakers.
  const [shown, setShown] = useState(false);
  // Kept across pause / play: the spectrogram and the ridgelines keep their history.
  const render = useMemo(() => createRenderer(style, bars), [style, bars]);

  useEffect(() => () => render.dispose?.(), [render]);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setShown(element.getClientRects().length > 0 && element.clientWidth > 0));
    observer.observe(element);
    return () => observer.disconnect();
  }, [remote]);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !shown) return;
    const analyser = analyserFor(engine);
    // A canvas keeps the kind of context it was first asked for: the WebGL styles get
    // a canvas of their own (the views give the Visualizer a key per style).
    const webgl = usesWebGL(style);
    const context = webgl ? null : element.getContext("2d");
    if (!analyser || (!webgl && !context)) return;
    const detail = detailAnalyser();
    const frequencies = new Uint8Array(analyser.frequencyBinCount);
    const wave = new Uint8Array(analyser.fftSize);
    // Up to ~16 kHz (the top of the spectrum is mostly empty), low frequencies spread out.
    const usable = Math.floor(frequencies.length * 0.72);
    // The accent, read when the theme or the accent changes: reading it at every frame
    // made the browser recompute the page's styles each time.
    let color = getComputedStyle(element).color;
    const themes = new MutationObserver(() => {
      color = getComputedStyle(element).color;
    });
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-accent"] });

    const draw = (_now: number, elapsed: number) => {
      // A shader runs for every pixel: at most one per CSS pixel (soft shapes, no loss).
      const ratio = webgl ? Math.min(window.devicePixelRatio || 1, 1) : window.devicePixelRatio || 1;
      const width = Math.round(element.clientWidth * ratio);
      const height = Math.round(element.clientHeight * ratio);
      if (element.width !== width || element.height !== height) {
        element.width = width;
        element.height = height;
      }
      if (playing) {
        analyser.getByteFrequencyData(frequencies);
        analyser.getByteTimeDomainData(wave);
      } else {
        // Paused: flat, not the last frame frozen.
        frequencies.fill(0);
        wave.fill(128);
      }
      render({ context, track, detail, canvas: element, width, height, ratio, frequencies, wave, usable, color, playing, elapsed });
    };
    draw(performance.now(), 0);
    const stop = playing ? frameLoop(draw, fps) : null; // paused: drawn once
    return () => {
      stop?.();
      themes.disconnect();
    };
  }, [engine, render, style, track, playing, shown, fps]);

  // Remote mode: nothing plays in this tab to show.
  if (remote) return null;
  return <canvas ref={canvas} className={`visualizer ${className}`.trim()} aria-hidden />;
}
