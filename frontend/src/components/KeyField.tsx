import { type FormEvent, type ReactNode, useState } from "react";

import { SecretInput } from "./SecretInput";

/** An API key or token: stored encrypted by the server and never shown again; replace or remove. */
export function KeyField({
  label,
  noun = "key",
  set,
  showState = true,
  busy,
  help,
  warning,
  onSave,
}: {
  label: string;
  noun?: string; // what it is called in the placeholder: "key", "token"
  set: boolean;
  showState?: boolean; // whether it is set, next to the label
  busy: boolean;
  help: ReactNode;
  warning?: ReactNode; // a problem with the key that is set
  onSave(key: string): Promise<boolean>;
}) {
  const [key, setKey] = useState("");

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (key.trim()) void onSave(key.trim()).then((ok) => ok && setKey(""));
  }

  return (
    <form className="folder-form" onSubmit={onSubmit}>
      <label className="field">
        <span className="field__label">
          {label}{" "}
          {showState &&
            (set ? <span className="badge">configured</span> : <span className="text-muted">(not set)</span>)}
        </span>
        <div className="folder-form__row">
          <SecretInput
            placeholder={set ? `Enter a new ${noun} to replace it` : `Paste the ${noun}`}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <button className="button button--primary" type="submit" disabled={busy || !key.trim()}>
            Save
          </button>
          {set && (
            <button className="button" type="button" disabled={busy} onClick={() => void onSave("")}>
              Remove
            </button>
          )}
        </div>
      </label>
      {warning && <p className="text-warning">{warning}</p>}
      <p className="text-muted">
        {help} It is checked, stored encrypted and never shown again.
      </p>
    </form>
  );
}
