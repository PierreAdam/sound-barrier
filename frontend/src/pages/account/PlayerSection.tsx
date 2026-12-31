import { useSyncExternalStore } from "react";

import { MAX_CROSSFADE_SECONDS } from "../../player/engine";
import { useLocalPlayer } from "../../player/PlayerContext";
import { LOW_POWER_FPS, setLowPower, useLowPower } from "../../preferences/lowPower";

/** Player preferences: crossfade is saved with the account (see PlayerContext), lighter
 * animations in this browser (lowPower.ts). */
export function PlayerSection() {
  // A setting of this browser's own player (and saved for the user), even in remote mode.
  const engine = useLocalPlayer();
  const state = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const lowPower = useLowPower();
  return (
    <section className="settings-section">
      <h2 className="settings-section__title">Player</h2>
      <div className="setting-rows">
        <label className="setting-row setting-row--switch">
          <span className="setting-row__text">
            <span className="setting-row__label">Crossfade</span>
            <span className="field__help text-muted">
              Starts the next song before the current one ends. Saved with your account.
            </span>
          </span>
          <input type="checkbox" checked={state.crossfade} onChange={() => engine.toggleCrossfade()} />
        </label>
        <label className="setting-row">
          <span className="setting-row__label">Crossfade duration</span>
          <span className="setting-row__control">
            <input
              className="slider settings-section__slider"
              type="range"
              min={1}
              max={MAX_CROSSFADE_SECONDS}
              step={1}
              value={state.crossfadeSeconds}
              onChange={(e) => engine.setCrossfadeSeconds(Number(e.target.value))}
            />
            <span className="settings-section__value">{state.crossfadeSeconds} s</span>
          </span>
        </label>
        <label className="setting-row setting-row--switch">
          <span className="setting-row__text">
            <span className="setting-row__label">Lighter animations</span>
            <span className="field__help text-muted">
              For a less powerful computer: the visualizers and the lyrics draw {LOW_POWER_FPS} frames a second. Kept in
              this browser, like volume, shuffle and repeat.
            </span>
          </span>
          <input type="checkbox" checked={lowPower} onChange={() => setLowPower(!lowPower)} />
        </label>
      </div>
    </section>
  );
}
