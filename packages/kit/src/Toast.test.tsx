// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ANNOUNCE_GAP_MS, Announcer } from "./Announcer.js";
import { clearToasts, toast, TOAST_ACTION_MS, toastDuration, TOAST_MS, ToastHost, toastWords } from "./Toast.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => clearToasts());
  cleanup();
  vi.useRealTimers();
});

const titles = (): string[] => [...document.querySelectorAll(".kos-toast-title")].map((n) => n.firstChild?.textContent ?? "");
const variants = (): string[] => [...document.querySelectorAll(".kos-toast")].map((n) => n.className.replace(/.*kos-toast--/, ""));

describe("how long a toast stays", () => {
  it("goes soon when it says something was done, and stays longer when something went wrong", () => {
    expect(toastDuration("success")).toBe(TOAST_MS.success);
    expect(toastDuration("error")).toBeGreaterThan(toastDuration("success")!);
    expect(toastDuration("warning")).toBeGreaterThan(toastDuration("info")!);
  });

  it("gives a toast with a button time to reach it, and keeps an error with one until it is answered", () => {
    const action = { label: "Undo", run: () => undefined };
    expect(toastDuration("success", { action })).toBe(TOAST_ACTION_MS);
    expect(toastDuration("error", { action })).toBeNull();
    expect(toastDuration("progress")).toBeNull();
    expect(toastDuration("info", { duration: 1_000 })).toBe(1_000);
  });

  it("goes by itself after its time", () => {
    render(<ToastHost />);
    act(() => void toast.success("Saved"));
    act(() => vi.advanceTimersByTime(TOAST_MS.success - 1));
    expect(titles()).toEqual(["Saved"]);
    act(() => vi.advanceTimersByTime(1));
    expect(titles()).toEqual([]);
  });

  it("holds while the pointer is on it, and gets what was left of its time once let go", () => {
    render(<ToastHost />);
    act(() => void toast.success("Saved"));
    act(() => vi.advanceTimersByTime(1_000));
    fireEvent.pointerEnter(document.querySelector(".kos-toasts")!, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(60_000));
    expect(titles()).toEqual(["Saved"]);
    fireEvent.pointerLeave(document.querySelector(".kos-toasts")!, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(TOAST_MS.success - 1_001));
    expect(titles()).toEqual(["Saved"]);
    act(() => vi.advanceTimersByTime(1));
    expect(titles()).toEqual([]);
  });

  it("holds while the focus is in it", () => {
    render(<ToastHost />);
    act(() => void toast.success("Archived “Groceries”", { action: { label: "Undo", run: () => undefined } }));
    act(() => screen.getByRole("button", { name: "Undo" }).focus());
    act(() => vi.advanceTimersByTime(60_000));
    expect(titles()).toEqual(["Archived “Groceries”"]);
  });
});

describe("the same toast twice", () => {
  it("is one toast with a count, its time started again", () => {
    render(<ToastHost />);
    act(() => void toast.error("Could not save"));
    act(() => vi.advanceTimersByTime(TOAST_MS.error - 100));
    act(() => void toast.error("Could not save"));
    expect(titles()).toEqual(["Could not save"]);
    expect(document.querySelector(".kos-toast-count")?.textContent).toBe("2");
    act(() => vi.advanceTimersByTime(200));
    expect(titles()).toEqual(["Could not save"]);
  });

  it("is two toasts when the variant or the words differ", () => {
    render(<ToastHost />);
    act(() => {
      toast.success("Approved #1");
      toast.info("Denied #2");
    });
    expect(titles()).toEqual(["Denied #2", "Approved #1"]);
  });
});

describe("the stack", () => {
  it("shows three at most, newest first, and the rest wait their turn", () => {
    render(<ToastHost />);
    act(() => {
      toast.success("One");
      toast.success("Two");
      toast.success("Three");
      toast.success("Four");
    });
    expect(titles()).toEqual(["Three", "Two", "One"]);
    act(() => vi.advanceTimersByTime(TOAST_MS.success));
    // The first three went together; the fourth's time starts only once it shows.
    expect(titles()).toEqual(["Four"]);
    act(() => vi.advanceTimersByTime(TOAST_MS.success - 1));
    expect(titles()).toEqual(["Four"]);
  });

  it("is tabbed through in the order it is seen", () => {
    render(<ToastHost />);
    act(() => {
      toast.success("Archived “Groceries”", { action: { label: "Undo", run: () => undefined } });
      toast("Copied");
    });
    const buttons = [...document.querySelectorAll(".kos-toasts button")].map((b) => b.textContent || b.getAttribute("aria-label"));
    expect(buttons).toEqual(["Dismiss", "Undo", "Dismiss"]);
  });

  it("draws each variant with its own class and mark", () => {
    render(<ToastHost />);
    act(() => {
      toast.success("A");
      toast.error("B");
      toast.warning("C");
    });
    expect(variants()).toEqual(["warning", "error", "success"]);
    act(() => clearToasts());
    act(() => {
      toast.info("D");
      toast("E");
      toast.progress("F");
    });
    expect(variants()).toEqual(["progress", "neutral", "info"]);
    expect(document.querySelectorAll(".kos-toast-mark svg")).toHaveLength(3);
  });
});

describe("a toast's buttons", () => {
  it("runs its action once and goes", () => {
    const undo = vi.fn();
    render(<ToastHost />);
    act(() => void toast.success("Moved a.md to the Trash", { action: { label: "Undo", run: undo } }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledOnce();
    expect(titles()).toEqual([]);
  });

  it("tells its owner when it is dismissed, never when it times out", () => {
    const gone = vi.fn();
    render(<ToastHost />);
    act(() => void toast.info("Halted", { onDismiss: gone }));
    act(() => vi.advanceTimersByTime(TOAST_MS.info));
    expect(gone).not.toHaveBeenCalled();
    act(() => void toast.info("Halted", { onDismiss: gone }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(gone).toHaveBeenCalledOnce();
  });

  it("is put away with Escape, and gives the focus back to where it came from", () => {
    render(
      <>
        <button type="button">The list</button>
        <ToastHost />
      </>,
    );
    act(() => void toast.success("Moved a.md to the Trash", { action: { label: "Undo", run: () => undefined } }));
    const list = screen.getByRole("button", { name: "The list" });
    list.focus();
    fireEvent.keyDown(document, { key: "F8" });
    expect(document.activeElement?.textContent).toBe("Undo");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(titles()).toEqual([]);
    expect(document.activeElement).toBe(list);
  });

  it("links to a place in the app", () => {
    render(<ToastHost />);
    act(() => void toast.success("Saved notes.md", { link: { label: "Open", href: "#/files/notes.md" } }));
    expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("#/files/notes.md");
  });
});

describe("a progress toast", () => {
  it("stays until it is told how it went", () => {
    render(<ToastHost />);
    let h = toast.progress("Exporting");
    act(() => void (h = toast.progress("Exporting")));
    // Never counted: each progress is its own.
    expect(titles()).toEqual(["Exporting", "Exporting"]);
    act(() => vi.advanceTimersByTime(600_000));
    expect(titles()).toHaveLength(2);
    act(() => h.update("success", "Exported"));
    expect(variants()[0]).toBe("success");
    act(() => vi.advanceTimersByTime(TOAST_MS.success));
    expect(titles()).toEqual(["Exporting"]);
  });

  it("becomes the promise's success", async () => {
    render(<ToastHost />);
    let done!: (v: string) => void;
    const work = new Promise<string>((r) => (done = r));
    act(() => void toast.promise(work, { pending: "Exporting “Q4 brief” as PDF", success: (name) => `Exported ${name}` }));
    expect(variants()).toEqual(["progress"]);
    await act(async () => {
      done("Q4 brief");
      await work;
    });
    expect(titles()).toEqual(["Exported Q4 brief"]);
    expect(variants()).toEqual(["success"]);
  });

  it("becomes the promise's error, the failure's words under its title", async () => {
    render(<ToastHost />);
    const work = Promise.reject(new Error("the server is not reachable"));
    act(() => void toast.promise(work, { pending: "Exporting", success: "Exported", error: "Could not export “Q4 brief”" }).catch(() => undefined));
    await act(async () => {
      await work.catch(() => undefined);
    });
    expect(titles()).toEqual(["Could not export “Q4 brief”"]);
    expect(variants()).toEqual(["error"]);
    expect(document.querySelector(".kos-toast-desc")?.textContent).toBe("The server is not reachable");
  });
});

describe("a toast's words", () => {
  it("says a reference as a reader would, never as its token", () => {
    expect(toastWords("Approved @approval:2. Fetch a web address: running now.")).toBe("Approved #2. Fetch a web address: running now.");
    expect(toastWords("Moved to @project:[Home lab]")).toBe("Moved to Home lab");
    expect(toastWords("Saved @file:uploads/a%20b.pdf")).toBe("Saved uploads/a b.pdf");
  });

  it("drops the full stop of a one-line title, and keeps a stop between sentences", () => {
    render(<ToastHost />);
    act(() => {
      toast.success("Key changed.");
      toast.warning("Approved #1. The chat could not carry on.");
    });
    expect(titles()).toEqual(["Approved #1. The chat could not carry on.", "Key changed"]);
  });

  it("says an error in the owner's words, whatever was thrown", () => {
    render(<ToastHost />);
    act(() => void toast.error(new Error("Error: could not reach KOS")));
    expect(titles()[0]).not.toMatch(/^Error:/);
  });
});

describe("a toast heard", () => {
  it("is said through the announcer, an error at once, the note itself no live region", () => {
    render(
      <>
        <Announcer />
        <ToastHost />
      </>,
    );
    act(() => void toast.success("Approved @approval:2"));
    act(() => vi.advanceTimersByTime(ANNOUNCE_GAP_MS));
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe("Approved #2");
    act(() => void toast.error("Could not save", { action: { label: "Retry", run: () => undefined } }));
    act(() => vi.advanceTimersByTime(ANNOUNCE_GAP_MS));
    expect(document.querySelector('[aria-live="assertive"]')?.textContent).toBe("Could not save. Retry: press F8");
    expect(document.querySelector(".kos-toast[role], .kos-toast [aria-live]")).toBeNull();
  });
});
