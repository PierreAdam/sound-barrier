import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";

import { api, type Discography, type ExternalArtist, type TrackAlbum } from "../api/native";
import { useSession } from "../auth/AuthContext";
import { ExternalIcon } from "../components/Icons";
import { formatCount } from "../format";
import { AboutPanel, LastFmLink } from "./artist/AboutPanel";
import {
  CategoryFilter,
  DiscographySections,
  musicbrainzUrl,
  type ReleaseSource,
  type SongFilter,
  SongFilterBar,
} from "./artist/MissingAlbums";
import { TopSongs } from "./artist/TopSongs";
import { usePreviews } from "./artist/usePreviews";
import { settingsUrl } from "./settings/tabs";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));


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
  const previews = usePreviews(
    id,
    useCallback((title: string) => api.getPreview(id, title), [id]),
  );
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
          <TopSongs
            rows={artist.topTracks.map((track) => ({ ...track, song: null }))}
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
        <SongFilterBar filter={filter} onClear={onClearFilter} />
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
