# Sound-Barrier roadmap

Decisions taken on what is left to do (first written 2026-09-28, checked against the code
2026-11-05). The design of what exists is in [ARCHITECTURE.md](ARCHITECTURE.md); this file
tracks what is planned, in order. Released: 1.0.0 (2026-09-30), 2.0.0 (2026-10-06),
2.1.0 (2026-12-31).

## Still to do

- **Server player follow-ups** (6.11): scrobbles and audiobook bookmarks of what it
  plays, its stream key kept across server restarts (today a new random key at each
  start), several server players per user (tied to the Players).
- Then the "Maybe later" list below, when wanted.

## Done and to do

### 1. Subsonic API gaps

1. ✅ **Search**: `search3` (ID3) and `search2` (folders) for the apps; a search field in the
   web UI top bar (left of the user name) with a results page (artists, albums, songs).
2. ✅ **Folder browsing**: `getIndexes`, `getMusicDirectory`, `getAlbumList` (clients such as
   DSub browse by folders).
3. ✅ **Stars, ratings and daily-use endpoints**, API only (no web UI for stars / ratings):
   `star`, `unstar`, `setRating`, `getStarred`, `getStarred2`, `getRandomSongs`,
   `getGenres`, `getSongsByGenre`, `getNowPlaying`.
4. ✅ **The apps' play queue**: `getPlayQueue`, `savePlayQueue`, and the OpenSubsonic
   index-based variants (`indexBasedQueue`) (kept apart from the web
   UI's queue, see ARCHITECTURE.md 5.3).

### 2. Web UI

1. ✅ Remove the album "Download" button.
2. ✅ **Playlists**: the Subsonic endpoints (`getPlaylists`, `getPlaylist`, `createPlaylist`,
   `updatePlaylist`, `deletePlaylist`) and web UI pages; "Save as playlist" from the queue.
3. ✅ **Album track selection**: with tracks ticked, "Add to queue" and "Play next" only take
   those tracks (a small "2 tracks" tag next to the buttons says so).

### 3. Library management

1. ✅ **Tag editor** (admins): album fields and track fields, written into the files (through
   beets for the files it knows, so its database stays in sync), then a targeted scan: the
   web UI and every Subsonic app see the change.
2. ✅ **Embedded covers** (600 × 600): when choosing an album cover, optionally embed it into the audio
   files too (a reasonable resolution, not the full-size image).
3. ✅ **fanart.tv** as a picture source (artist pictures, and album covers when a MusicBrainz
   id is known), with its API key in Settings → External services.

### 4. Security and maintenance

1. ✅ **Login throttling** (10 failures in 15 minutes, configurable): after N failed sign-ins from one IP address (web UI or Subsonic
   API), that address is refused for a while.
2. ✅ **Scheduled cleanups** (10 minutes after start, then daily; "Clean up now" in
   Library Management → Library): beets' leftover database backups (`library.db-before-*.bak`),
   beets entries whose file is gone, abandoned import staging folders, old cached covers.

### 5. Discography

1. ✅ **Artist action bar and missing albums** (spec:
   [docs/specs/missing-albums.md](docs/specs/missing-albums.md)): "Play all", "Add to
   queue", "Play next" and a "Missing albums" view on the artist page, from the artist's
   MusicBrainz discography, filtered by release type combination (only "Album" by default,
   saved in the user preferences).
2. ✅ **Plugins and album search links** (spec:
   [docs/specs/album-sources.md](docs/specs/album-sources.md)): embedded plugins with their
   own settings; the first one gives admins search links (GET or POST, icons) for missing
   albums.
3. ✅ **New releases** (Library Management): recent (1 to 12 months) and upcoming releases of
   every album artist that the library does not have, from their MusicBrainz discographies
   refreshed daily by a background job (progress shown on the page).

### 6. Apps and listening

1. ✅ **Info endpoints**: `getArtistInfo` (folder ids), `getAlbumInfo`/`getAlbumInfo2` (Last.fm
   album notes, cached), `getSimilarSongs`/`getSimilarSongs2` ("instant mix": the artist and
   its similar artists of the library, else its genre), `includeNotPresent` in
   `getArtistInfo2`. Image URLs are not given (they would need unauthenticated links;
   apps get artist pictures through `coverArt`).
2. ✅ **Lyrics**: `.lrc` files, the files' tags, then LRCLIB (cached in the data folder);
   `getLyrics`, `getLyricsBySongId` (OpenSubsonic `songLyrics`); in the web UI a "Now
   playing" view (player bar button or cover) with synced lyrics following the song
   (click a line to jump there) and an optional visualizer (6.14).
3. ✅ **Import page**: "Analyzing…" while the "In library" badges are computed; results
   kept a day (data folder) unless the folders or the library change.
4. ✅ **Podcasts and audiobooks** (spec: [docs/specs/podcasts-audiobooks.md](docs/specs/podcasts-audiobooks.md)):
   their own optional folders (Settings → Library, Docker `/podcasts`, `/audiobooks`) and
   admin switches, never mixed with music; Podcasts / Audiobooks pages (continue listening,
   progress, resume, start over); "Import as" Music / Podcast / Audiobook; bookmarks
   (`getBookmarks`, `createBookmark`, `deleteBookmark`); Subsonic apps get both through the
   podcast API (`getPodcasts`, `getNewestPodcasts`, `getPodcastEpisode`; no RSS); player
   speed 1×–2× and −15 s / +30 s for these files, no shuffle / repeat / crossfade. Chapters
   inside a file (M4B / M4A chapter lists, ID3 `CHAP`) listed under it and in Now playing,
   "previous" / "next" by chapter; "Pause at end of chapter" (a sleep timer: the moon button,
   or the "⋯" menu on phones; pauses at the next chapter's start, or on the next file, once); books whose track numbers are inconsistent are ordered by
   file name; "Dismiss" in Continue listening; deletion in Library Management → Delete.
   Imports go through the review (spec: [docs/specs/spoken-import-review.md](docs/specs/spoken-import-review.md)):
   one card per book / show, metadata prefilled from tags and folder names, candidates from
   Audible, MusicBrainz (chapter titles from the matching edition's tracks), Open Library
   and iTunes, then `<Author>/<Title>/NN - Chapter` (podcasts
   `<Show>/<date> - Episode`), tags rewritten, cover saved.
5. ✅ **Transcripts of podcasts and audiobooks** (speech to text): a companion app
   ([transcriber/](transcriber/README.md)) runs Whisper (faster-whisper, large-v3) on a PC
   with an NVIDIA GPU, connects to the server with a worker token (Settings → Transcripts;
   it only lists, downloads and transcribes podcasts / audiobooks), claims files one at a
   time (a lease renewed while it works: two GPUs never take the same file, a PC turned off
   gives its file back after 10 minutes) and sends the timed lines back (in parts, for
   reverse proxies' body size limits). Kept in the database (word timing too) and written
   as a `.lrc` next to the audio (marked as ours; someone else's `.lrc` is never replaced);
   served like synced lyrics (Now playing, karaoke, `getLyricsBySongId`). Settings →
   Transcripts: tokens, what is being transcribed, each book's state, retry failed, remove.
6. ✅ **Audiobook details and series**: the book page shows the description (folded when
   long), narrator, series and number (linked), year, genre, length and format, read from
   the tags the import writes (the scanner now reads the grouping tag, "Series, Book 3",
   and SERIES / SERIES-PART, MP4 / ID3 movement fields; album.description, narrator,
   series, series_number). "Edit details" (admins) writes them into the book's files; a new
   title / author also renames its `<Author>/<Title>` folder (the songs keep their ids:
   bookmarks, plays, transcripts follow). The Audiobooks page shows a series as one card
   (the first book's cover) opening its books in reading order, numbered on their covers.
   The chapters too: each file's title and the chapters inside it (M4B / MP3), editable,
   and "Look up on Audible" names them from Audible's chapter list.
   Imports: single audio files can be selected (Import tab) for audiobooks and podcasts,
   each file a review card ("Merge into…" for a book in several files); nothing around
   them is removed after a move, and the import folder itself is never a book.
7. ✅ **Home-screen app** (phones): "Install as app" in the account menu (the browser's
   install prompt on Android, Share → Add to Home Screen instructions on iPhone); full
   screen clear of the notch and home bar (safe-area insets); lock screen with the cover,
   the chapter, a progress bar and −15 / +30 for audiobooks and podcasts. No offline mode.
8. ✅ **Keyboard shortcuts** (web player): Space plays / pauses, ← / → go 10 s back /
   forward, except while typing (text fields, lists), on focused buttons (Space) and
   sliders or menus (arrows).
9. ✅ **Players** (a queue per device): browsers play the Shared queue unless assigned to
   a player the user created (My account; switch from the queue panel), which keeps its
   own queue.
10. ✅ **Remote control**, in the queue panel's one "Player" menu (with the choice of this
    browser's player; explanations behind ⓘ): play here, let other devices control this
    tab, or control another player. Remote mode: the player bar and the queue
    mirror that player (dull accent bar), and what is played or queued while browsing goes
    there (queue entries named by key). Replaces the "Remote control" page.
11. ✅ **Server player**: plays on the server as an endless MP3 stream (ffmpeg), cast to a
    Chromecast from the web UI or opened in VLC / a radio app; a remote control target like
    a tab; "play even when nobody listens". Its stream URL takes options (quality 64–320
    kbps, the buffer sent on connect, the title in the stream for radio apps) built in a
    "Stream URL" dialog; the player bar shows its listener count; a Now playing page
    (`/radio/<key>`, card or banner, many display options) and `GET /api/stream/<key>/info`
    (JSON or plain text) show what it plays for a screen or another page.
    Later (see "Still to do"): scrobbles and bookmarks of what it plays, its stream key
    kept across restarts, several per user (tied to the Players).
    The TV's Now playing screen (`frontend/public/cast/`) goes through DashCast (a
    published receiver) or is mirrored by Chrome from the computer; "Cast audio only" and
    the browser's tab cast stay local. No Cast app of our own (dropped: nothing it adds
    that these do not cover, and a Google registration for every server).
12. ✅ **Following the same book everywhere** (2.0): audiobook and podcast bookmarks
    followed across devices (the device that moved them shown, "Undo"; saves from an
    outdated position refused); the position restored on iPhones (Safari's stuck seeks
    retried); the chapter playing, "Chapter n of N" and the time left in the player bar.
13. ✅ **Lighter animations** (My account → Player, per browser): visualizers and lyrics
    drawn 20 times a second; lyrics no longer animate while paused. About → "Player
    diagnostics": the audio's recent events as a log.
14. ✅ **Full-screen visualizer** (2.1; player bar button, style kept per browser): bars,
    oscilloscope, spectrogram, ridgelines, LED matrix, and four WebGL scenes that follow the
    music's intensity: lava lamp, storm, rainy window, rain street.

### 7. Discovery

1. ✅ **Artists outside the library** (2026-11-05): the similar artists the library does
   not have are links too (dashed chip, ↗) to `/artists/external/<name>`: the same
   "About" panel as library artists (Last.fm biography, tags, listeners, similar
   artists, picture), the top songs with their popularity, a 30-second Deezer preview
   each (one at a time; it pauses this browser's own player, never a remote / server one,
   and nothing resumes by itself; previews looked up when played, nothing stored) and the
   albums each song is on, then the albums (MusicBrainz) like Missing albums, with the
   album search links for admins. A click on a song's albums filters the albums to them
   ("Clear filter" goes back). The page shows each part as soon as it is loaded.
2. ✅ **"Show all" in Top songs** of library artists: a one-off button (not remembered)
   showing Last.fm's top 10, owned or not; the songs to discover get an accent stripe, a
   preview and their albums (a click opens Missing albums filtered to them). Greyed out,
   "Nothing more to discover here", when the library has the whole top 10. Remasters
   ("Zombie - 2025 Remastered") are the same song as the original.
3. ✅ **Biographies from Wikipedia** (2026-12-31): Last.fm's API needs a paid Pro
   subscription since December 2026, so it became optional (Settings says so). The article
   is found through the artist's MusicBrainz id, never by name.
4. ✅ **Listens reported to ListenBrainz** (2026-12-31): each user may connect their own
   account (My account, off until then). Kept in the database until ListenBrainz has them, so
   nothing is lost when it is unreachable. Not yet: what the server player plays (it does not
   scrobble).
5. ✅ **Top songs and similar artists from ListenBrainz** (2026-12-31), with the server's free
   token (Settings), through the artist's MusicBrainz id. The similar artists come from the service ListenBrainz' own
   pages use, which is experimental: it may change.
6. ✅ **A provider per feature** (2026-12-31): Settings → External services lists the features,
   each with its provider, then the accounts of the providers in use, folded. Only the chosen
   provider is used. The Settings tabs use the whole width of the page.

## Maybe later

- **Equalizer** (web UI only): 10 bands on the Web Audio graph of the visualizer.
- **Moved / renamed files keep their user data** (play counts, stars, playlists): today a
  moved file is a new song (ARCHITECTURE.md 9.5).
- **Split multiple artists** packed in one tag ("A, B", "A feat. B"); beets already puts
  compilations under `Compilations/`.
- Avatars (`getAvatar`).
- Reorganize the library to beets' path formats; upload music to the import folder from
  the web UI.

## Not planned

- **On-the-fly transcoding** (`stream?format=&maxBitRate=`): lossless files are converted
  to MP3 at import time instead. (The server player's stream is encoded on the fly, by
  exception: one stream per player, not per client.)
- **Album download** (zip) in the web UI.
- **Taking over the previous beets database** (`music.db`): Sound-Barrier maintains its
  own beets database (adopt library albums from Library Management → Library).
- **Backups** of the database and secret key: handled on the server side.
- Internet radio stations, podcast subscriptions (RSS), shares, jukebox, video.
