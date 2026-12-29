// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { clearToasts, ToastHost } from "@kos/kit";

import { FieldError } from "./api.js";
import { NewProjectDialog } from "./NewProjectDialog.js";

beforeAll(() => {
  window.matchMedia ??= (() => ({ addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  act(() => clearToasts());
  cleanup();
});

function show(onCreate = vi.fn().mockResolvedValue({ name: "Garden", slug: "garden" })): { onCreate: typeof onCreate; name: HTMLInputElement; create: HTMLButtonElement } {
  render(<NewProjectDialog open onClose={() => undefined} onCreate={onCreate} taken={["Home lab"]} />);
  return { onCreate, name: screen.getByPlaceholderText("Reading log") as HTMLInputElement, create: screen.getByRole("button", { name: "Create" }) as HTMLButtonElement };
}

describe("New project", () => {
  it("says a taken name on the field as it is typed, and holds Create", () => {
    const { name, create } = show();
    fireEvent.change(name, { target: { value: "home LAB" } });
    expect(screen.getByRole("alert").textContent).toBe("There is already a project called “Home lab”. Pick another name.");
    expect(create.disabled).toBe(true);
    fireEvent.change(name, { target: { value: "Garden" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(create.disabled).toBe(false);
  });

  it("says a name too long with the limit, and says nothing of a fresh empty form", () => {
    const { name, create } = show();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(create.disabled).toBe(true);
    fireEvent.change(name, { target: { value: "a".repeat(81) } });
    expect(screen.getByRole("alert").textContent).toBe("Keep it to 80 characters; this is 81.");
    expect(screen.getByText("81 of 80 characters")).toBeTruthy();
  });

  it("submits on Enter in the name", async () => {
    const { name, onCreate } = show();
    fireEvent.change(name, { target: { value: "Garden" } });
    fireEvent.submit(name.form!);
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith({ name: "Garden", type: "project" }));
  });

  it("puts the server's refusal of the name on the field, not at the foot", async () => {
    const onCreate = vi.fn().mockRejectedValue(new FieldError("There is already a project called “Garden”. Pick another name.", "name", "taken"));
    const { name, create } = show(onCreate);
    fireEvent.change(name, { target: { value: "Garden" } });
    fireEvent.click(create);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("already a project called “Garden”"));
    expect(document.querySelector(".ops-alert")).toBeNull();
    expect(create.disabled).toBe(true);
  });

  describe("shut while it is being made", () => {
    /** The form over a page, its Create pressed and not yet answered. */
    function making(): { made: () => void; failed: () => void; shut: () => void } {
      window.location.hash = "#/chats/primary%3Aowner";
      let made: (at: { name: string; slug: string }) => void = () => undefined;
      let failed: (why: Error) => void = () => undefined;
      const onCreate = vi.fn(() => new Promise<{ name: string; slug: string }>((yes, no) => ([made, failed] = [yes, no])));
      function Page(): ReactElement {
        const [open, setOpen] = useState(true);
        return (
          <>
            <NewProjectDialog open={open} onClose={() => setOpen(false)} onCreate={onCreate} />
            <button type="button" onClick={() => setOpen(true)}>
              Again
            </button>
            <ToastHost />
          </>
        );
      }
      render(<Page />);
      fireEvent.change(screen.getByPlaceholderText("Reading log"), { target: { value: "Garden" } });
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      return { made: () => made({ name: "Garden", slug: "garden" }), failed: () => failed(new Error("The disk is full.")), shut: () => fireEvent.click(screen.getByRole("button", { name: "Close" })) };
    }

    it("leaves the owner where they are, with the way to the project", async () => {
      const { made, shut } = making();
      shut();
      made();
      expect((await screen.findByRole("link", { name: "Open" })).getAttribute("href")).toBe("#/project/garden");
      expect(screen.getByText("Made Garden", { selector: ".kos-toast-title" })).toBeTruthy();
      await act(async () => new Promise((r) => setTimeout(r, 500)));
      expect(window.location.hash).toBe("#/chats/primary%3Aowner");
    });

    it("says it was not made, with no form left to say it in", async () => {
      const { failed, shut } = making();
      shut();
      failed();
      expect(await screen.findByText("Could not make “Garden”", { selector: ".kos-toast-title" })).toBeTruthy();
    });

    it("is a fresh form when opened again, and one made late takes nothing typed in it", async () => {
      const { made, shut } = making();
      shut();
      fireEvent.click(screen.getByRole("button", { name: "Again" }));
      const name = (await screen.findAllByPlaceholderText<HTMLInputElement>("Reading log")).at(-1)!;
      expect(name.value).toBe("");
      fireEvent.change(name, { target: { value: "Taxes" } });
      const create = screen.getByRole<HTMLButtonElement>("button", { name: "Create" });
      expect(create.disabled).toBe(false);
      made();
      expect(await screen.findByText("Made Garden", { selector: ".kos-toast-title" })).toBeTruthy();
      expect([name.value, create.disabled, window.location.hash]).toEqual(["Taxes", false, "#/chats/primary%3Aowner"]);
    });

    it("opens the project when it was not shut", async () => {
      const { made } = making();
      made();
      await waitFor(() => expect(window.location.hash).toBe("#/project/garden"));
      expect(screen.queryByRole("link", { name: "Open" })).toBeNull();
    });
  });
});
