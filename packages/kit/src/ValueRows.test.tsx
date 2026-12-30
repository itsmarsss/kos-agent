// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { useState, type ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { Switch } from "./kit.js";
import { ValueRows, type ValueRowSpec } from "./ValueRows.js";

afterEach(cleanup);

function Rows({ rows, starts = null }: { rows: ValueRowSpec[]; starts?: string | null }): ReactElement {
  const [open, setOpen] = useState<string | null>(starts);
  return (
    <MotionConfig reducedMotion="always">
      <ValueRows rows={rows} open={open} onOpen={setOpen} />
    </MotionConfig>
  );
}
const WHAT: ValueRowSpec = { id: "what", label: "What to do", value: "Read the page", types: true, editor: <input aria-label="Words" /> };
const WHEN: ValueRowSpec = { id: "when", label: "When", value: "Every day", editor: <input aria-label="Line" /> };
const FIRST: ValueRowSpec = { id: "first", label: "Check first", value: "Nothing", unset: true, rare: true, editor: <input aria-label="Page" /> };
const POST: ValueRowSpec = { id: "post", label: "Fixed post", value: "None", unset: true, rare: true, editor: <input aria-label="Post" /> };
const row = (name: string): HTMLElement => screen.getByRole("button", { name });

it("says a row's name, its value, whether it is open, and that it changed, in words", () => {
  render(<Rows rows={[{ ...WHAT, changed: true, detail: "Ask KOS" }, WHEN]} />);
  const what = row("What to do, changed Read the page Ask KOS");
  expect(what.getAttribute("aria-expanded")).toBe("false");
  expect(row("When Every day")).toBeTruthy();
  fireEvent.click(what);
  // Open, its value is out of sight and still in its name.
  expect(row("What to do, changed Read the page Ask KOS").getAttribute("aria-expanded")).toBe("true");
});

it("opens one row at a time and loses nothing typed in the one it shuts, whose field takes no key", () => {
  render(<Rows rows={[WHAT, WHEN]} />);
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(row("What to do Read the page"));
  const words = screen.getByLabelText<HTMLInputElement>("Words");
  expect(document.activeElement).toBe(words);
  words.value = "typed, in no state";
  fireEvent.click(row("When Every day"));
  expect(document.activeElement).toBe(row("What to do Read the page"));
  expect(row("What to do Read the page").getAttribute("aria-expanded")).toBe("false");
  expect(words.closest("[inert]")).not.toBeNull();
  fireEvent.click(row("What to do Read the page"));
  expect(screen.getByLabelText<HTMLInputElement>("Words").value).toBe("typed, in no state");
  expect(words.closest("[inert]")).toBeNull();
  expect(screen.getByLabelText("Line").closest("[inert]")).not.toBeNull();
});

it("keeps the unset and rare behind More, which names them, and gives way to them", async () => {
  const { rerender } = render(<Rows rows={[WHAT, FIRST, WHEN, POST]} />);
  expect(screen.getAllByRole("button").map((b) => b.querySelector(".value-row-name")!.textContent)).toEqual(["What to do", "When", "More"]);
  fireEvent.click(row("More Check first, fixed post"));
  await waitFor(() => expect(screen.queryByText("More")).toBeNull());
  // Each in its own place, the first of them with the focus.
  expect(screen.getAllByRole("button").map((b) => b.querySelector(".value-row-name")!.textContent)).toEqual(["What to do", "Check first", "When", "Fixed post"]);
  expect(document.activeElement).toBe(row("Check first Nothing"));
  // One that is set meanwhile does not move, nor does one that is cleared go behind it.
  rerender(<Rows rows={[WHAT, { ...FIRST, rare: false, unset: false, value: "a.example" }, WHEN, POST]} />);
  row("Check first a.example");
});

it("has no More once all of them are set, and shows one that a refusal is about", () => {
  const { unmount } = render(<Rows rows={[WHAT, { ...FIRST, rare: false }]} />);
  expect(screen.queryByText("More")).toBeNull();
  unmount();
  const { rerender } = render(<Rows rows={[WHAT, FIRST]} />);
  rerender(<Rows rows={[WHAT, { ...FIRST, problem: "No such page." }]} />);
  row("Check first Nothing No such page.");
});

it("says what a refusal said under what was typed, once its row is open", () => {
  render(<Rows rows={[{ ...WHEN, problem: "Not a schedule." }]} starts="when" />);
  expect(screen.getByRole("alert").textContent).toBe("Not a schedule.");
  expect(row("When Every day").getAttribute("aria-expanded")).toBe("true");
});

it("puts a choice or a switch on the row itself, with nothing to open", () => {
  render(<Rows rows={[{ id: "m", label: "Model", control: <select aria-label="Model" /> }, { id: "s", label: "Run outside", note: "Within its reach.", toggle: <button type="button" role="switch" aria-checked aria-label="Run outside" /> }]} />);
  expect(screen.queryByRole("button")).toBeNull();
  screen.getByRole("combobox", { name: "Model" });
  screen.getByRole("switch", { name: "Run outside" });
  expect(screen.getByRole("note").textContent).toBe("Within its reach.");
});

it("turns a switch by a press on its row's words, and says with it what the row says of it", () => {
  const turned = vi.fn();
  const at = (over: Partial<ValueRowSpec>) => <Rows rows={[{ id: "s", label: "Run outside", toggle: <Switch label="Run outside" on onChange={turned} />, ...over }]} />;
  const { rerender } = render(at({ changed: true, note: "Within its reach.", problem: "Refused." }));
  fireEvent.click(screen.getByText("Run outside"));
  expect(turned).toHaveBeenCalledTimes(1);
  const said = (): string[] => (screen.getByRole("switch").getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((id) => document.getElementById(id)!.textContent!);
  expect(said()).toEqual([", changed", "Within its reach.", "Refused."]);
  rerender(at({}));
  expect(said()).toEqual([]);
});

it("names what it opens only once that is in the page", () => {
  render(<Rows rows={[WHAT]} />);
  const what = row("What to do Read the page");
  expect(what.hasAttribute("aria-controls")).toBe(false);
  fireEvent.click(what);
  expect(document.getElementById(what.getAttribute("aria-controls")!)).not.toBeNull();
});

it("only says a row that nothing opens", () => {
  render(<Rows rows={[{ id: "about", label: "What it does", value: "Keeps the days." }]} />);
  expect(screen.queryByRole("button")).toBeNull();
  screen.getByText("Keeps the days.");
});
