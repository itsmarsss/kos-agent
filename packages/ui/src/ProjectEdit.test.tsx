// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { FieldError, type Project } from "./api.js";
import { changeOf, ProjectEdit, type ProjectChange } from "./ProjectEdit.js";

/**
 * A project's own words and look as one form. Nothing is written until
 * Save, and then only what changed.
 */

beforeAll(() => {
  window.matchMedia ??= (() => ({ addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const GARDEN: Project = { slug: "garden", name: "Garden", type: "tracker", status: "active", description: "What grows where.", lastTouchedAt: 0 };
const PAINTED: Project = { ...GARDEN, colour: "#aa3366" };
const TAKEN = ["Garden", "Bakery"];

describe("what Save would write", () => {
  const as = { name: "Garden", description: "What grows where.", type: "tracker", colour: null };

  it("is nothing while the form says what the project already does", () => {
    expect(changeOf(GARDEN, as)).toEqual({});
    // Spaces at the ends are not a change.
    expect(changeOf(GARDEN, { ...as, name: "  Garden ", description: " What grows where.  ", type: " tracker " })).toEqual({});
    // No description and an empty one are the same.
    expect(changeOf({ ...GARDEN, description: null }, { ...as, description: "   " })).toEqual({});
    expect(changeOf({ slug: "garden", name: "Garden", type: "tracker", status: "active", lastTouchedAt: 0 }, { ...as, description: "" })).toEqual({});
  });

  it("is only the fields that differ, trimmed", () => {
    expect(changeOf(GARDEN, { ...as, name: "  Kitchen garden " })).toEqual({ name: "Kitchen garden" });
    expect(changeOf(GARDEN, { ...as, description: " Beds and when to water them. " })).toEqual({ description: "Beds and when to water them." });
    expect(changeOf(GARDEN, { ...as, type: " log " })).toEqual({ type: "log" });
    expect(changeOf(GARDEN, { name: "Plot", description: "Rows.", type: "log", colour: "#3366aa" })).toEqual({ name: "Plot", description: "Rows.", type: "log", colour: "#3366aa" });
  });

  it("writes an emptied description as none, and never an emptied kind", () => {
    expect(changeOf(GARDEN, { ...as, description: "  " })).toEqual({ description: null });
    expect(changeOf(GARDEN, { ...as, type: "  " })).toEqual({});
  });

  it("writes a colour picked, and null to let the name decide again", () => {
    expect(changeOf(GARDEN, { ...as, colour: "#aa3366" })).toEqual({ colour: "#aa3366" });
    expect(changeOf(PAINTED, { ...as, colour: "#aa3366" })).toEqual({});
    expect(changeOf(PAINTED, { ...as, colour: null })).toEqual({ colour: null });
  });
});

type Save = (slug: string, change: ProjectChange) => Promise<void>;

function show(project: Project = GARDEN, onSave = vi.fn<Save>().mockResolvedValue(undefined)): { onSave: typeof onSave; onClose: ReturnType<typeof vi.fn<() => void>>; name: HTMLInputElement; about: HTMLInputElement; kind: HTMLInputElement; save: HTMLButtonElement } {
  const onClose = vi.fn<() => void>();
  render(<ProjectEdit project={project} taken={TAKEN} onSave={onSave} onClose={onClose} />);
  const field = (name: RegExp): HTMLInputElement => screen.getByRole("textbox", { name }) as HTMLInputElement;
  return { onSave, onClose, name: field(/^Name/), about: field(/^What it is for/), kind: field(/^Kind/), save: screen.getByRole("button", { name: "Save" }) as HTMLButtonElement };
}

const type = (input: HTMLInputElement, value: string): boolean => fireEvent.change(input, { target: { value } });

describe("editing a project", () => {
  it("opens on the project's own words, named for it, and shut draws nothing", () => {
    const { name, about, kind } = show();
    expect(screen.getByRole("dialog", { name: "Edit Garden" })).toBeTruthy();
    expect([name.value, about.value, kind.value]).toEqual(["Garden", "What grows where.", "tracker"]);
    cleanup();
    render(<ProjectEdit project={null} taken={TAKEN} onSave={() => Promise.resolve()} onClose={() => undefined} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("holds Save until something has changed, and again once it is changed back", () => {
    const { name, about, save } = show();
    expect(save.disabled).toBe(true);
    type(about, "Beds and when to water them.");
    expect(save.disabled).toBe(false);
    type(about, "What grows where.");
    expect(save.disabled).toBe(true);
    // Its own name, spaced or in another case, is not another project's.
    type(name, "Garden ");
    expect(save.disabled).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    type(name, "GARDEN");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(save.disabled).toBe(false);
  });

  it("says a taken name on the field as it is typed, and holds Save while it stands", () => {
    const { name, about, save, onSave } = show();
    type(about, "Beds.");
    type(name, "bakery");
    expect(screen.getByRole("alert").textContent).toBe("There is already a project called “Bakery”. Pick another name.");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(save.disabled).toBe(true);
    expect(screen.getByText("Fix the name first.")).toBeTruthy();
    // Enter in the form is held as the button is.
    fireEvent.submit(name.form!);
    expect(onSave).not.toHaveBeenCalled();

    type(name, "   ");
    expect(screen.getByRole("alert").textContent).toBe("Give the project a name.");
    expect(screen.getByText("Give it a name first.")).toBeTruthy();
    expect(save.disabled).toBe(true);

    type(name, "Orchard");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Fix the name first.")).toBeNull();
    expect(save.disabled).toBe(false);
  });

  it("sends only what changed, and closes once it is written", async () => {
    const { name, save, onSave, onClose } = show();
    type(name, "  Kitchen garden ");
    fireEvent.click(save);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("garden", { name: "Kitchen garden" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("sends each of the words that changed together, on Enter as on Save", async () => {
    const { name, about, kind, onSave, onClose } = show();
    type(about, "");
    type(kind, "log");
    fireEvent.submit(name.form!);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("garden", { description: null, type: "log" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("gives a picked colour back to the name with From the name, which is not offered when the name already decides", async () => {
    show();
    expect(screen.queryByRole("button", { name: "From the name" })).toBeNull();
    cleanup();
    const { save, onSave } = show(PAINTED);
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "From the name" }));
    expect(screen.queryByRole("button", { name: "From the name" })).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("garden", { colour: null }));
  });

  it("shows a server's refusal of the name on the field, stays open, and holds Save until the name is changed", async () => {
    const onSave = vi.fn<Save>().mockRejectedValue(new FieldError("There is already a project called “Orchard”. Pick another name.", "name", "taken"));
    const { name, save, onClose } = show(GARDEN, onSave);
    type(name, "Orchard");
    fireEvent.click(save);
    expect((await screen.findByRole("alert")).textContent).toBe("There is already a project called “Orchard”. Pick another name.");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(save.textContent).toBe("Save"));
    expect(save.disabled).toBe(true);
    type(name, "Orchards");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(save.disabled).toBe(false);
  });

  it("says any other failure in the form, and can be sent again", async () => {
    const onSave = vi.fn<Save>().mockRejectedValueOnce(new Error("KOS is not answering")).mockResolvedValue(undefined);
    const { about, name, save, onClose } = show(GARDEN, onSave);
    type(about, "Beds.");
    fireEvent.click(save);
    expect(await screen.findByText("KOS is not answering")).toBeTruthy();
    // Not the name's fault: nothing is said on the field.
    expect(name.hasAttribute("aria-invalid")).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it("sends once however fast Save is pressed", async () => {
    let done: () => void = () => undefined;
    const onSave = vi.fn<Save>().mockImplementation(() => new Promise<void>((resolve) => (done = resolve)));
    const { about, name, save, onClose } = show(GARDEN, onSave);
    type(about, "Beds.");
    fireEvent.click(save);
    expect(save.textContent).toBe("Saving…");
    expect(save.disabled).toBe(true);
    fireEvent.submit(name.form!);
    expect(onSave).toHaveBeenCalledTimes(1);
    done();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("opens on another project's words, not the last draft's", () => {
    const { name, rerender } = (() => {
      const view = render(<ProjectEdit project={GARDEN} taken={TAKEN} onSave={() => Promise.resolve()} onClose={() => undefined} />);
      return { ...view, name: screen.getByRole("textbox", { name: /^Name/ }) as HTMLInputElement };
    })();
    type(name, "Half typed");
    rerender(<ProjectEdit project={{ slug: "bakery", name: "Bakery", type: "orders", status: "active", lastTouchedAt: 0 }} taken={TAKEN} onSave={() => Promise.resolve()} onClose={() => undefined} />);
    expect((screen.getByRole("textbox", { name: /^Name/ }) as HTMLInputElement).value).toBe("Bakery");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
