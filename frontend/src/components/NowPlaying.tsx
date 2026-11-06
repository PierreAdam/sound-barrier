import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { formatTime } from "../format";
import type { Track } from "../player/engine";
import { usePlayer } from "../player/PlayerContext";
import { albumUrl, artistUrl } from "../player/tracks";
import { CoverArt } from "./CoverArt";
import { FullScreenIcon, RemoveIcon, VisualizerIcon } from "./Icons";
import { loadLyrics, Lyrics } from "./Lyrics";
import { Visualizer } from "./Visualizer";
import { setVisualizerStyle, useVisualizerStyle, VISUALIZER_STYLES } from "./visualizerStyles";

/** What covers the page: the lyrics (with the cover), or the visualizer alone. */
export type NowPlayingView = "lyrics" | "visualizer";

interface NowPlayingValue {
  view: NowPlayingView | null; // null: closed
  /** The lyrics: opened, or closed when they show. */
  toggle(): void;
  /** The full-screen visualizer: opened, or closed when it shows. */
  toggleVisualizer(): void;
  close(): void;
}

const NowPlayingContext = createContext<NowPlayingValue | null>(null);

export function NowPlayingProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<NowPlayingView | null>(null);
  const toggle = useCallback(() => setView((current) => (current === "lyrics" ? null : "lyrics")), []);
  const toggleVisualizer = useCallback(
    () => setView((current) => (current === "visualizer" ? null : "visualizer")),
    [],
  );
  const close = useCallback(() => setView(null), []);
  return (
    <NowPlayingContext.Provider value={{ view, toggle, toggleVisualizer, close }}>{children}</NowPlayingContext.Provider>
  );
}

export function useNowPlaying(): NowPlayingValue {
  const value = useContext(NowPlayingContext);
  if (!value) throw new Error("useNowPlaying must be used inside <NowPlayingProvider>");
  return value;
}

/**
 * The lyrics alone, over the whole screen (any layout). The browser's own full screen too
 * where a page may ask for it (desktops, Android; not iPhone: there, the page only).
 */
function useFullScreen(open: boolean) {
  const [full, setFull] = useState(false);

  const exit = useCallback(() => {
    setFull(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, []);

  const toggle = useCallback(() => {
    if (full) {
      exit();
      return;
    }
    setFull(true);
    const root = document.documentElement;
    if (root.requestFullscreen && !document.fullscreenElement) {
      void root.requestFullscreen({ navigationUI: "hide" }).catch(() => undefined);
    }
  }, [full, exit]);

  // The browser's full screen left (back gesture, Escape): this one too.
  useEffect(() => {
    const onChange = () => !document.fullscreenElement && setFull(false);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!open) exit();
  }, [open, exit]);

  return { full, toggle, exit };
}

/**
 * Big cover, optional visualizer and lyrics (synced ones follow the song) of the current
 * track; or the visualizer alone, over the page (view "visualizer").
 */
export function NowPlaying() {
  const { view, close } = useNowPlaying();
  const open = view !== null;
  const fullScreen = useFullScreen(open);
  const { state, remote } = usePlayer();
  const location = useLocation();
  const sideVisualizer = useSideVisualizer();
  const visualizerStyle = useVisualizerStyle();
  const current = state.current;
  const artistLink = current ? artistUrl(current) : undefined;
  const albumLink = current ? albumUrl(current) : undefined;

  useEffect(() => {
    if (!open) return;
    // Escape leaves the full screen first, then Now playing.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (fullScreen.full) fullScreen.exit();
      else close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close, fullScreen.full, fullScreen.exit]);
  useEffect(close, [location.pathname, close]);

  if (!open) return null;
  const visualizer = view === "visualizer";
  const fullScreenLabel = fullScreen.full ? "Exit full screen" : visualizer ? "Visualizer in full screen" : "Lyrics in full screen";
  return (
    <section
      className={`now-playing${fullScreen.full ? " now-playing--full" : ""}${visualizer ? " now-playing--visualizer" : ""}`}
      aria-label={visualizer ? "Visualizer" : "Now playing"}
    >
      {current && (
        <button
          className={`icon-button now-playing__full-screen${fullScreen.full ? " icon-button--active" : ""}`}
          type="button"
          aria-label={fullScreenLabel}
          aria-pressed={fullScreen.full}
          title={fullScreenLabel}
          onClick={fullScreen.toggle}
        >
          <FullScreenIcon exit={fullScreen.full} />
        </button>
      )}
      {/* An icon like its neighbour's (a "×" character sat at its font's height, not theirs). */}
      <button className="icon-button now-playing__close" type="button" aria-label="Close" title="Close" onClick={close}>
        <RemoveIcon />
      </button>
      {current && visualizer ? (
        <VisualizerView track={current} artistLink={artistLink} albumLink={albumLink} />
      ) : current ? (
        <div className="now-playing__body">
          <div className="now-playing__side">
            <CoverArt id={current.coverArt} size={420} className="now-playing__cover" alt="" />
            <div className="now-playing__heading">
              <div className="now-playing__meta">
                <h2 className="now-playing__title">{current.title}</h2>
                <p className="now-playing__artist">
                  {artistLink ? <Link to={artistLink}>{current.artist}</Link> : current.artist}
                  {current.album && current.album !== current.title && (
                    <>
                      {" · "}
                      {albumLink ? <Link to={albumLink}>{current.album}</Link> : current.album}
                    </>
                  )}
                </p>
              </div>
              {/* Remote mode: nothing plays here to show. */}
              {!remote && (
                <button
                  className={`icon-button now-playing__visualizer-toggle${sideVisualizer.on ? " icon-button--active" : ""}`}
                  type="button"
                  aria-pressed={sideVisualizer.on}
                  title={sideVisualizer.on ? "Visualizer: on" : "Visualizer: off"}
                  aria-label="Visualizer under the cover"
                  onClick={sideVisualizer.toggle}
                >
                  <VisualizerIcon />
                </button>
              )}
            </div>
            {sideVisualizer.on && !remote && (
              <Visualizer key={visualizerStyle} className="now-playing__visualizer" style={visualizerStyle} bars={40} />
            )}
          </div>
          {current.longForm ? <Spoken track={current} /> : <Lyrics songId={current.id} />}
        </div>
      ) : (
        <p className="text-muted now-playing__empty">Nothing playing.</p>
      )}
    </section>
  );
}

/**
 * Podcasts and audiobooks: their text (a transcript, Settings → Transcripts) and the chapters
 * inside the file, with a switch when there are both. Chapters first when there is no text.
 */
function Spoken({ track }: { track: Track }) {
  const [hasText, setHasText] = useState<boolean | null>(null);
  const [view, setView] = useState<"text" | "chapters">("text");
  const hasChapters = Boolean(track.chapters?.length);

  useEffect(() => {
    let current = true;
    setHasText(null);
    setView("text");
    loadLyrics(track.id)
      .then((found) => current && setHasText(found.found && found.lines.length > 0))
      .catch(() => current && setHasText(false));
    return () => {
      current = false;
    };
  }, [track.id]);

  if (!hasChapters) return <Lyrics songId={track.id} emptyText="No text for this file yet." />;
  if (hasText === null) return <div />;
  if (!hasText) return <Chapters />;
  return (
    <div className="now-playing__spoken">
      <div className="now-playing__views" role="tablist" aria-label="Show">
        {(["text", "chapters"] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={view === id}
            className={`now-playing__view${view === id ? " now-playing__view--active" : ""}`}
            onClick={() => setView(id)}
          >
            {id === "text" ? "Text" : "Chapters"}
          </button>
        ))}
      </div>
      {view === "text" ? <Lyrics songId={track.id} /> : <Chapters />}
    </div>
  );
}

/** The chapters inside the current file (audiobooks): the one playing is highlighted, a click goes there. */
function Chapters() {
  const { state, engine } = usePlayer();
  const chapters = state.current?.chapters;
  const list = useRef<HTMLOListElement>(null);

  // The current chapter stays in view.
  useEffect(() => {
    list.current?.querySelector(".now-playing__chapter--current")?.scrollIntoView({ block: "nearest" });
  }, [state.chapter]);

  if (!chapters) return <div />;
  return (
    <ol className="now-playing__chapters" ref={list} aria-label="Chapters">
      {chapters.map((chapter, i) => (
        <li key={chapter.start}>
          <button
            className={`now-playing__chapter${i === state.chapter ? " now-playing__chapter--current" : ""}`}
            type="button"
            aria-current={i === state.chapter || undefined}
            onClick={() => {
              engine.seek(chapter.start);
              if (!state.playing) engine.togglePlay();
            }}
          >
            <span className="now-playing__chapter-title">{chapter.title}</span>
            <span className="text-muted">{formatTime(chapter.start)}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

// --- the visualizer ----------------------------------------------------------------------

/** The visualizer under the cover (lyrics view): off unless asked, per browser. */
const SIDE_VISUALIZER_KEY = "sb.now-playing.visualizer";

function storedSideVisualizer(): boolean {
  try {
    return localStorage.getItem(SIDE_VISUALIZER_KEY) === "1";
  } catch {
    return false;
  }
}

/** Whether the visualizer shows under the cover, and the switch. */
function useSideVisualizer(): { on: boolean; toggle(): void } {
  const [on, setOn] = useState(storedSideVisualizer);
  const toggle = useCallback(() => {
    setOn((current) => {
      try {
        localStorage.setItem(SIDE_VISUALIZER_KEY, current ? "0" : "1");
      } catch {
        // private browsing: only for this page
      }
      return !current;
    });
  }, []);
  return { on, toggle };
}

/** The visualizer over the whole view, its styles to choose from, the song in a corner. */
function VisualizerView({
  track,
  artistLink,
  albumLink,
}: {
  track: Track;
  artistLink: string | undefined;
  albumLink: string | undefined;
}) {
  const style = useVisualizerStyle();
  const { remote } = usePlayer();
  return (
    <div className="visualizer-view">
      <div className="visualizer-view__styles" role="radiogroup" aria-label="Visualizer style">
        {VISUALIZER_STYLES.map((option) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={style === option.id}
            className={`visualizer-view__style${style === option.id ? " visualizer-view__style--active" : ""}`}
            title={option.title}
            onClick={() => setVisualizerStyle(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {remote ? (
        <p className="text-muted visualizer-view__remote">The music plays on another device: nothing to show here.</p>
      ) : (
        <Visualizer key={style} className="visualizer-view__canvas" style={style} bars={64} />
      )}
      <div className="visualizer-view__song">
        <CoverArt id={track.coverArt} size={120} className="visualizer-view__cover" alt="" />
        <div className="visualizer-view__meta">
          <p className="visualizer-view__title">{track.title}</p>
          <p className="visualizer-view__artist">
            {artistLink ? <Link to={artistLink}>{track.artist}</Link> : track.artist}
            {track.album && track.album !== track.title && (
              <>
                {" · "}
                {albumLink ? <Link to={albumLink}>{track.album}</Link> : track.album}
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
