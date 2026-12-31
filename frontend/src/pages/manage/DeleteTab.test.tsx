import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deleteQuestion, DeleteTab } from "./DeleteTab";

const deleteMusic = vi.hoisted(() => vi.fn());

vi.mock("../../api/native", () => ({ api: { deleteMusic } }));
vi.mock("../../api/useSections", () => ({ useSections: () => ({ sections: {} }) }));
vi.mock("../../components/CoverArt", () => ({ CoverArt: () => null }));
vi.mock("../../api/useSubsonic", () => {
  const artists = { artists: { index: [{ artist: ["a", "b"].map((id) => ({ id, name: `Artist ${id}`, albumCount: 1 })) }] } };
  return {
    invalidateSubsonicCache: () => {},
    useSubsonic: (method: string, params?: { id: string }) => ({
      data:
        method === "getArtists"
          ? artists
          : { artist: { album: [{ id: `album-${params?.id}`, name: `Album ${params?.id}`, songCount: 1 }] } },
    }),
  };
});

const WORDS = { whole: "album", part: "song" } as const;

describe("deleteQuestion", () => {
  it("names what goes", () => {
    const question = deleteQuestion(WORDS, new Map([["1", "First"]]), new Map([["2", "Second"]]));
    expect(question).toContain("1 album and 1 song?");
    expect(question).toContain("• First\n• Second");
  });

  it("shortens a long selection", () => {
    const many = new Map(Array.from({ length: 14 }, (_, n) => [String(n), `Album ${n}`]));
    const question = deleteQuestion(WORDS, many, new Map());
    expect(question).toContain("• Album 9\n… and 4 more");
    expect(question).not.toContain("Album 10");
  });
});

describe("DeleteTab", () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    act(() => root.render(<DeleteTab />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const choose = (id: string) =>
    act(() => {
      const select = container.querySelector("select")!;
      select.value = id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  const click = (selector: string) => act(async () => container.querySelector<HTMLElement>(selector)!.click());

  it("forgets the ticks of an artist no longer shown", async () => {
    choose("a");
    await click("input[type=checkbox]");
    expect(container.querySelector(".button--danger")!.textContent).toContain("1 album");

    choose("b");
    expect(container.querySelector<HTMLButtonElement>(".button--danger")!.disabled).toBe(true);

    await click("input[type=checkbox]");
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    deleteMusic.mockResolvedValue({ songs: 1, filesDeleted: 1, filesAlreadyGone: 0, foldersRemoved: [] });
    await click(".button--danger");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("• Album b"));
    expect(deleteMusic).toHaveBeenCalledWith(["album-b"], []);
  });
});
