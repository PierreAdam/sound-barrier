// The visualizer's styles: each one a drawing function fed with the analyser's data at
// every frame, and the style chosen (per browser, like the volume).

import { useSyncExternalStore } from "react";

import { lavaLamp } from "./lavaLamp";
import { rainStreet } from "./rainStreet";
import { rainyWindow } from "./rainyWindow";
import { stormLake } from "./stormLake";
import { band, type Frame, type Renderer } from "./visualizerFrame";

export type VisualizerStyle = "bars" | "scope" | "spectrogram" | "ridges" | "led" | "lava" | "storm" | "window" | "street";

export const VISUALIZER_STYLES: { id: VisualizerStyle; label: string; title: string }[] = [
  { id: "bars", label: "Bars", title: "Frequency bars, with falling peaks" },
  { id: "scope", label: "Oscilloscope", title: "The sound wave itself" },
  { id: "spectrogram", label: "Spectrogram", title: "The last seconds as a heat map: low notes at the bottom" },
  { id: "ridges", label: "Ridgelines", title: "Spectrum lines stacked like a mountain range" },
  { id: "led", label: "LED matrix", title: "A grid of lit dots, like an old stereo's display" },
  { id: "lava", label: "Lava lamp", title: "Wax blobs: calm and big on quiet music, small and frantic on loud music" },
  { id: "storm", label: "Storm", title: "A lake at night: a drizzle on quiet music, a storm with lightning on loud music" },
  { id: "window", label: "Rainy window", title: "Rain on a window: more drops land and run down the louder the music" },
  {
    id: "street",
    label: "Rain Street",
    title: "Rain on a window, a crossroads at night behind it: cars, traffic lights, street lamps (heavier on the GPU)",
  },
];

/** Drawn with WebGL (a canvas of their own, no 2D context). */
export function usesWebGL(style: VisualizerStyle): boolean {
  return style === "lava" || style === "storm" || style === "window" || style === "street";
}

export { band, type Frame, type Renderer } from "./visualizerFrame";

type Frame2D = Frame & { context: CanvasRenderingContext2D };

/** A 2D style: drawn only with a 2D context. */
function twoD(draw: (frame: Frame2D) => void): Renderer {
  return (frame) => {
    if (frame.context) draw(frame as Frame2D);
  };
}

/** `color` ("rgb(r, g, b)" or "rgba(...)") with this opacity. */
export function withAlpha(color: string, alpha: number): string {
  const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** A new drawing function for this style (it keeps its own history: peaks, rows...). */
export function createRenderer(style: VisualizerStyle, bars: number): Renderer {
  switch (style) {
    case "scope":
      return drawScope;
    case "spectrogram":
      return spectrogram();
    case "ridges":
      return ridgelines();
    case "led":
      return ledMatrix();
    case "lava":
      return lavaLamp();
    case "storm":
      return stormLake();
    case "window":
      return rainyWindow();
    case "street":
      return rainStreet();
    default:
      return barsWithPeaks(bars);
  }
}

// --- the styles ---------------------------------------------------------------------------

/** Bars, with peaks falling slowly; a faint reflection below when there is room. */
function barsWithPeaks(bars: number): Renderer {
  const peaks = new Float32Array(bars);
  return twoD(({ context, width, height, ratio, frequencies, usable, color, elapsed }) => {
    context.clearRect(0, 0, width, height);
    const tall = height > 220 * ratio;
    const base = tall ? height * 0.78 : height;
    const room = tall ? base - 8 * ratio : height - 3 * ratio;
    const slot = width / bars;
    const barWidth = Math.max(1, slot * 0.7);
    const fall = (elapsed / 1000) * 0.35; // a full height in about 3 seconds
    const gradient = context.createLinearGradient(0, base - room, 0, base);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, withAlpha(color, 0.45));
    for (let i = 0; i < bars; i++) {
      const value = band(frequencies, usable, i, bars) ** 1.4;
      const barHeight = Math.max(ratio, value * room);
      const x = i * slot + (slot - barWidth) / 2;
      context.fillStyle = gradient;
      context.fillRect(x, base - barHeight, barWidth, barHeight);
      if (tall) {
        context.fillStyle = withAlpha(color, 0.12);
        context.fillRect(x, base + 3 * ratio, barWidth, barHeight * 0.3);
      }
      peaks[i] = Math.max((peaks[i] ?? 0) - fall, value);
      const peakY = base - (peaks[i] ?? 0) * room - 3 * ratio;
      context.fillStyle = color;
      context.fillRect(x, peakY, barWidth, Math.max(1, 2 * ratio));
    }
  });
}

/** The sound wave, a glowing line over a faint grid. */
const drawScope: Renderer = twoD(({ context, width, height, ratio, wave, color, playing }) => {
  context.clearRect(0, 0, width, height);
  context.strokeStyle = withAlpha(color, 0.12);
  context.lineWidth = ratio;
  context.beginPath();
  for (let i = 1; i < 12; i++) {
    const x = Math.round((i / 12) * width) + 0.5;
    context.moveTo(x, 0);
    context.lineTo(x, height);
  }
  for (let i = 1; i < 6; i++) {
    const y = Math.round((i / 6) * height) + 0.5;
    context.moveTo(0, y);
    context.lineTo(width, y);
  }
  context.stroke();

  context.strokeStyle = color;
  context.lineWidth = 2 * ratio;
  context.lineJoin = "round";
  context.shadowColor = color;
  context.shadowBlur = 12 * ratio;
  context.beginPath();
  const samples = wave.length;
  for (let i = 0; i < samples; i++) {
    const sample = playing ? ((wave[i] ?? 128) - 128) / 128 : 0;
    const x = (i / (samples - 1)) * width;
    const y = height / 2 + sample * height * 0.45;
    if (i === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.stroke();
  context.shadowBlur = 0;
});

/** A heat map scrolling left: about 10 seconds across, low notes at the bottom. */
function spectrogram(): Renderer {
  let carry = 0; // fractions of a pixel left from the previous frames
  return twoD(({ context, canvas, width, height, ratio, frequencies, usable, color, playing, elapsed }) => {
    if (!playing) return; // paused: the picture stays as it was
    carry += (elapsed / 1000) * (width / 10);
    const step = Math.floor(carry);
    if (step < 1) return;
    carry -= step;
    // Shift what is there (copy: the vacated column is cleared).
    context.globalCompositeOperation = "copy";
    context.drawImage(canvas, -step, 0);
    context.globalCompositeOperation = "source-over";
    const rows = Math.max(32, Math.min(96, Math.round(height / (4 * ratio))));
    const rowHeight = height / rows;
    for (let i = 0; i < rows; i++) {
      // Contrast: the quiet part of loud music stays dark, the loudest whitens. A gentler
      // scale than the bars: one row per bass bin at most, not a solid block.
      const value = Math.max(0, (band(frequencies, usable, i, rows, 1.5) - 0.3) / 0.7);
      if (value < 0.03) continue;
      const y = height - (i + 1) * rowHeight;
      context.fillStyle = withAlpha(color, Math.min(1, value ** 1.6 * 1.3));
      context.fillRect(width - step, y, step, rowHeight + 0.5);
      if (value > 0.8) {
        context.fillStyle = `rgba(255, 255, 255, ${(value - 0.8) * 3})`;
        context.fillRect(width - step, y, step, rowHeight + 0.5);
      }
    }
  });
}

/** Spectrum lines stacked and scrolling back, each hiding the ones behind it. */
function ridgelines(): Renderer {
  const ROWS = 26;
  const POINTS = 60;
  const EVERY = 85; // milliseconds between two rows
  const history: Float32Array[] = [];
  let since = EVERY;
  return twoD(({ context, width, height, ratio, frequencies, usable, color, playing, elapsed }) => {
    since += elapsed;
    if (playing && since >= EVERY) {
      since = 0;
      const raw = Array.from({ length: POINTS }, (_, i) => band(frequencies, usable, i, POINTS));
      // Smoothed with the neighbours: hills rather than spikes.
      history.unshift(Float32Array.from(raw, (v, i) => (raw[i - 1] ?? v) * 0.25 + v * 0.5 + (raw[i + 1] ?? v) * 0.25));
      history.length = Math.min(history.length, ROWS);
    }
    context.clearRect(0, 0, width, height);
    const left = width * 0.12;
    const right = width * 0.88;
    const spacing = (height * 0.62) / ROWS;
    const amplitude = height * 0.3;
    context.lineWidth = 1.5 * ratio;
    context.lineJoin = "round";
    // The newest line in front (at the bottom), the older ones going up into the distance:
    // drawn from the farthest, each one hiding what is behind it.
    for (let r = history.length - 1; r >= 0; r--) {
      const row = history[r];
      if (!row) continue;
      const y = height * 0.95 - r * spacing;
      context.beginPath();
      context.moveTo(left, y);
      for (let i = 0; i < POINTS; i++) {
        const x = left + (i / (POINTS - 1)) * (right - left);
        const middle = 1 - Math.abs(i / (POINTS - 1) - 0.5) * 2; // high in the middle only
        context.lineTo(x, y - (row[i] ?? 0) ** 1.8 * amplitude * middle ** 1.5);
      }
      context.lineTo(right, y);
      // What is behind this line disappears under it (transparent: any background).
      context.globalCompositeOperation = "destination-out";
      context.fill();
      context.globalCompositeOperation = "source-over";
      context.strokeStyle = r === 0 ? color : withAlpha(color, 0.85 - (r / ROWS) * 0.65);
      context.stroke();
    }
  });
}

/** A grid of round dots lit by the bands, colors slowly sweeping the rainbow. */
function ledMatrix(): Renderer {
  let hue = 0;
  return twoD(({ context, width, height, frequencies, usable, color, elapsed }) => {
    context.clearRect(0, 0, width, height);
    hue = (hue + elapsed * 0.012) % 360;
    const cell = Math.max(4, Math.min(width / 32, height / 12));
    const columns = Math.floor(width / cell);
    const rows = Math.floor(height / cell);
    const left = (width - columns * cell) / 2;
    const top = (height - rows * cell) / 2;
    const off = withAlpha(color, 0.08);
    for (let c = 0; c < columns; c++) {
      const lit = Math.round(band(frequencies, usable, c, columns) ** 1.3 * rows);
      for (let r = 0; r < rows; r++) {
        const on = rows - r <= lit;
        context.fillStyle = on ? `hsl(${(hue + c * 6 + (rows - r) * 4) % 360}, 85%, 58%)` : off;
        context.beginPath();
        context.arc(left + c * cell + cell / 2, top + r * cell + cell / 2, cell * 0.36, 0, Math.PI * 2);
        context.fill();
      }
    }
  });
}

// --- the style chosen (per browser) ----------------------------------------------------

const STYLE_KEY = "sb.visualizer.style";
const styleListeners = new Set<() => void>();

function readStyle(): VisualizerStyle {
  try {
    const stored = localStorage.getItem(STYLE_KEY);
    return VISUALIZER_STYLES.find((s) => s.id === stored)?.id ?? "bars";
  } catch {
    return "bars";
  }
}

let currentStyle = readStyle();

export function setVisualizerStyle(style: VisualizerStyle): void {
  currentStyle = style;
  try {
    localStorage.setItem(STYLE_KEY, style);
  } catch {
    // private browsing: for this page only
  }
  styleListeners.forEach((listener) => listener());
}

/** The style chosen in this browser (the full-screen visualizer and the lyrics view). */
export function useVisualizerStyle(): VisualizerStyle {
  return useSyncExternalStore(
    (listener) => {
      styleListeners.add(listener);
      return () => styleListeners.delete(listener);
    },
    () => currentStyle,
  );
}
