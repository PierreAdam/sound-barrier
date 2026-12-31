import type { ExternalSettings } from "../../api/native";

/** Settings → External services: the features, and the providers each can use. */

/** Providers that need an account (see ProviderAccounts). */
export type AccountId = "listenbrainz" | "lastfm" | "fanarttv";

export const OFF = "none";

export const PROVIDER_NAMES: Record<string, string> = {
  [OFF]: "Off",
  wikipedia: "Wikipedia",
  listenbrainz: "ListenBrainz",
  lastfm: "Last.fm (Pro only)",
  deezer: "Deezer",
  fanarttv: "fanart.tv",
  coverartarchive: "Cover Art Archive",
  musicbrainz: "MusicBrainz",
  lrclib: "LRCLIB",
  audible: "Audible",
  openlibrary: "Open Library",
  itunes: "iTunes",
  dashcast: "DashCast",
};

type SourceKey = "biographySource" | "pictureSource" | "similarSource" | "topSongsSource" | "albumNotesSource";
type SwitchKey = "musicbrainz" | "lrclib" | "itunes" | "dashcast";

export interface Feature {
  label: string;
  help?: string;
  setting: SourceKey | SwitchKey; // a switch has one provider: on or off
  providers: string[];
}

export const MUSIC_FEATURES: Feature[] = [
  { label: "Artist biography", setting: "biographySource", providers: ["wikipedia", "lastfm"] },
  { label: "Artist picture", setting: "pictureSource", providers: ["deezer", "fanarttv"] },
  { label: "Similar artists", setting: "similarSource", providers: ["listenbrainz", "lastfm"] },
  { label: "Top songs", setting: "topSongsSource", providers: ["listenbrainz", "lastfm"] },
  { label: "Album notes", help: "Shown by the Subsonic apps.", setting: "albumNotesSource", providers: ["lastfm"] },
  {
    label: "Missing albums and new releases",
    help: "Off, MusicBrainz is still used to identify artists for Wikipedia and ListenBrainz.",
    setting: "musicbrainz",
    providers: ["musicbrainz"],
  },
  {
    label: "Lyrics",
    help: "Synced lyrics, looked up when the files have none.",
    setting: "lrclib",
    providers: ["lrclib"],
  },
];

export const SPOKEN_FEATURES: Feature[] = [
  {
    label: "Podcast details",
    help: "Show name, author and artwork, in the import review.",
    setting: "itunes",
    providers: ["itunes"],
  },
  {
    label: "Now playing on a TV",
    help:
      "Casts the server player with its screen. DashCast is a third party's receiver, given the screen's address " +
      "with the stream's key. Off: sound only, or “Cast from this computer”, on the local network.",
    setting: "dashcast",
    providers: ["dashcast"],
  },
];

export const COVER_SOURCES = ["deezer", "coverartarchive", "fanarttv"];

export const BOOK_SOURCES = [
  { id: "audible", setting: "audible" },
  { id: "openlibrary", setting: "openLibrary" },
  { id: "musicbrainz", setting: "musicbrainzBooks" },
] as const;

/** The chosen provider's id, or OFF. */
export function chosen(feature: Feature, settings: ExternalSettings): string {
  const value = settings[feature.setting];
  if (typeof value === "string") return value;
  return value ? (feature.providers[0] ?? OFF) : OFF;
}

/** The setting's value for a provider's id (or OFF). */
export function valueFor(feature: Feature, provider: string, settings: ExternalSettings): string | boolean {
  return typeof settings[feature.setting] === "string" ? provider : provider !== OFF;
}

export function hasAccount(id: string, settings: ExternalSettings): boolean {
  if (id === "listenbrainz") return settings.listenbrainzTokenSet;
  if (id === "lastfm") return settings.lastfmKeySet;
  if (id === "fanarttv") return settings.fanartKeySet;
  return true; // needs none
}

/** The features that use a provider, by name. */
export function usedFor(id: string, settings: ExternalSettings): string[] {
  const names = [...MUSIC_FEATURES, ...SPOKEN_FEATURES]
    .filter((feature) => chosen(feature, settings) === id)
    .map((feature) => feature.label);
  return settings.coverSources.includes(id) ? [...names, "Album covers"] : names;
}
