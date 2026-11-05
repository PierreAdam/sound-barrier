import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";

import { api, type Discography, type ExternalArtist, type TrackAlbum } from "../api/native";
import { useSession } from "../auth/AuthContext";
import { ExternalIcon, PauseIcon, PlayIcon } from "../components/Icons";
import { formatCount, formatTime } from "../format";
import { AboutPanel, LastFmLink } from "./artist/AboutPanel";
import {
  CategoryFilter,
  DiscographySections,
  musicbrainzUrl,
  type ReleaseSource,
} from "./artist/MissingAlbums";
import { type PreviewState, usePreviews } from "./artist/usePreviews";
import { settingsUrl } from "./settings/tabs";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The Albums panel showing only the albums a song is on. */
interface SongFilter {
  title: string;
  albums: ReadonlySet<string>; // release group ids
}

/**
 * An artist outside the library, followed from "Similar artists": Last.fm profile, top
 * songs with their albums and 30-second previews, and the discography (MusicBrainz) with
 * the ways to find its albums. Each part shows as soon as it is loaded.
 */
export function ExternalArtistPage() {
  const { name = "" } = useParams();
  const [params] = useSearchParams();
  const mbid = params.get("mbid");
  const { user } = useSession();
  const [artist, setArtist] = useState<ExternalArtist | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setArtist(null);
    setError(null);
    api
      .getExternalArtist(name, mbid)
      .then((loaded) => {
        if (!cancelled) setArtist(loaded);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [name, mbid]);

  if (error) return <p className="text-error">{error}</p>;
  if (!artist) return <p className="text-muted">Loading {name}…</p>;
  if (artist.libraryArtistId) return <Navigate to={`/artists/${artist.libraryArtistId}`} replace />;
  if (!artist.lastfmConfigured || !artist.id) {
    return (
      <div className="page">
        <h1 className="artist-header__name">{name}</h1>
        <p className="text-muted">
          {name} is not in your library.{" "}
          {user.adminRole ? (
            <>
              Add a Last.fm API key in <Link className="link" to={settingsUrl("external")}>Settings → External services</Link> to see
              their profile.
            </>
          ) : (
            "Their profile needs a Last.fm API key (an admin can add it)."
          )}
        </p>
      </div>
    );
  }
  return <Profile key={artist.id} artist={artist} id={artist.id} admin={user.adminRole} />;
}

function Profile({ artist, id, admin }: { artist: ExternalArtist; id: string; admin: boolean }) {
  const [discography, setDiscography] = useState<Discography | null>(null);
  const [discographyError, setDiscographyError] = useState<string | null>(null);
  const [trackAlbums, setTrackAlbums] = useState<Map<string, TrackAlbum[]> | null>(null);
  const previews = usePreviews(id);
  const [songFilter, setSongFilter] = useState<SongFilter | null>(null);
  const albumsPanel = useRef<HTMLElement>(null);

  function showAlbumsOf(title: string, albums: TrackAlbum[]) {
    setSongFilter({ title, albums: new Set(albums.map((album) => album.mbid)) });
    albumsPanel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // MusicBrainz, after the profile: the discography, then the albums of the top songs
  // (one search per song: the slowest part).
  useEffect(() => {
    let cancelled = false;
    api
      .getExternalDiscography(id)
      .then(async (loaded) => {
        if (cancelled) return;
        setDiscography(loaded);
        if (!loaded.enabled) return setTrackAlbums(new Map());
        const albums = await api.getExternalTrackAlbums(id);
        if (!cancelled) setTrackAlbums(new Map(albums.map((track) => [track.title, track.albums])));
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setDiscographyError(errorText(e));
        setTrackAlbums(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const picture = artist.picture && (
    <figure className="artist-picture">
      <img className="cover artist-picture__image" src={artist.picture.url} alt={artist.name} />
      <figcaption className="credit">
        Picture:{" "}
        {artist.picture.pageUrl ? (
          <a className="link" href={artist.picture.pageUrl} target="_blank" rel="noreferrer">
            {artist.picture.source}
          </a>
        ) : (
          artist.picture.source
        )}
      </figcaption>
    </figure>
  );

  return (
    <div className="page">
      <header className="artist-header">
        {artist.picture ? (
          <img
            className="cover artist-header__image artist-header__image--picture"
            src={artist.picture.url}
            alt={artist.name}
          />
        ) : (
          <div className="cover artist-header__image cover--placeholder" aria-hidden />
        )}
        <div>
          <h1 className="artist-header__name">{artist.name}</h1>
          <div className="external-artist__meta">
            <span className="badge badge--muted">Not in your library</span>
            {artist.listeners !== null && (
              <span className="text-muted">{formatCount(artist.listeners)} listeners on Last.fm</span>
            )}
          </div>
          {artist.tags.length > 0 && (
            <ul className="external-artist__tags">
              {artist.tags.map((tag) => (
                <li key={tag} className="chip">
                  {tag}
                </li>
              ))}
            </ul>
          )}
        </div>
      </header>

      <nav className="action-bar" aria-label="Artist links">
        {artist.lastfmUrl && (
          <a className="action-bar__item" href={artist.lastfmUrl} target="_blank" rel="noreferrer">
            <ExternalIcon />
            Last.fm
          </a>
        )}
        {discography?.artistMbid && (
          <a className="action-bar__item" href={musicbrainzUrl("artist", discography.artistMbid)} target="_blank" rel="noreferrer">
            <ExternalIcon />
            MusicBrainz
          </a>
        )}
      </nav>

      <AboutPanel
        name={artist.name}
        summary={artist.summary}
        biography={artist.biography}
        similar={artist.similar}
        lastfmUrl={artist.lastfmUrl}
        picture={picture}
        footer={admin && artist.error && <p className="text-error">Last fetch: {artist.error}</p>}
      />

      <section className="panel">
        <h2 className="panel__title">Top songs</h2>
        {artist.topTracks.length ? (
          <TopTracks
            tracks={artist.topTracks}
            albums={trackAlbums}
            previews={previews}
            onShowAlbums={showAlbumsOf}
          />
        ) : (
          <p className="text-muted">Last.fm knows no song of {artist.name}.</p>
        )}
        {previews.error && <p className="text-error">{previews.error}</p>}
        <p className="credit">
          Popularity (listeners) from <LastFmLink url={artist.lastfmUrl} />
          {discography?.enabled && " · albums from MusicBrainz"} · 30-second previews from Deezer.
        </p>
      </section>

      <section className="panel external-artist__albums" ref={albumsPanel}>
        <h2 className="panel__title">Albums</h2>
        <ExternalDiscography
          id={id}
          discography={discography}
          error={discographyError}
          admin={admin}
          filter={songFilter}
          onClearFilter={() => setSongFilter(null)}
        />
      </section>
    </div>
  );
}

function TopTracks({
  tracks,
  albums,
  previews,
  onShowAlbums,
}: {
  tracks: ExternalArtist["topTracks"];
  albums: Map<string, TrackAlbum[]> | null; // null: still loading
  previews: ReturnType<typeof usePreviews>;
  onShowAlbums(title: string, albums: TrackAlbum[]): void;
}) {
  const most = Math.max(...tracks.map((t) => t.listeners), 1);
  return (
    <table className="tracks top-tracks">
      <tbody>
        {tracks.map((track, index) => {
          const current = previews.state?.title === track.title ? previews.state : null;
          return (
            <tr key={track.title} className={`tracks__row${current ? " tracks__row--current" : ""}`}>
              <td className="top-tracks__preview">
                <Preview
                  title={track.title}
                  state={current}
                  unavailable={previews.unavailable.has(track.title)}
                  onToggle={() => void previews.toggle(track.title)}
                  onSeek={previews.seek}
                />
              </td>
              <td className="tracks__number">{index + 1}</td>
              <td className="top-tracks__title">
                {track.title}
                <span className="top-tracks__album-below">
                  <TrackAlbums albums={albums?.get(track.title)} loading={!albums} onShow={(found) => onShowAlbums(track.title, found)} />
                </span>
              </td>
              <td className="top-tracks__album">
                <TrackAlbums albums={albums?.get(track.title)} loading={!albums} onShow={(found) => onShowAlbums(track.title, found)} />
              </td>
              <td className="top-tracks__popularity" title={`${track.listeners.toLocaleString()} listeners`}>
                <span className="popularity">
                  <span className="popularity__bar" aria-hidden>
                    <span className="popularity__fill" style={{ width: `${(track.listeners / most) * 100}%` }} />
                  </span>
                  <span className="popularity__count">{formatCount(track.listeners)}</span>
                </span>
              </td>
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

/** The original album and "+N" others: a click shows them all in Albums. */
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
      title={`Show in Albums:\n${albums.map(label).join("\n")}`}
      onClick={() => onShow(albums)}
    >
      {label(first)}
      {others.length > 0 && <span className="top-tracks__more">+{others.length}</span>}
    </button>
  );
}

function ExternalDiscography({
  id,
  discography,
  error,
  admin,
  filter,
  onClearFilter,
}: {
  id: string;
  discography: Discography | null;
  error: string | null;
  admin: boolean;
  filter: SongFilter | null;
  onClearFilter(): void;
}) {
  const source = useMemo<ReleaseSource>(
    () => ({
      coverUrl: (mbid) => api.externalCoverUrl(id, mbid),
      links: (mbid) => api.getExternalReleaseGroupLinks(id, mbid),
    }),
    [id],
  );
  if (error) return <p className="text-error">MusicBrainz: {error}</p>;
  if (!discography) return <p className="text-muted">Looking up the discography on MusicBrainz…</p>;
  if (!discography.enabled) {
    return (
      <p className="text-muted">
        MusicBrainz lookups are turned off
        {admin && (
          <>
            {" "}
            (<Link className="link" to={settingsUrl("external")}>Settings → External services</Link>)
          </>
        )}
        .
      </p>
    );
  }
  if (!discography.artistMbid) {
    return <p className="text-muted">{discography.error ?? "MusicBrainz has no single artist with this name."}</p>;
  }
  return (
    <section className="discography">
      {filter ? (
        <div className="discography__song-filter">
          <span>
            Albums with <strong>“{filter.title}”</strong> <span className="text-muted">({filter.albums.size})</span>
          </span>
          <button className="button button--ghost" type="button" onClick={onClearFilter}>
            Clear filter
          </button>
        </div>
      ) : (
        <CategoryFilter
          categories={discography.categories.map((c) => ({
            key: c.key,
            label: c.label,
            count: String(c.total),
            title: `${c.total} on MusicBrainz`,
          }))}
        />
      )}
      <DiscographySections source={source} discography={discography} admin={admin} external only={filter?.albums} />
      <p className="credit">
        Discography from{" "}
        <a className="link" href={musicbrainzUrl("artist", discography.artistMbid)} target="_blank" rel="noreferrer">
          MusicBrainz
        </a>
        {discography.mbidSource === "search" && " (artist found by name)"}.
      </p>
      {admin && discography.error && <p className="text-error">Last fetch: {discography.error}</p>}
    </section>
  );
}
