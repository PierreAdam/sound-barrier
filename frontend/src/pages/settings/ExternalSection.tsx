import { useEffect, useId, useState } from "react";

import { api, type ExternalSettings, type ExternalSettingsUpdate } from "../../api/native";
import {
  BOOK_SOURCES,
  chosen,
  COVER_SOURCES,
  type Feature,
  hasAccount,
  MUSIC_FEATURES,
  OFF,
  PROVIDER_NAMES,
  SPOKEN_FEATURES,
  valueFor,
} from "./externalFeatures";
import { ProviderAccounts } from "./ProviderAccounts";

type Card = "music" | "spoken" | "accounts";

/** Admins: the provider of each feature, then the accounts of those that need one. */
export function ExternalSection() {
  const [settings, setSettings] = useState<ExternalSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ card: Card; ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api
      .getExternalSettings()
      .then(setSettings)
      .catch((e: unknown) =>
        setMessage({ card: "music", ok: false, text: e instanceof Error ? e.message : String(e) }),
      );
  }, []);

  async function save(card: Card, update: ExternalSettingsUpdate, done = "Saved."): Promise<boolean> {
    setBusy(true);
    try {
      setSettings(await api.setExternalSettings(update));
      setMessage({ card, ok: true, text: done });
      return true;
    } catch (e) {
      setMessage({ card, ok: false, text: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!settings) {
    return (
      <section className="settings-section settings-section--full">
        <h2 className="settings-section__title">External services</h2>
        {message ? <p className="text-error">{message.text}</p> : <p className="text-muted">Loading…</p>}
      </section>
    );
  }

  const result = (card: Card) =>
    message?.card === card && <p className={message.ok ? "text-success" : "text-error"}>{message.text}</p>;

  const rows = (card: Card, features: Feature[]) =>
    features.map((feature) => (
      <FeatureRow
        key={feature.setting}
        feature={feature}
        settings={settings}
        busy={busy}
        onChange={(provider) =>
          void save(card, { [feature.setting]: valueFor(feature, provider, settings) }, `${feature.label}: saved.`)
        }
      />
    ));

  return (
    <>
      <p className="settings-grid__intro text-muted">
        Choose who provides each feature: only that provider is used. Lookups are made by the server and only send
        names, titles and ids.
      </p>

      <section className="settings-section">
        <h2 className="settings-section__title">Music</h2>
        <div className="setting-rows">
          {rows("music", MUSIC_FEATURES)}
          <fieldset className="setting-row setting-row--several" disabled={busy}>
            <legend className="setting-row__label">Album covers</legend>
            <div className="setting-row__choices">
              {COVER_SOURCES.map((id) => (
                <label key={id} className="checkbox">
                  <input
                    type="checkbox"
                    checked={settings.coverSources.includes(id)}
                    onChange={(e) =>
                      void save(
                        "music",
                        { coverSources: COVER_SOURCES.filter((s) => (s === id ? e.target.checked : settings.coverSources.includes(s))) },
                        "Album covers: saved.",
                      )
                    }
                  />
                  {PROVIDER_NAMES[id]}
                </label>
              ))}
            </div>
            <span className="field__help text-muted">
              Searched together when you choose a cover, and for the covers of missing albums. The Cover Art Archive and
              fanart.tv need MusicBrainz ids.
            </span>
            {settings.coverSources.some((id) => !hasAccount(id, settings)) && <NeedsAccount />}
          </fieldset>
        </div>
        {result("music")}
      </section>

      <section className="settings-section">
        <h2 className="settings-section__title">Audiobooks, podcasts and casting</h2>
        <div className="setting-rows">
          <fieldset className="setting-row setting-row--several" disabled={busy}>
            <legend className="setting-row__label">Audiobook details</legend>
            <div className="setting-row__choices">
              {BOOK_SOURCES.map(({ id, setting }) => (
                <label key={id} className="checkbox">
                  <input
                    type="checkbox"
                    checked={settings[setting]}
                    onChange={(e) => void save("spoken", { [setting]: e.target.checked }, "Audiobook details: saved.")}
                  />
                  {PROVIDER_NAMES[id]}
                </label>
              ))}
            </div>
            <span className="field__help text-muted">
              Searched together in the import review, for the title, author, narrator, series, chapters and cover.
            </span>
          </fieldset>
          {settings.audible && (
            <label className="setting-row">
              <span className="setting-row__label">Audible store</span>
              <select
                className="field__input setting-row__select"
                value={settings.audibleRegion}
                disabled={busy}
                onChange={(e) => void save("spoken", { audibleRegion: e.target.value }, "Audible store: saved.")}
              >
                {settings.audibleRegions.map((region) => (
                  <option key={region} value={region}>
                    audible.{region}
                  </option>
                ))}
              </select>
            </label>
          )}
          {rows("spoken", SPOKEN_FEATURES)}
        </div>
        {result("spoken")}
      </section>

      <section className="settings-section settings-section--full">
        <h2 className="settings-section__title">Provider accounts</h2>
        <ProviderAccounts
          settings={settings}
          busy={busy}
          onSave={(update, done) => save("accounts", update, done)}
        />
        {result("accounts")}
      </section>
    </>
  );
}

function NeedsAccount() {
  return <span className="field__help text-warning">Needs its account, below.</span>;
}

function FeatureRow({
  feature,
  settings,
  busy,
  onChange,
}: {
  feature: Feature;
  settings: ExternalSettings;
  busy: boolean;
  onChange(provider: string): void;
}) {
  const id = useId();
  const provider = chosen(feature, settings);
  return (
    <div className="setting-row">
      <div className="setting-row__text">
        <label className="setting-row__label" htmlFor={id}>
          {feature.label}
        </label>
        {feature.help && <span className="field__help text-muted">{feature.help}</span>}
        {!hasAccount(provider, settings) && <NeedsAccount />}
      </div>
      <select
        id={id}
        className="field__input setting-row__select"
        value={provider}
        disabled={busy}
        onChange={(e) => onChange(e.target.value)}
      >
        {[...feature.providers, OFF].map((option) => (
          <option key={option} value={option}>
            {PROVIDER_NAMES[option]}
          </option>
        ))}
      </select>
    </div>
  );
}
