// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScreenCard } from "./ScreenCard.js";
import { onRecorded, recorded, startScreenRecorder, startScreenRecorderQuietly } from "./screenrecorder.js";

/** A frame is run at once, so a change is read as it is made. */
beforeEach(() => {
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => (cb(0), 1));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
});

/** The browser's clipboard for a test: one that takes the text, one that refuses, or none. */
const clipboard = (value: { writeText: (text: string) => Promise<void> } | undefined): void => void Object.defineProperty(navigator, "clipboard", { configurable: true, value });

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "clipboard");
  document.documentElement.removeAttribute("style");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const widen = (width: number): void => {
  vi.stubGlobal("innerWidth", width);
  window.dispatchEvent(new Event("resize"));
};
const valueOf = (label: string): string | undefined => recorded().rows.find((row) => row.label === label)?.value;

describe("the screen recorder", () => {
  it("holds the steady rows from its start, and logs a change with the page it happened on", () => {
    const heard = vi.fn();
    const unhear = onRecorded(heard);
    const stop = startScreenRecorder(window, () => "chats");
    expect(valueOf("Window")).toBe(`${window.innerWidth} × ${window.innerHeight}`);
    // Where things stand at the start is no change.
    expect(recorded().log).toEqual([]);
    const was = window.innerWidth;
    widen(was + 100);
    expect(heard).toHaveBeenCalled();
    expect(recorded().log).toHaveLength(1);
    expect(recorded().log[0]).toMatchObject({ route: "chats", context: "scrollY 0", changes: [{ label: "Window", from: `${was} × ${window.innerHeight}`, to: `${was + 100} × ${window.innerHeight}` }] });
    unhear();
    stop();
  });

  it("logs nothing for a scroll or a tap into a field, and nothing when nothing changed", () => {
    const stop = startScreenRecorder(window, () => "chats");
    const before = recorded();
    window.dispatchEvent(new Event("scroll"));
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    field.blur();
    field.remove();
    window.dispatchEvent(new Event("resize"));
    expect(recorded()).toBe(before);
    stop();
  });

  it("says on an entry that a field was being typed into", () => {
    const stop = startScreenRecorder(window, () => "chats");
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    widen(window.innerWidth + 10);
    expect(recorded().log.map((e) => e.context)).toEqual(["scrollY 0, editing"]);
    expect(recorded().log[0]!.changes.map((c) => c.label)).toEqual(["Window"]);
    field.remove();
    stop();
  });

  it("started quietly, never throws and leaves nothing half started where the browser cannot be read", () => {
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation(() => {
      throw new Error("no styles here");
    });
    expect(() => startScreenRecorder(window, () => "chats")).toThrow("no styles here");
    expect(() => startScreenRecorderQuietly(window)).not.toThrow();
    expect(document.querySelector("[data-screen-probe]")).toBeNull();
    expect(recorded()).toEqual({ rows: [], log: [] });
    // And it starts as ever once it can.
    styles.mockRestore();
    const stop = startScreenRecorder(window, () => "chats");
    expect(document.querySelectorAll("[data-screen-probe]")).toHaveLength(1);
    stop();
    expect(document.querySelector("[data-screen-probe]")).toBeNull();
  });

  it("is one recorder however many hold it, gone with its probe and its log when the last lets go", () => {
    const first = startScreenRecorder(window, () => "chats");
    const second = startScreenRecorder(window, () => "settings");
    expect(document.querySelectorAll("[data-screen-probe]")).toHaveLength(1);
    widen(window.innerWidth + 10);
    expect(recorded().log.map((e) => e.route)).toEqual(["chats"]);
    first();
    first();
    expect(document.querySelectorAll("[data-screen-probe]")).toHaveLength(1);
    expect(recorded().log).toHaveLength(1);
    second();
    expect(document.querySelector("[data-screen-probe]")).toBeNull();
    expect(recorded()).toEqual({ rows: [], log: [] });
    widen(window.innerWidth + 10);
    expect(recorded().log).toEqual([]);
  });
});

describe("ScreenCard", () => {
  const row = (label: string): string | null | undefined => document.querySelector(`.setting-row[data-field="${label}"] .setting-value`)?.textContent;

  it("shows the recorder's rows, what a scroll moves and a change made before it was opened", () => {
    const stop = startScreenRecorder(window, () => "chats");
    const was = window.innerWidth;
    widen(was + 50);
    render(<ScreenCard />);
    expect(row("Window")).toBe(`${was + 50} × ${window.innerHeight}`);
    expect(row("scrollY / scrollTop")).toBe("0 / 0");
    expect(row("User agent")).toMatch(/…$|^.{1,28}$/);
    expect(row("Changes")).toBe("1");
    expect(document.querySelector("[data-screen-change]")?.textContent).toContain(`chats: Window ${was} × ${window.innerHeight} → ${was + 50} × ${window.innerHeight}`);
    stop();
  });

  it("follows a scroll and the focus live without logging them", () => {
    render(<ScreenCard />);
    vi.stubGlobal("scrollY", 240);
    act(() => void window.dispatchEvent(new Event("scroll")));
    expect(row("scrollY / scrollTop")).toBe("240 / 0");
    expect(row("Editing")).toBe("No");
    const field = document.body.appendChild(document.createElement("input"));
    act(() => field.focus());
    expect(row("Editing")).toBe("Yes");
    field.remove();
    expect(row("Changes")).toBe("none");
  });

  it("starts the recorder where nothing has, and leaves nothing behind when it goes", () => {
    const off = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(<ScreenCard />);
    expect(document.querySelectorAll("[data-screen-probe]")).toHaveLength(1);
    expect(row("Window")).toBe(`${window.innerWidth} × ${window.innerHeight}`);
    unmount();
    expect(document.querySelector("[data-screen-probe]")).toBeNull();
    expect(off.mock.calls.map(([type]) => type)).toEqual(expect.arrayContaining(["scroll", "resize", "orientationchange", "pageshow"]));
    expect(recorded()).toEqual({ rows: [], log: [] });
  });

  it("copies every row and the log, and says so", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    render(<ScreenCard />);
    fireEvent.click(screen.getByRole("button", { name: "Copy the screen's figures" }));
    await screen.findByRole("button", { name: "Copied" });
    const text = writeText.mock.calls[0]![0] as string;
    expect(text.split("\n")[0]).toBe(`Window: ${window.innerWidth} × ${window.innerHeight}`);
    expect(text).toContain(`User agent: ${navigator.userAgent}`);
    expect(text.split("\n").at(-1)).toBe("Changes: none");
    expect(screen.queryByLabelText("The screen's figures")).toBeNull();
  });

  it("lays the text out to copy by hand where the browser has no clipboard", () => {
    clipboard(undefined);
    render(<ScreenCard />);
    fireEvent.click(screen.getByRole("button", { name: "Copy the screen's figures" }));
    const text = screen.getByLabelText<HTMLTextAreaElement>("The screen's figures");
    expect(text.readOnly).toBe(true);
    expect(text.value).toContain("Changes: none");
    expect([text.selectionStart, text.selectionEnd]).toEqual([0, text.value.length]);
  });

  it("says why and lays the text out when the clipboard refuses", async () => {
    clipboard({ writeText: vi.fn().mockRejectedValue(new Error("Write permission denied.")) });
    render(<ScreenCard />);
    fireEvent.click(screen.getByRole("button", { name: "Copy the screen's figures" }));
    expect((await screen.findByLabelText<HTMLTextAreaElement>("The screen's figures")).value).toContain("Window: ");
    expect(screen.getByRole("button", { name: "Copy the screen's figures" })).toBeTruthy();
  });
});
