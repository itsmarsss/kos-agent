// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "./api.js";
import { FileBody, FilePreview } from "./FilePreview.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/**
 * The popup shows the file for what it is, says where it sits among its
 * neighbours, and answers the keyboard: arrows step, Escape closes.
 */
describe("the file preview", () => {
  const siblings = ["projects/garden/a.md", "projects/garden/b.txt", "projects/garden/c.txt"];

  function open(path: string) {
    vi.spyOn(api, "file").mockImplementation(async (p: string) => ({
      path: p,
      size: 12,
      modifiedAt: Date.now() - 60_000,
      text: p.endsWith(".md") ? "# Plan\n\nTiles first." : "plain words",
      language: p.endsWith(".md") ? "markdown" : "text",
    }));
    const onStep = vi.fn();
    const onClose = vi.fn();
    render(<FilePreview path={path} siblings={siblings} onStep={onStep} onClose={onClose} actions={<button type="button">Download</button>} />);
    return { onStep, onClose };
  }

  it("renders markdown as a page and counts its place in the folder", async () => {
    open(siblings[0]!);
    expect(await screen.findByRole("heading", { name: "Plan" })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "a.md" })).toBeTruthy();
    expect(screen.getByText("1 of 3")).toBeTruthy();
    expect(screen.getByText("Download")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Previous file" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("steps with the arrows and the arrow keys, and closes on Escape", async () => {
    const h = open(siblings[1]!);
    expect(await screen.findByText("plain words")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next file" }));
    expect(h.onStep).toHaveBeenCalledWith(siblings[2]);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(h.onStep).toHaveBeenCalledWith(siblings[0]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(h.onClose).toHaveBeenCalled();
  });

  it("frames a PDF in the browser's viewer", () => {
    const { container, unmount } = render(<FileBody file={{ path: "docs/paper.pdf", size: 9, modifiedAt: 0, omitted: "binary", language: "" }} />);
    const frame = container.querySelector("iframe.preview-frame") as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe("/api/file/view/paper.pdf?path=docs%2Fpaper.pdf");
    expect(frame.title).toBe("paper.pdf");
    unmount();
  });

  it("draws an Office document as itself, in a frame that runs and loads nothing", async () => {
    vi.spyOn(api, "officeView").mockResolvedValue({ kind: "doc", format: "docx", html: "<p>Resume of Kenny</p>", notes: ["Pictures linked from outside the document are not loaded."] });
    const { container } = render(<FileBody file={{ path: "cv.docx", size: 9, modifiedAt: 0, text: "Resume of Kenny", language: "", extracted: "docx, 1 paragraph" }} />);
    await screen.findByText("Pictures linked from outside the document are not loaded.");
    const frame = container.querySelector("iframe.office-doc") as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toContain("default-src 'none'");
    expect(frame.getAttribute("srcdoc")).toContain("<p>Resume of Kenny</p>");
  });

  it("draws another theme's document in a frame of its own, which sent on would be an entry in the browser's history", async () => {
    vi.spyOn(api, "officeView").mockResolvedValue({ kind: "doc", format: "docx", html: "<p>Resume of Kenny</p>", notes: [] });
    const { container } = render(<FileBody file={{ path: "cv.docx", size: 9, modifiedAt: 0, text: "Resume of Kenny", language: "", extracted: "docx, 1 paragraph" }} />);
    const first = await waitFor(() => container.querySelector("iframe.office-doc") ?? Promise.reject(new Error("no document yet")));
    document.documentElement.style.setProperty("--bg", "#123456");
    act(() => void (document.documentElement.dataset["theme"] = "light"));
    try {
      await waitFor(() => expect(container.querySelector("iframe.office-doc")!.getAttribute("srcdoc")).toContain("#123456"));
      expect(container.querySelector("iframe.office-doc")).not.toBe(first);
    } finally {
      document.documentElement.style.removeProperty("--bg");
      delete document.documentElement.dataset["theme"];
    }
  });

  it("says what happens to an attachment once, for a moment, and never again", () => {
    vi.useFakeTimers();
    try {
      localStorage.removeItem("kos.hint.attached");
      const view = () => render(<FilePreview path="attached:0:a.zip" locals={{ "attached:0:a.zip": { name: "a.zip" } }} onClose={() => {}} />);
      const first = view();
      expect(screen.getByText("Kept in the workspace once sent.")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(2100);
      });
      expect(screen.queryByText("Kept in the workspace once sent.")).toBeNull();
      first.unmount();
      view();
      expect(screen.queryByText("Kept in the workspace once sent.")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a file that is not on disk under its own key, and steps among keys", () => {
    const file = vi.spyOn(api, "file");
    const onStep = vi.fn();
    const keys = ["attached:0:a.txt", "uploads/b.md"];
    render(
      <FilePreview path="attached:0:a.txt" siblings={keys} locals={{ "attached:0:a.txt": { name: "a.txt", text: "only here" } }} onStep={onStep} onClose={() => {}} />,
    );
    expect(screen.getByRole("dialog", { name: "a.txt" })).toBeTruthy();
    expect(screen.getByText("only here")).toBeTruthy();
    expect(screen.getByText("1 of 2")).toBeTruthy();
    expect(file).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Next file"));
    expect(onStep).toHaveBeenCalledWith("uploads/b.md");
  });

  it("offers Raw for a document, shows the words, and comes back to the file", async () => {
    vi.spyOn(api, "file").mockResolvedValue({ path: "docs/paper.pdf", size: 9, modifiedAt: 0, omitted: "binary", language: "" });
    const text = vi.spyOn(api, "fileText").mockResolvedValue({ path: "docs/paper.pdf", text: "the words", extracted: "pdf, 2 pages" });
    render(<FilePreview path="docs/paper.pdf" onClose={() => {}} />);
    await waitFor(() => {
      if (!document.querySelector("iframe.preview-frame")) throw new Error("no viewer yet");
    });
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(await screen.findByText("the words")).toBeTruthy();
    expect(text).toHaveBeenCalledWith("docs/paper.pdf");
    expect(document.querySelector("iframe.preview-frame")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "File" }));
    expect(document.querySelector("iframe.preview-frame")).toBeTruthy();
    // A plain text file has no other view.
    cleanup();
    vi.spyOn(api, "file").mockResolvedValue({ path: "notes.txt", size: 9, modifiedAt: 0, text: "plain", language: "text" });
    render(<FilePreview path="notes.txt" onClose={() => {}} />);
    expect(await screen.findByText("plain")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Raw" })).toBeNull();
  });

  it("draws an SVG as a picture that runs nothing, and lays JSON out, each with its text under Raw", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle r="4"/></svg>';
    vi.spyOn(api, "file").mockResolvedValue({ path: "art/logo.svg", size: svg.length, modifiedAt: 0, text: svg, language: "xml" });
    render(<FilePreview path="art/logo.svg" onClose={() => {}} />);
    const img = await screen.findByRole("img", { name: "logo.svg" });
    expect(img.getAttribute("src")).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(document.querySelector(".preview-pre")?.textContent).toBe(svg);
    cleanup();
    vi.spyOn(api, "file").mockResolvedValue({ path: "config.json", size: 13, modifiedAt: 0, text: '{"a":1,"b":[2]}', language: "json" });
    render(<FilePreview path="config.json" onClose={() => {}} />);
    await waitFor(() => expect(document.querySelector(".preview-pre")?.textContent).toBe('{\n  "a": 1,\n  "b": [\n    2\n  ]\n}'));
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(document.querySelector(".preview-pre")?.textContent).toBe('{"a":1,"b":[2]}');
  });

  it("says a file that is not there in words, never the host's path or ENOENT", async () => {
    vi.spyOn(api, "file").mockRejectedValue(new Error("ENOENT: no such file or directory, open '/Users/me/kos-workspace/notes/missing-file.md'"));
    render(<FilePreview path="notes/missing-file.md" siblings={[]} onStep={() => {}} onClose={() => {}} />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("There is no file or folder called “missing-file.md”.");
  });

  it("shows nothing when no file is open", () => {
    render(<FilePreview path={null} onClose={() => {}} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
