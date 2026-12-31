import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import type { ExternalSettings, ExternalSettingsUpdate } from "../../api/native";
import { Fold } from "../../components/Fold";
import { KeyField } from "../../components/KeyField";
import { type AccountId, hasAccount, usedFor } from "./externalFeatures";

interface Account {
  id: AccountId;
  name: string;
  field: string;
  noun: "key" | "token";
  update(key: string): ExternalSettingsUpdate;
  help: ReactNode;
}

const ACCOUNTS: Account[] = [
  {
    id: "listenbrainz",
    name: "ListenBrainz",
    field: "User token",
    noun: "token",
    update: (listenbrainzToken) => ({ listenbrainzToken }),
    help: (
      <>
        Free: sign in on ListenBrainz and copy the user token from{" "}
        <a className="link" href="https://listenbrainz.org/settings/" target="_blank" rel="noreferrer">
          your ListenBrainz settings
        </a>
        . To report what you listen to, add a token in{" "}
        <Link className="link" to="/account#listenbrainz">
          My account
        </Link>
        .
      </>
    ),
  },
  {
    id: "lastfm",
    name: "Last.fm",
    field: "API key",
    noun: "key",
    update: (lastfmKey) => ({ lastfmKey }),
    help: (
      <>
        <strong>
          Since December 2026, Last.fm requires a paid{" "}
          <a className="link" href="https://www.last.fm/pro" target="_blank" rel="noreferrer">
            Pro subscription
          </a>{" "}
          on the account that owns the key.
        </strong>{" "}
        With one,{" "}
        <a className="link" href="https://www.last.fm/api/account/create" target="_blank" rel="noreferrer">
          create an API account
        </a>{" "}
        and copy its API key.
      </>
    ),
  },
  {
    id: "fanarttv",
    name: "fanart.tv",
    field: "Personal API key",
    noun: "key",
    update: (fanartKey) => ({ fanartKey }),
    help: (
      <>
        Free: sign in on fanart.tv and{" "}
        <a className="link" href="https://fanart.tv/get-an-api-key/" target="_blank" rel="noreferrer">
          get a personal API key
        </a>
        . Only finds artists and albums with MusicBrainz ids in their tags.
      </>
    ),
  },
];

/** The accounts of the chosen providers that need one, each folded to its name and state. */
export function ProviderAccounts({
  settings,
  busy,
  onSave,
}: {
  settings: ExternalSettings;
  busy: boolean;
  onSave(update: ExternalSettingsUpdate, done: string): Promise<boolean>;
}) {
  const uses = (account: Account) => usedFor(account.id, settings);
  const used = ACCOUNTS.filter((account) => uses(account).length > 0);
  const unused = ACCOUNTS.filter((account) => uses(account).length === 0 && hasAccount(account.id, settings));
  return (
    <>
      {used.length === 0 && <p className="text-muted">The chosen providers need no account.</p>}
      {used.map((account) => {
        const set = hasAccount(account.id, settings);
        const refused = account.id === "lastfm" && set && settings.lastfmProRequired;
        return (
          <Fold
            key={account.id}
            title={account.name}
            state={refused ? "Pro required" : set ? "Configured" : "Not configured"}
            ok={set && !refused}
            aside={uses(account).join(", ")}
          >
            <KeyField
              label={account.field}
              noun={account.noun}
              set={set}
              showState={false}
              busy={busy}
              help={account.help}
              warning={
                refused &&
                "Last.fm refuses this key: the account that owns it has no Pro subscription. What was fetched " +
                  "before still shows, but is no longer updated. The key is tried again once a day."
              }
              onSave={(key) =>
                onSave(
                  account.update(key),
                  `${account.name} ${account.noun} ${key ? "checked and saved" : "removed"}.`,
                )
              }
            />
          </Fold>
        );
      })}
      {unused.length > 0 && (
        <p className="text-muted">
          Also stored, but not used: {unused.map((a) => `${a.name} ${a.noun}`).join(", ")}. Choose the provider for a
          feature to change or remove it.
        </p>
      )}
    </>
  );
}
