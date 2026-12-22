// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Card, EmptyState, Field, Pill, Tag } from "@kos/kit";
import { ConfirmButton } from "./kit.js";

afterEach(cleanup);

describe("the kit", () => {
  it("marks a required field, and shows an error in place of the hint", () => {
    const { rerender } = render(
      <Field label="Name" required hint="Short and plain.">
        <input />
      </Field>,
    );
    expect(screen.getByTitle("Required")).toBeTruthy();
    expect(screen.getByText("Short and plain.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Name" }).getAttribute("aria-required")).toBe("true");
    rerender(
      <Field label="Name" required hint="Short and plain." error="That name is taken.">
        <input />
      </Field>,
    );
    expect(screen.getByRole("alert").textContent).toBe("That name is taken.");
    expect(screen.queryByText("Short and plain.")).toBeNull();
  });

  it("labels a group of controls without wrapping them in one label", () => {
    render(
      <Field label="Colour" group>
        <button type="button">red</button>
        <button type="button">blue</button>
      </Field>,
    );
    expect(screen.getByRole("group", { name: "Colour" })).toBeTruthy();
  });

  it("heads a card with a title, a count, a pill and an action", () => {
    render(
      <Card title="Folder" count={2} pill={<Pill tone="ok">on</Pill>} action={<button type="button">Open</button>}>
        <p>body</p>
      </Card>,
    );
    const card = screen.getByRole("region", { name: "Folder" });
    expect(card.querySelector(".card-title")?.textContent).toBe("Folder2");
    expect(card.querySelector(".pill--ok")?.textContent).toBe("on");
    expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
  });

  it("writes a tag and an empty state", () => {
    render(
      <>
        <Tag mono>browser</Tag>
        <EmptyState title="All clear">Nothing is waiting on you.</EmptyState>
      </>,
    );
    expect(screen.getByText("browser").className).toBe("tag tag--mono");
    expect(screen.getByText("All clear").className).toBe("empty-title");
    expect(screen.getByText("Nothing is waiting on you.")).toBeTruthy();
  });
});

describe("a confirmation beside the button", () => {
  it("asks once, right there, and only does it on the second press", async () => {
    const { fireEvent } = await import("@testing-library/react");
    const onConfirm = vi.fn();
    render(<ConfirmButton label="Delete" confirmLabel="Delete for good" text="It goes; there is no undo." onConfirm={onConfirm} />);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const ask = screen.getByRole("alertdialog", { name: "Delete" });
    expect(ask.textContent).toContain("It goes; there is no undo.");
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("over a button at the window's foot, keeps clear of the button by the height it is drawn at", async () => {
    const { fireEvent } = await import("@testing-library/react");
    const rect = (top: number, height: number, left = 300, width = 80): DOMRect => ({ top, bottom: top + height, left, right: left + width, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      // The pop is drawn taller than the 96 px it was guessed at.
      return this.getAttribute("role") === "alertdialog" ? rect(0, 140, 0, 280) : rect(innerHeight - 40, 30);
    });
    render(<ConfirmButton label="Delete" text="It goes; there is no undo." onConfirm={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const top = parseFloat(screen.getByRole("alertdialog").style.top);
    expect(top + 140).toBeLessThanOrEqual(innerHeight - 40 - 6);
    expect(top).toBeGreaterThanOrEqual(8);
    spy.mockRestore();
  });

  it("can be a symbol, named by its label", () => {
    render(<ConfirmButton label="Forget city" icon={<svg data-testid="x" />} text="It goes." onConfirm={() => {}} />);
    const button = screen.getByRole("button", { name: "Forget city" });
    expect(button.textContent).toBe("");
    expect(button.querySelector("[data-testid=x]")).toBeTruthy();
  });
});
