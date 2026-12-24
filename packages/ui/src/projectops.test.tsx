// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { clearToasts, ToastHost } from "@kos/kit";
import { afterEach, beforeAll, describe, expect, it, vi, type MockInstance } from "vitest";

import { api, type Project } from "./api.js";
import { useProjectOps } from "./projectops.js";

/**
 * What the owner does to a project, the same from the Projects list and from
 * its own page: save an edit, only what changed, and set its status, which
 * acts at once and can be undone.
 */

beforeAll(() => {
  window.matchMedia ??= (() => ({ addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  clearToasts();
  vi.restoreAllMocks();
});

const GARDEN: Project = { slug: "garden", name: "Garden", type: "tracker", status: "active", lastTouchedAt: 0 };

function ops(): { onChanged: ReturnType<typeof vi.fn<() => void>>; result: { current: ReturnType<typeof useProjectOps> }; update: MockInstance<typeof api.updateProject>; colour: MockInstance<typeof api.setProjectColour>; status: MockInstance<typeof api.setProjectStatus> } {
  const update = vi.spyOn(api, "updateProject").mockResolvedValue(GARDEN);
  const colour = vi.spyOn(api, "setProjectColour").mockResolvedValue(GARDEN);
  const status = vi.spyOn(api, "setProjectStatus").mockResolvedValue(GARDEN as never);
  const onChanged = vi.fn<() => void>();
  const { result } = renderHook(() => useProjectOps(onChanged));
  return { onChanged, result, update, colour, status };
}

describe("saving a project's edit", () => {
  it("writes its words in one call and leaves the colour alone when it did not change", async () => {
    const { result, update, colour, onChanged } = ops();
    await act(() => result.current.save("garden", { name: "Kitchen garden", description: null }));
    expect(update).toHaveBeenCalledWith("garden", { name: "Kitchen garden", description: null });
    expect(colour).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("writes a colour alone, null to let the name decide, without touching the words", async () => {
    const { result, update, colour, onChanged } = ops();
    await act(() => result.current.save("garden", { colour: "#aa3366" }));
    expect(colour).toHaveBeenLastCalledWith("garden", "#aa3366");
    await act(() => result.current.save("garden", { colour: null }));
    expect(colour).toHaveBeenLastCalledWith("garden", null);
    expect(update).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it("writes both when both changed, the kind among the words", async () => {
    const { result, update, colour } = ops();
    await act(() => result.current.save("garden", { type: "log", colour: "#3366aa" }));
    expect(update).toHaveBeenCalledWith("garden", { type: "log" });
    expect(colour).toHaveBeenCalledWith("garden", "#3366aa");
  });

  it("hands a refusal back to the form that asked, reads the lists again all the same, and is no longer busy", async () => {
    const { result, update, onChanged } = ops();
    update.mockRejectedValue(new Error("That name is taken."));
    await act(async () => {
      await expect(result.current.save("garden", { name: "Bakery" })).rejects.toThrow("That name is taken.");
    });
    // A save that half failed has still written its first half: the page is never left showing it unsaved.
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(result.current.busy).toBe(false);
  });
});

describe("setting a project's status", () => {
  it("writes it at once and says so, with an Undo that writes the old one back", async () => {
    render(<ToastHost />);
    const { result, status, onChanged } = ops();
    await act(() => result.current.setStatus(GARDEN, "archived"));
    expect(status).toHaveBeenCalledWith("garden", "archived");
    expect(onChanged).toHaveBeenCalledOnce();
    expect(await screen.findByText("Garden is archived")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(status).toHaveBeenLastCalledWith("garden", "active"));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    // The undo is said too, and is not itself undone.
    expect(await screen.findByText("Garden is active")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).toBeNull());
  });

  it("writes nothing when it is the status the project already has", async () => {
    const { result, status, onChanged } = ops();
    await act(() => result.current.setStatus(GARDEN, "active"));
    expect(status).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("says a refusal itself, reading nothing again", async () => {
    render(<ToastHost />);
    const { result, status, onChanged } = ops();
    status.mockRejectedValue(new Error("The store is locked"));
    await act(() => result.current.setStatus(GARDEN, "dormant"));
    expect(await screen.findByText("The store is locked")).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
    expect(result.current.busy).toBe(false);
  });
});
