// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { FieldError, type Project } from "./api.js";
import { changeOf, elsewhereOf, ProjectEdit, touchedOf, type ProjectChange } from "./ProjectEdit.js";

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
  it("is nothing while nothing was set, or what was set is what the project says", () => {
    expect(changeOf(GARDEN, GARDEN, {})).toEqual({});
    // Spaces at the ends are not a change.
    expect(changeOf(GARDEN, GARDEN, { name: "  Garden ", description: " What grows where.  ", type: " tracker " })).toEqual({});
    // No description and an empty one are the same.
    expect(changeOf({ ...GARDEN, description: null }, { ...GARDEN, description: null }, { description: "   " })).toEqual({});
  });

  it("is only the fields that differ, trimmed", () => {
    expect(changeOf(GARDEN, GARDEN, { name: "  Kitchen garden " })).toEqual({ name: "Kitchen garden" });
    expect(changeOf(GARDEN, GARDEN, { description: " Beds and when to water them. " })).toEqual({ description: "Beds and when to water them." });
    expect(changeOf(GARDEN, GARDEN, { type: " log " })).toEqual({ type: "log" });
    expect(changeOf(GARDEN, GARDEN, { name: "Plot", description: "Rows.", type: "log", colour: "#3366aa" })).toEqual({ name: "Plot", description: "Rows.", type: "log", colour: "#3366aa" });
  });

  it("writes an emptied description as none, and never an emptied kind", () => {
    expect(changeOf(GARDEN, GARDEN, { description: "  " })).toEqual({ description: null });
    expect(changeOf(GARDEN, GARDEN, { type: "  " })).toEqual({});
  });

  it("writes a colour picked, and null to let the name decide again", () => {
    expect(changeOf(GARDEN, GARDEN, { colour: "#aa3366" })).toEqual({ colour: "#aa3366" });
    expect(changeOf(PAINTED, PAINTED, { colour: "#aa3366" })).toEqual({});
    expect(changeOf(PAINTED, PAINTED, { colour: null })).toEqual({ colour: null });
  });

  it("never writes back a field the owner did not touch, whatever the project became under the sheet", () => {
    // A colour picked while the description and the name were changed elsewhere: the colour alone.
    const now: Project = { ...GARDEN, name: "Kitchen garden", description: "Beds, by KOS." };
    expect(changeOf(GARDEN, now, { colour: "#aa3366" })).toEqual({ colour: "#aa3366" });
    expect(touchedOf(GARDEN, { colour: "#aa3366" })).toEqual(["colour"]);
    expect(elsewhereOf(GARDEN, now, { colour: "#aa3366" })).toEqual([]);
    // A field set back to what it was when the sheet opened is not the owner's change.
    expect(touchedOf(GARDEN, { name: "Garden", colour: null })).toEqual([]);
    expect(changeOf(GARDEN, now, { name: "Garden" })).toEqual({});
  });

  it("says a field the owner changed that was changed elsewhere too, and writes theirs", () => {
    const now: Project = { ...GARDEN, description: "Beds, by KOS." };
    expect(elsewhereOf(GARDEN, now, { description: "Mine." })).toEqual(["description"]);
    expect(changeOf(GARDEN, now, { description: "Mine." })).toEqual({ description: "Mine." });
    // Changed elsewhere to the very thing the owner typed: nothing left to write.
    expect(changeOf(GARDEN, { ...GARDEN, description: "Mine." }, { description: "Mine." })).toEqual({});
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

  it("keeps Save off and the pull free while nothing was typed, though the project changed elsewhere, and shows what it became", () => {
    const onSave = vi.fn<Save>().mockResolvedValue(undefined);
    const onClose = vi.fn<() => void>();
    const { rerender } = render(<ProjectEdit project={GARDEN} taken={TAKEN} onSave={onSave} onClose={onClose} />);
    rerender(<ProjectEdit project={{ ...GARDEN, description: "Beds, by KOS." }} taken={TAKEN} onSave={onSave} onClose={onClose} />);
    expect((screen.getByRole("textbox", { name: /^What it is for/ }) as HTMLInputElement).value).toBe("Beds, by KOS.");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector("#project-edit-form")!.hasAttribute("data-changed")).toBe(false);
    expect(screen.queryByText(/Changed elsewhere/)).toBeNull();
    // Nothing to discard: the way out is not asked about.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("saves a colour picked while the description changed elsewhere as the colour alone", async () => {
    const onSave = vi.fn<Save>().mockResolvedValue(undefined);
    const { rerender } = render(<ProjectEdit project={PAINTED} taken={TAKEN} onSave={onSave} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "From the name" }));
    rerender(<ProjectEdit project={{ ...PAINTED, description: "Beds, by KOS.", name: "Kitchen garden" }} taken={TAKEN} onSave={onSave} onClose={() => undefined} />);
    expect(screen.queryByText(/Changed elsewhere/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("garden", { colour: null }));
  });

  it("says before Save when a field the owner changed was changed elsewhere too", async () => {
    const onSave = vi.fn<Save>().mockResolvedValue(undefined);
    const { rerender } = render(<ProjectEdit project={GARDEN} taken={TAKEN} onSave={onSave} onClose={() => undefined} />);
    type(screen.getByRole("textbox", { name: /^What it is for/ }) as HTMLInputElement, "Mine.");
    rerender(<ProjectEdit project={{ ...GARDEN, description: "Beds, by KOS." }} taken={TAKEN} onSave={onSave} onClose={() => undefined} />);
    expect(screen.getByRole("status").textContent).toBe("Changed elsewhere: What it is for. Save keeps yours.");
    expect((screen.getByRole("textbox", { name: /^What it is for/ }) as HTMLInputElement).value).toBe("Mine.");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("garden", { description: "Mine." }));
  });

  it("asks before a changed draft is left, by Cancel, the close and Escape, and leaves only on Discard", () => {
    const { onClose, about } = show();
    type(about, "Beds.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Discard changes?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
    expect(about.value).toBe("Beds.");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Edit Garden" })).getByRole("button", { name: "Close" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("lets a colour be saved for a project whose old name no longer passes the rules", async () => {
    const long: Project = { ...GARDEN, name: "G".repeat(200) };
    const { onSave, save } = show(long);
    fireEvent.click(screen.getAllByRole("button").find((b) => /red|orange|green|blue|pink/i.test(b.getAttribute("aria-label") ?? b.title ?? ""))!);
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(Object.keys(onSave.mock.calls[0]![1])).toEqual(["colour"]);
  });
});
