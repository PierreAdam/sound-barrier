import { type ReactNode, useState } from "react";
import { Link } from "react-router-dom";

import type { Biography, Credit, SimilarArtist } from "../../api/native";

/** The page of a similar artist: in the library, or outside it (by name and mbid). */
export function similarArtistUrl(similar: SimilarArtist): string {
  if (similar.id) return `/artists/${similar.id}`;
  const mbid = similar.mbid ? `?mbid=${encodeURIComponent(similar.mbid)}` : "";
  return `/artists/external/${encodeURIComponent(similar.name)}${mbid}`;
}

/**
 * "About <artist>": biography (Wikipedia or Last.fm: summary, "Read more"), similar artists
 * and the picture, for artists of the library and outside it alike.
 */
export function AboutPanel({
  name,
  about,
  similar,
  similarCredit,
  picture,
  actions,
  hint,
  footer,
}: {
  name: string;
  about: Biography;
  similar: SimilarArtist[];
  similarCredit: Credit | null;
  picture: ReactNode;
  actions?: ReactNode; // in the header (e.g. Refresh)
  hint?: ReactNode; // when there is no biography: what to do about it
  footer?: ReactNode; // below (e.g. the last fetching error)
}) {
  const [expanded, setExpanded] = useState(false);
  const { summary, biography, biographySource, biographyUrl } = about;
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
            <p className="text-muted">No biography found for this artist.{hint && <> {hint}</>}</p>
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
          {text && (
            <p className="credit">
              Biography from {biographySource === "wikipedia" ? <WikipediaLink url={biographyUrl} /> : <CreditLink credit={{ source: "lastfm", url: biographyUrl }} />}{" "}
              (user-contributed text,{" "}
              <a className="link" href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">
                CC BY-SA
              </a>
              ).
            </p>
          )}
          {similar.length > 0 && similarCredit && (
            <p className="credit">
              Similar artists from <CreditLink credit={similarCredit} />.
            </p>
          )}
        </div>
        {picture}
      </div>
      {footer}
    </section>
  );
}

function WikipediaLink({ url }: { url: string | null }) {
  if (!url) return <>Wikipedia</>;
  return (
    <a className="link" href={url} target="_blank" rel="noreferrer">
      Wikipedia
    </a>
  );
}

export const creditName = (credit: Credit | null) => (credit?.source === "listenbrainz" ? "ListenBrainz" : "Last.fm");

export function CreditLink({ credit }: { credit: Credit }) {
  if (!credit.url) return <>{creditName(credit)}</>;
  return (
    <a className="link" href={credit.url} target="_blank" rel="noreferrer">
      {creditName(credit)}
    </a>
  );
}
