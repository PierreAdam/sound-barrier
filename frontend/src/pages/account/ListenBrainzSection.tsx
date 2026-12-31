import { useEffect, useState } from "react";

import { api, type ListenBrainz } from "../../api/native";
import { Fold } from "../../components/Fold";
import { KeyField } from "../../components/KeyField";
import { plural } from "../../format";

const TOKEN_URL = "https://listenbrainz.org/settings/";

/** The user's own ListenBrainz account: what they listen to is reported there, if they want. */
export function ListenBrainzSection() {
  const [account, setAccount] = useState<ListenBrainz | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api
      .getListenBrainz()
      .then(setAccount)
      .catch((e: unknown) => setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) }));
  }, []);

  async function run(action: () => Promise<ListenBrainz>, done: (saved: ListenBrainz) => string): Promise<boolean> {
    setBusy(true);
    try {
      const saved = await action();
      setAccount(saved);
      setMessage({ ok: true, text: done(saved) });
      return true;
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const connected = Boolean(account?.username);
  const saveToken = (token: string) =>
    token
      ? run(
          () => api.setListenBrainz({ token }),
          (saved) => `Connected to ListenBrainz as ${saved.username}.`,
        )
      : run(
          async () => {
            await api.disconnectListenBrainz();
            return api.getListenBrainz();
          },
          () => "Disconnected from ListenBrainz.",
        );

  return (
    <section className="settings-section" id="listenbrainz">
      <h2 className="settings-section__title">ListenBrainz</h2>
      <p className="text-muted">
        Keep a history of what you listen to on{" "}
        <a className="link" href="https://listenbrainz.org" target="_blank" rel="noreferrer">
          ListenBrainz
        </a>
        , for statistics and recommendations. It is public there: anyone can see your profile. Podcasts and audiobooks
        are never reported.
      </p>
      {account && (
        <div className="setting-rows">
          {connected && (
            <label className="setting-row setting-row--switch">
              <span className="setting-row__text">
                <span className="setting-row__label">Report what I listen to as {account.username}</span>
                <span className="field__help text-muted">
                  From this site and the apps connected to this server. A song counts after half of it or 4 minutes. If
                  an app already reports to ListenBrainz by itself, turn it off there, or songs may count twice.
                  {account.pending > 0 && ` ${plural(account.pending, "listen")} waiting to be sent.`}
                </span>
              </span>
              <input
                type="checkbox"
                checked={account.report}
                disabled={busy}
                onChange={(e) =>
                  void run(
                    () => api.setListenBrainz({ report: e.target.checked }),
                    (saved) => (saved.report ? "Your listens are reported." : "Your listens are no longer reported."),
                  )
                }
              />
            </label>
          )}
          <Fold
            title="Your user token"
            state={account.error ? "Refused" : connected ? "Configured" : "Not configured"}
            ok={connected && !account.error}
          >
            <KeyField
              label="User token"
              noun="token"
              set={connected}
              showState={false}
              busy={busy}
              onSave={saveToken}
              help={
                <>
                  Free: copy it from{" "}
                  <a className="link" href={TOKEN_URL} target="_blank" rel="noreferrer">
                    your ListenBrainz settings
                  </a>
                  . Saving it turns reporting on.
                </>
              }
            />
          </Fold>
          {account.error && (
            <p className="text-warning">
              {account.error}. Your listens are kept, and sent once you enter a working token.
            </p>
          )}
        </div>
      )}
      {message && <p className={message.ok ? "text-success" : "text-error"}>{message.text}</p>}
    </section>
  );
}
