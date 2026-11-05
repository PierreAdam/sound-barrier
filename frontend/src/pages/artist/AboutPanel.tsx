import { type ReactNode, useState } from "react";
import { Link } from "react-router-dom";

import type { SimilarArtist } from "../../api/native";

/** The page of a similar artist: in the library, or outside it (by name and mbid). */
export function similarArtistUrl(similar: SimilarArtist): string {
  if (similar.id) return `/artists/${similar.id}`;
  const mbid = similar.mbid ? `?mbid=${encodeURIComponent(similar.mbid)}` : "";
  return `/artists/external/${encodeURIComponent(similar.name)}${mbid}`;
}

/**
 * "About <artist>": Last.fm biography (summary, "Read more"), similar artists and the
 * picture, for artists of the library and outside it alike.
 */
export function AboutPanel({
  name,
  summary,
  biography,
  similar,
  lastfmUrl,
  picture,
  actions,
  footer,
}: {
  name: string;
  summary: string | null;
  biography: string | null;
  similar: SimilarArtist[];
  lastfmUrl: string | null;
  picture: ReactNode;
  actions?: ReactNode; // in the header (e.g. Refresh)
  footer?: ReactNode; // below (e.g. the last fetching error)
}) {
  const [expanded, setExpanded] = useState(false);
  const hasMore = Boolean(biography && biography !== summary);
  const text = expanded && biography ? biography : (summary ?? biography);

  return (
    <section className="panel">
      <div className="panel__header">
        <h2 className="panel__title">About {name}</h2>
        {actions}
      </div>
      <div className="about-body">
        <div className="about-body__text">
          {text ? (
            <div className="biography">
              {text.split(/\n\s*\n/).map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>
          ) : (
            <p className="text-muted">Last.fm has no biography for this artist.</p>
          )}
          {hasMore && (
            <button className="button button--ghost biography__more" type="button" onClick={() => setExpanded((v) => !v)}>
              {expanded ? "Show less" : "Read more"}
            </button>
          )}
          {similar.length > 0 && (
            <div className="similar">
              <h3 className="similar__title">Similar artists</h3>
              <ul className="similar__list">
                {similar.map((artist) => (
                  <li key={artist.name}>
                    {artist.id ? (
                      <Link className="chip chip--link" to={similarArtistUrl(artist)} title="In your library">
                        {artist.name}
                      </Link>
                    ) : (
                      <Link className="chip chip--external" to={similarArtistUrl(artist)} title="Not in your library: see their profile">
                        {artist.name}
                        <span className="chip__mark" aria-hidden>
                          ↗
                        </span>
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="credit">
            Biography and similar artists from <LastFmLink url={lastfmUrl} /> (user-contributed text,{" "}
            <a className="link" href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">
              CC BY-SA
            </a>
            ).
          </p>
        </div>
        {picture}
      </div>
      {footer}
    </section>
  );
}

export function LastFmLink({ url }: { url: string | null }) {
  if (!url) return <>Last.fm</>;
  return (
    <a className="link" href={url} target="_blank" rel="noreferrer">
      Last.fm
    </a>
  );
}
