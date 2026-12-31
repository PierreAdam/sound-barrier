import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExternalSection } from "./ExternalSection";

const { getExternalSettings, setExternalSettings } = vi.hoisted(() => ({
  getExternalSettings: vi.fn(),
  setExternalSettings: vi.fn(),
}));

vi.mock("../../api/native", () => ({ api: { getExternalSettings, setExternalSettings } }));

const SETTINGS = {
  lastfmKeySet: false,
  lastfmProRequired: false,
  fanartKeySet: false,
  listenbrainzTokenSet: false,
  biographySource: "wikipedia",
  pictureSource: "deezer",
  similarSource: "listenbrainz",
  topSongsSource: "listenbrainz",
  albumNotesSource: "none",
  coverSources: ["deezer", "coverartarchive"],
  musicbrainz: true,
  lrclib: true,
  audible: true,
  audibleRegion: "com",
  audibleRegions: ["com"],
  openLibrary: true,
  musicbrainzBooks: true,
  itunes: true,
  dashcast: true,
};

describe("ExternalSection", () => {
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

  const show = async (settings: object) => {
    getExternalSettings.mockResolvedValue({ ...SETTINGS, ...settings });
    await act(async () =>
      root.render(
        <MemoryRouter>
          <ExternalSection />
        </MemoryRouter>,
      ),
    );
  };

  const account = (name: string) =>
    [...container.querySelectorAll("details")].find((d) => d.querySelector("strong")?.textContent === name);
  const select = (label: string) => {
    const found = [...container.querySelectorAll("label")].find((l) => l.textContent === label);
    return document.getElementById(found?.htmlFor ?? "") as HTMLSelectElement;
  };

  it("asks for the accounts of the chosen providers only, folded", async () => {
    await show({ listenbrainzTokenSet: true, coverSources: ["deezer", "fanarttv"] });
    expect(container.querySelectorAll("details")).toHaveLength(2);
    expect(account("ListenBrainz")?.open).toBe(false);
    expect(account("ListenBrainz")?.querySelector("summary")?.textContent).toBe(
      "ListenBrainzConfiguredSimilar artists, Top songs",
    );
    expect(account("fanart.tv")?.querySelector("summary")?.textContent).toBe("fanart.tvNot configuredAlbum covers");
    expect(container.textContent).toContain("Needs its account, below.");
  });

  it("saves the chosen provider and asks for its account", async () => {
    await show({ listenbrainzTokenSet: true });
    expect(select("Artist biography").value).toBe("wikipedia");
    setExternalSettings.mockResolvedValue({ ...SETTINGS, listenbrainzTokenSet: true, biographySource: "lastfm" });
    await act(async () => {
      select("Artist biography").value = "lastfm";
      select("Artist biography").dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(setExternalSettings).toHaveBeenLastCalledWith({ biographySource: "lastfm" });
    expect(account("Last.fm")?.querySelector(".badge")?.textContent).toBe("Not configured");
    expect(account("Last.fm")?.textContent).toContain("Last.fm requires a paid Pro subscription");
  });

  it("turns off a feature that has one provider", async () => {
    await show({});
    setExternalSettings.mockResolvedValue({ ...SETTINGS, lrclib: false });
    await act(async () => {
      select("Lyrics").value = "none";
      select("Lyrics").dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(setExternalSettings).toHaveBeenLastCalledWith({ lrclib: false });
    expect(select("Lyrics").value).toBe("none");
  });

  it("warns when Last.fm refuses the key, and mentions a key not used", async () => {
    await show({ lastfmKeySet: true, lastfmProRequired: true, albumNotesSource: "lastfm" });
    expect(account("Last.fm")?.querySelector(".badge")?.textContent).toBe("Pro required");
    expect(account("Last.fm")?.querySelector(".text-warning")?.textContent).toContain("has no Pro subscription");
    act(() => root.unmount());
    root = createRoot(container);
    await show({ lastfmKeySet: true, lastfmProRequired: true });
    expect(account("Last.fm")).toBeUndefined();
    expect(container.textContent).toContain("Also stored, but not used: Last.fm key.");
  });
});
