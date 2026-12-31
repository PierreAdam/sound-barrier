import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Biography } from "../../api/native";
import { AboutPanel } from "./AboutPanel";

const NONE: Biography = { summary: null, biography: null, biographySource: null, biographyUrl: null };

describe("AboutPanel", () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const show = (about: Biography, similar: string[] = []) =>
    act(() =>
      root.render(
        <MemoryRouter>
          <AboutPanel
            name="Powerwolf"
            about={about}
            similar={similar.map((name) => ({ name, id: null, mbid: null }))}
            similarCredit={similar.length ? { source: "listenbrainz", url: "https://listenbrainz.org/artist/1/" } : null}
            picture={null}
            hint="Check the id."
          />
        </MemoryRouter>,
      ),
    );
  const credits = () => [...container.querySelectorAll(".credit")].map((credit) => credit.textContent);

  it("credits Wikipedia with a link to the article", () => {
    const url = "https://en.wikipedia.org/wiki/Powerwolf";
    show({ summary: "A band.", biography: "A band.\n\nMore.", biographySource: "wikipedia", biographyUrl: url });
    expect(credits()).toEqual(["Biography from Wikipedia (user-contributed text, CC BY-SA)."]);
    expect(container.querySelector(`a[href="${url}"]`)).not.toBeNull();
    expect(container.textContent).not.toContain("More.");
    act(() => container.querySelector<HTMLButtonElement>(".biography__more")?.click());
    expect(container.textContent).toContain("More.");
  });

  it("credits each source when they are mixed", () => {
    show({ summary: "A band.", biography: "A band.", biographySource: "wikipedia", biographyUrl: null }, ["Sabaton"]);
    expect(credits()).toEqual([
      "Biography from Wikipedia (user-contributed text, CC BY-SA).",
      "Similar artists from ListenBrainz.",
    ]);
    expect(container.querySelector('a[href="https://listenbrainz.org/artist/1/"]')).not.toBeNull();
  });

  it("credits nobody without a biography", () => {
    show(NONE);
    expect(credits()).toEqual([]);
    expect(container.textContent).toContain("No biography found for this artist. Check the id.");
  });
});
