import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useLocalPlayer } from "../../player/PlayerContext";

export interface PreviewState {
  title: string; // the song whose preview is loaded
  status: "loading" | "playing" | "paused";
  position: number; // seconds
  duration: number; // seconds (about 30)
}

/**
 * The 30-second previews (Deezer) of an artist's top songs: one at a time, in an audio
 * element of this page (not the main player). Starting one pauses this tab's own player;
 * the main player starting pauses the preview. Remote / server playback is left alone,
 * and nothing resumes by itself. `key`: the artist (everything stops when it changes);
 * `lookup`: a fresh preview link for a song (null: none).
 */
export function usePreviews(key: string, lookup: (title: string) => Promise<{ url: string | null }>) {
  const local = useLocalPlayer();
  const lookupRef = useRef(lookup);
  useEffect(() => {
    lookupRef.current = lookup;
  });
  const localPlaying = useSyncExternalStore(local.subscribe, () => local.getSnapshot().playing);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<PreviewState | null>(null);
  const [unavailable, setUnavailable] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (localPlaying) audio.current?.pause();
  }, [localPlaying]);

  useEffect(
    () => () => {
      // Leaving the page (or another artist): silence.
      audio.current?.pause();
      audio.current?.removeAttribute("src");
      audio.current = null;
      setState(null);
      setUnavailable(new Set());
    },
    [key],
  );

  const element = useCallback((): HTMLAudioElement => {
    if (audio.current) return audio.current;
    const created = new Audio();
    created.preload = "auto";
    const update = (status?: PreviewState["status"]) =>
      setState((current) =>
        current && audio.current === created
          ? {
              ...current,
              // The previous song pausing must not end the next one's loading.
              status: status && !(status === "paused" && current.status === "loading") ? status : current.status,
              position: created.currentTime,
              duration: Number.isFinite(created.duration) ? created.duration : current.duration,
            }
          : current,
      );
    created.addEventListener("playing", () => update("playing"));
    created.addEventListener("pause", () => update("paused"));
    created.addEventListener("timeupdate", () => update());
    created.addEventListener("loadedmetadata", () => update());
    created.addEventListener("ended", () => {
      created.currentTime = 0;
      update("paused");
    });
    created.addEventListener("error", () => {
      setState(null);
      setError("The preview cannot be played");
    });
    audio.current = created;
    return created;
  }, []);

  const toggle = useCallback(
    async (title: string) => {
      setError(null);
      const player = element();
      if (state?.title === title && state.status !== "loading") {
        if (state.status === "playing") {
          player.pause();
        } else {
          local.pause();
          void player.play();
        }
        return;
      }
      player.pause();
      setState({ title, status: "loading", position: 0, duration: 30 });
      try {
        const { url } = await lookupRef.current(title);
        if (audio.current !== player) return; // left meanwhile
        if (!url) {
          setUnavailable((current) => new Set(current).add(title));
          setState(null);
          return;
        }
        player.src = url;
        local.pause();
        await player.play();
      } catch (e) {
        setState(null);
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [element, local, state],
  );

  /** Moves within the current preview (`fraction` of its length). */
  const seek = useCallback((fraction: number) => {
    const player = audio.current;
    if (player && Number.isFinite(player.duration)) player.currentTime = fraction * player.duration;
  }, []);

  return { state, unavailable, error, toggle, seek };
}
