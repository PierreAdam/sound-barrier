import { Link } from "react-router-dom";

import type { TopTrack, TrackAlbum } from "../../api/native";
import { AddIcon, PauseIcon, PlayIcon } from "../../components/Icons";
import { formatCount, formatTime } from "../../format";
import { songToTrack, usePlayer } from "../../player/PlayerContext";
import type { PreviewState, usePreviews } from "./usePreviews";

/**
 * An artist's top songs, with their popularity (listeners on `source`: ListenBrainz or
 * Last.fm). Songs of the library play in the main player (the queue: the owned songs of the list); the others have a 30-second
 * preview and the albums they are on (a click shows these albums: `onShowAlbums`).
 * `markMissing`: say which songs the library does not have (when it has some).
 */
export function TopSongs({
  rows,
  source,
  albums,
  previews,
  onShowAlbums,
  markMissing = false,
}: {
  rows: TopTrack[];
  source: string;
  albums: Map<string, TrackAlbum[]> | null; // of the songs not owned; null: still loading
  previews: ReturnType<typeof usePreviews>;
  onShowAlbums(title: string, albums: TrackAlbum[]): void;
  markMissing?: boolean;
}) {
  const { engine, state } = usePlayer();
  const owned = rows.flatMap((row) => (row.song ? [row.song] : []));
  const tracks = owned.map(songToTrack);
  const most = Math.max(...rows.map((row) => row.listeners), 1);

  return (
    <table className="tracks top-tracks">
      <tbody>
        {rows.map((row, index) => {
          const song = row.song;
          const queueIndex = song ? owned.indexOf(song) : -1;
          const preview = previews.state?.title === row.title ? previews.state : null;
          const current = song ? state.current?.id === song.id : preview !== null;
          const album = song ? (
            song.albumId ? (
              <Link className="link" to={`/albums/${song.albumId}`}>
                {song.album}
              </Link>
            ) : (
              song.album
            )
          ) : (
            <TrackAlbums
              albums={albums?.get(row.title)}
              loading={!albums}
              onShow={(found) => onShowAlbums(row.title, found)}
            />
          );
          return (
            <tr
              key={`${row.title}-${index}`}
              className={`tracks__row${current ? " tracks__row--current" : ""}${!song && markMissing ? " top-tracks__row--discover" : ""}`}
              title={!song && markMissing ? "Not in your library" : undefined}
              onDoubleClick={song ? () => engine.playQueue(tracks, queueIndex) : undefined}
            >
              <td className="top-tracks__preview">
                {song ? (
                  <>
                    <button
                      className="icon-button tracks__action"
                      type="button"
                      title="Play (this list from here)"
                      aria-label={`Play ${song.title}`}
                      onClick={() => engine.playQueue(tracks, queueIndex)}
                    >
                      <PlayIcon />
                    </button>
                    <button
                      className="icon-button tracks__action"
                      type="button"
                      title="Add to queue"
                      aria-label={`Add ${song.title} to queue`}
                      onClick={() => engine.add([songToTrack(song)])}
                    >
                      <AddIcon />
                    </button>
                  </>
                ) : (
                  <Preview
                    title={row.title}
                    state={preview}
                    unavailable={previews.unavailable.has(row.title)}
                    onToggle={() => void previews.toggle(row.title)}
                    onSeek={previews.seek}
                  />
                )}
              </td>
              <td className="tracks__number">{index + 1}</td>
              <td className="top-tracks__title">
                {song?.title ?? row.title}
                {!song && markMissing && <span className="top-tracks__missing"> (not in your library)</span>}
                <span className="top-tracks__album-below">{album}</span>
              </td>
              <td className="top-tracks__album">{album}</td>
              <td className="top-tracks__popularity" title={`${row.listeners.toLocaleString()} listeners on ${source}`}>
                <span className="popularity">
                  <span className="popularity__bar" aria-hidden>
                    <span className="popularity__fill" style={{ width: `${(row.listeners / most) * 100}%` }} />
                  </span>
                  <span className="popularity__count">{formatCount(row.listeners)}</span>
                </span>
              </td>
              <td className="tracks__duration">{song ? formatTime(song.duration ?? 0) : ""}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Play / pause with the preview's progress (click on the bar to move in it). */
function Preview({
  title,
  state,
  unavailable,
  onToggle,
  onSeek,
}: {
  title: string;
  state: PreviewState | null;
  unavailable: boolean;
  onToggle(): void;
  onSeek(fraction: number): void;
}) {
  if (unavailable) {
    return (
      <span className="preview preview--none" title="No preview on Deezer">
        —
      </span>
    );
  }
  const playing = state?.status === "playing";
  const progress = state && state.duration ? state.position / state.duration : 0;
  return (
    <span className="preview">
      <button
        className="icon-button preview__button"
        type="button"
        aria-label={`${playing ? "Pause" : "Play"} the preview of ${title}`}
        title={playing ? "Pause" : "Play a 30-second preview"}
        disabled={state?.status === "loading"}
        onClick={onToggle}
      >
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      {state && (
        <>
          <span
            className="preview__bar"
            role="slider"
            aria-label="Preview position"
            aria-valuemin={0}
            aria-valuemax={Math.round(state.duration)}
            aria-valuenow={Math.round(state.position)}
            tabIndex={-1}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              onSeek((event.clientX - box.left) / box.width);
            }}
          >
            <span className="preview__fill" style={{ width: `${progress * 100}%` }} />
          </span>
          <span className="preview__time">{state.status === "loading" ? "…" : formatTime(state.position)}</span>
        </>
      )}
    </span>
  );
}

/** The original album and "+N" others: a click shows them all in the albums. */
function TrackAlbums({
  albums,
  loading,
  onShow,
}: {
  albums: TrackAlbum[] | undefined;
  loading: boolean;
  onShow(albums: TrackAlbum[]): void;
}) {
  if (loading) return <span className="text-muted">Loading…</span>;
  const first = albums?.[0];
  if (!albums || !first) return <span className="text-muted">—</span>;
  const others = albums.slice(1);
  const label = (album: TrackAlbum) =>
    `${album.title}${album.firstReleaseDate ? ` (${album.firstReleaseDate.slice(0, 4)})` : ""}`;
  return (
    <button
      className="link-button top-tracks__albums"
      type="button"
      title={`Show these albums:\n${albums.map(label).join("\n")}`}
      onClick={() => onShow(albums)}
    >
      {label(first)}
      {others.length > 0 && <span className="top-tracks__more">+{others.length}</span>}
    </button>
  );
}
