import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ListenBrainzSection } from "./ListenBrainzSection";

const getListenBrainz = vi.hoisted(() => vi.fn());
const setListenBrainz = vi.hoisted(() => vi.fn());

vi.mock("../../api/native", () => ({ api: { getListenBrainz, setListenBrainz } }));

const CONNECTED = { username: "listener", report: true, pending: 0, error: null };

describe("ListenBrainzSection", () => {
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

  const show = async (account: object) => {
    getListenBrainz.mockResolvedValue(account);
    await act(async () => root.render(<ListenBrainzSection />));
  };
  const checkbox = () => container.querySelector<HTMLInputElement>('input[type="checkbox"]');

  it("offers to report only once connected", async () => {
    await show({ username: null, report: false, pending: 0, error: null });
    expect(checkbox()).toBeNull();
    expect(container.textContent).toContain("It is public there");
  });

  it("turns reporting off", async () => {
    await show({ ...CONNECTED, pending: 2 });
    expect(container.textContent).toContain("2 listens waiting to be sent.");
    setListenBrainz.mockResolvedValue({ ...CONNECTED, report: false });
    await act(async () => checkbox()?.click());
    expect(setListenBrainz).toHaveBeenCalledWith({ report: false });
    expect(checkbox()?.checked).toBe(false);
    expect(container.textContent).toContain("no longer reported");
  });

  it("says when the token does not work any more", async () => {
    await show({ ...CONNECTED, error: "ListenBrainz refused this token" });
    expect(container.querySelector(".text-warning")?.textContent).toContain("ListenBrainz refused this token.");
  });
});
