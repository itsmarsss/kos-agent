// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type GoogleInfo } from "./api.js";
import { GooglePanel } from "./GooglePanel.js";

const URL = "https://accounts.google.com/o/oauth2/auth?client_id=1&state=s";
const SIGNED_OUT: GoogleInfo = {
  client: { id: "1.apps.googleusercontent.com" },
  account: null,
  email: "me@example.com",
  settings: { on: true, changes: false, send: false },
  missing: [],
  signingIn: false,
  jail: "kos",
  redirectUri: "http://localhost:4327/oauth2callback",
  server: null,
};

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the Google sign-in in Settings", () => {
  it("says the server is starting, then opens Google's address once it arrives and keeps the link", async () => {
    const google = vi.spyOn(api, "google").mockResolvedValue(SIGNED_OUT);
    vi.spyOn(api, "googleSignIn").mockResolvedValue({ ...SIGNED_OUT, signingIn: true });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<GooglePanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with Google" }));
    expect(await screen.findByText(/Starting the Google server/)).toBeTruthy();
    expect(open).not.toHaveBeenCalled();

    google.mockResolvedValue({ ...SIGNED_OUT, signingIn: true, signInUrl: URL });
    await act(() => vi.advanceTimersByTimeAsync(2500));
    const link = await screen.findByRole("link", { name: "Open the Google sign-in" });
    expect(link.getAttribute("href")).toBe(URL);
    expect(open).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith(URL, "_blank", "noopener,noreferrer");
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(open).toHaveBeenCalledOnce();
  });

  it("shows a sign-in another surface started, without opening it, and cancels it", async () => {
    vi.spyOn(api, "google").mockResolvedValue({ ...SIGNED_OUT, signingIn: true, signInUrl: URL });
    const cancel = vi.spyOn(api, "cancelGoogleSignIn").mockResolvedValue({ ...SIGNED_OUT, cancelled: false });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<GooglePanel />);
    expect((await screen.findByRole("link", { name: "Open the Google sign-in" })).getAttribute("href")).toBe(URL);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "Open the Google sign-in" })).toBeNull());
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("forgets to open after a sign-in that failed to begin", async () => {
    const google = vi.spyOn(api, "google").mockResolvedValue(SIGNED_OUT);
    vi.spyOn(api, "googleSignIn").mockRejectedValue(new Error("a Google sign-in is already waiting; cancel it to start over"));
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<GooglePanel />);
    const button = await screen.findByRole("button", { name: "Sign in with Google" });
    // Another surface's sign-in, found on the reload after the failure: shown, not opened.
    google.mockResolvedValue({ ...SIGNED_OUT, signingIn: true, signInUrl: URL });
    fireEvent.click(button);
    expect(await screen.findByText(/already waiting/)).toBeTruthy();
    await screen.findByRole("link", { name: "Open the Google sign-in" });
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(open).not.toHaveBeenCalled();
  });

  it("never links or opens an address that is not Google's sign-in page", async () => {
    const google = vi.spyOn(api, "google").mockResolvedValue(SIGNED_OUT);
    vi.spyOn(api, "googleSignIn").mockResolvedValue({ ...SIGNED_OUT, signingIn: true });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<GooglePanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with Google" }));
    google.mockResolvedValue({ ...SIGNED_OUT, signingIn: true, signInUrl: "javascript:alert(1)" });
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(screen.queryByRole("link", { name: "Open the Google sign-in" })).toBeNull();
    expect(screen.getByText(/Starting the Google server/)).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
  });
});
