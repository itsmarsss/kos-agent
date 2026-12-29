// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createRef, type ReactElement } from "react";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { CRUMBS_FOLD, NewButton, PageBar, PageBarShell, StatusChip, useDetailsClose } from "./PageBar.js";

afterEach(cleanup);

describe("the page bar's crumbs", () => {
  it("links each parent, then the page's title as its heading, outside the breadcrumb landmark", () => {
    const toBakery = vi.fn();
    render(<PageBar title="Ingredient costs" crumbs={[{ label: "Bakery", onClick: toBakery }, { label: "Artifacts", href: "#/artifacts" }]} />);
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect([...nav.querySelectorAll("li")].map((li) => li.textContent?.replace("/", "").trim())).toEqual(["Bakery", "Artifacts"]);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Ingredient costs");
    expect(nav.contains(heading)).toBe(false);
    expect(screen.getByRole("link", { name: "Artifacts" }).getAttribute("href")).toBe("#/artifacts");
    fireEvent.click(screen.getByRole("button", { name: "Bakery" }));
    expect(toBakery).toHaveBeenCalledOnce();
  });

  it("lets a parent take a drop, and says so while something is over it", () => {
    const drop = { onDragOver: vi.fn(), onDragLeave: vi.fn(), onDrop: vi.fn() };
    render(<PageBar title="menus" crumbs={[{ label: "Files", onClick: () => undefined }, { label: "Bakery", onClick: () => undefined, drop: { ...drop, over: true } }]} />);
    const bakery = screen.getByRole("button", { name: "Bakery" });
    expect(bakery.className).toContain("is-drop");
    expect(screen.getByRole("button", { name: "Files" }).className).not.toContain("is-drop");
    fireEvent.dragOver(bakery);
    fireEvent.drop(bakery);
    expect(drop.onDragOver).toHaveBeenCalledOnce();
    expect(drop.onDrop).toHaveBeenCalledOnce();
  });

  it("folds the crumbs away at the width the stylesheet hides them", () => {
    const css = readFileSync(join(import.meta.dirname, "kit.css"), "utf8");
    const rule = css.slice(css.indexOf(".page-bar .crumbs { display: none; }") - 400, css.indexOf(".page-bar .crumbs { display: none; }"));
    expect(rule.lastIndexOf(`@media (max-width: ${CRUMBS_FOLD}px)`)).toBeGreaterThan(-1);
    expect(rule.slice(rule.lastIndexOf("@media")).startsWith(`@media (max-width: ${CRUMBS_FOLD}px)`)).toBe(true);
  });

  it("draws no breadcrumb landmark for a page with no parents", () => {
    render(<PageBar title="Inbox" />);
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("draws back only when given one, and the shell's menu in its place otherwise", () => {
    const shell = { menu: <button type="button" className="page-bar-menu">Menu</button> };
    const { rerender } = render(
      <PageBarShell.Provider value={shell}>
        <PageBar title="Inbox" />
      </PageBarShell.Provider>,
    );
    expect(screen.queryByRole("button", { name: /^Back/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Menu" })).toBeTruthy();
    const onBack = vi.fn();
    rerender(
      <PageBarShell.Provider value={shell}>
        <PageBar title="Ingredient costs" back={{ label: "Back to Artifacts", onBack }} />
      </PageBarShell.Provider>,
    );
    expect(screen.queryByRole("button", { name: "Menu" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Artifacts" }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("lists the parents on a right click of back, without going back", () => {
    const onBack = vi.fn();
    render(<PageBar title="Models" back={{ label: "Back to Settings", onBack }} crumbs={[{ label: "Settings", href: "#/settings" }]} />);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Back to Settings" }));
    expect(screen.getByRole("menuitem", { name: "Settings" })).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe("the details card", () => {
  const details = { about: "What each ingredient costs per loaf.", facts: [{ label: "Kind", value: "Sheet" }, { label: "Version", value: "8" }] };

  it("opens from the title, takes the focus, and gives it back on Escape", () => {
    render(<PageBar title="Ingredient costs" details={details} />);
    const title = screen.getByRole("button", { name: /Ingredient costs/ });
    expect(title.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(title, { detail: 1 });
    const card = screen.getByRole("dialog", { name: "About Ingredient costs" });
    expect(title.getAttribute("aria-expanded")).toBe("true");
    expect(title.getAttribute("aria-controls")).toBe(card.id);
    expect(document.activeElement).toBe(card);
    expect(card.textContent).toContain("What each ingredient costs per loaf.");
    expect(card.textContent).toContain("Sheet");
    fireEvent.keyDown(card, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(title);
  });

  it("hands Tab past its end on to the bar's next control, and Shift+Tab back to the title", () => {
    render(<PageBar title="Ingredient costs" details={{ ...details, children: <a href="#/x">History</a> }} actions={<button type="button">Ask KOS</button>} />);
    const title = screen.getByRole("button", { name: /Ingredient costs/ });
    fireEvent.click(title, { detail: 1 });
    const link = screen.getByRole("link", { name: "History" });
    link.focus();
    fireEvent.keyDown(link, { key: "Tab" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask KOS" }));
    fireEvent.click(title, { detail: 1 });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(title);
  });

  it("shuts on a press away", () => {
    render(<PageBar title="Ingredient costs" details={details} />);
    fireEvent.click(screen.getByRole("button", { name: /Ingredient costs/ }), { detail: 1 });
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("puts the focus in the field the page marks to be typed into first", () => {
    render(
      <PageBar
        title="Secrets"
        details={{
          ...details,
          children: (
            <form data-autofocus="">
              <input aria-label="Passphrase" />
            </form>
          ),
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Secrets/ }), { detail: 1 });
    expect(document.activeElement).toBe(screen.getByLabelText("Passphrase"));
  });

  it("gives the focus to what in it asks for it, else to the card", () => {
    render(<PageBar title="December 2026" details={{ children: <button type="button" data-autofocus>Dec 16</button> }} />);
    fireEvent.click(screen.getByRole("button", { name: /December 2026/ }), { detail: 1 });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Dec 16" }));
  });

  it("lets what it holds shut it, the focus going back to the title", () => {
    function Pick(): ReactElement {
      const close = useDetailsClose();
      return (
        <button type="button" onClick={close}>
          Dec 14
        </button>
      );
    }
    render(<PageBar title="December 2026" details={{ children: <Pick /> }} />);
    const title = screen.getByRole("button", { name: /December 2026/ });
    fireEvent.click(title, { detail: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Dec 14" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(title);
  });

  it("is a plain title with no card to open when the page says nothing more", () => {
    render(<PageBar title="Inbox" />);
    expect(screen.queryByRole("button", { name: /Inbox/ })).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Inbox");
  });
});

describe("the overflow menu", () => {
  it("holds the page's other verbs, Rename first and the danger group last", () => {
    render(
      <PageBar
        title="Weekend menu"
        onRename={vi.fn()}
        menu={[
          { label: "Duplicate", act: vi.fn() },
          { label: "Move to trash", act: vi.fn(), danger: true, divided: true },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual(["Rename", "Duplicate", "Move to trash"]);
  });

  it("keeps the narrow items out while the bar has room for them on its row", () => {
    render(<PageBar title="Deck" menu={[{ label: "Notes", act: vi.fn(), narrow: true }, { label: "Export", act: vi.fn() }]} />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual(["Export"]);
  });

  it("is not drawn when there is nothing in it", () => {
    render(<PageBar title="Usage" />);
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  });
});

describe("renaming in place", () => {
  it("turns the title into a field on a double click: Enter saves, Escape puts it back", async () => {
    const onRename = vi.fn();
    render(<PageBar title="Weekend menu" onRename={onRename} />);
    fireEvent.doubleClick(screen.getByRole("heading", { level: 1 }));
    const field = screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "Holiday menu" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onRename).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Weekend menu");
    fireEvent.doubleClick(screen.getByRole("heading", { level: 1 }));
    const again = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(again, { target: { value: "  Holiday menu " } });
    fireEvent.keyDown(again, { key: "Enter" });
    expect(onRename).toHaveBeenCalledWith("Holiday menu");
    // The focus goes back to the title, not to the page's body.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
  });

  it("starts from Rename in the menu too, and saves nothing unchanged", () => {
    const onRename = vi.fn();
    render(<PageBar title="Weekend menu" onRename={onRename} />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Title" }), { key: "Enter" });
    expect(onRename).not.toHaveBeenCalled();
  });
});

describe("a narrow bar", () => {
  it("draws the button that makes one as a + of the same name, and its words where there is room", () => {
    const make = vi.fn();
    const bar = <PageBar title="Artifacts" primary={<NewButton label="New artifact" onClick={make} />} />;
    const { rerender } = render(<div key="wide">{bar}</div>);
    const wide = screen.getByRole("button", { name: "New artifact" });
    expect(wide.querySelector("svg, .sr-only")).toBeNull();
    const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 360, height: 52, top: 0, left: 0, right: 360, bottom: 52, x: 0, y: 0, toJSON: () => ({}) });
    rerender(<div key="narrow">{bar}</div>);
    const plus = screen.getByRole("button", { name: "New artifact" });
    expect([plus.querySelector("svg") !== null, plus.querySelector(".sr-only")?.textContent]).toEqual([true, "New artifact"]);
    fireEvent.click(plus);
    expect(make).toHaveBeenCalledOnce();
    box.mockRestore();
  });

  it("keeps one line: the narrow items in its menu, the search a button that opens the field in the title's place", () => {
    const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 360, height: 52, top: 0, left: 0, right: 360, bottom: 52, x: 0, y: 0, toJSON: () => ({}) });
    const onChange = vi.fn();
    render(<PageBar title="Schedule" search={{ value: "", onChange, noun: "schedules" }} menu={[{ label: "Notes", act: vi.fn(), narrow: true }]} actions={<button type="button" className="page-bar-wide">On the calendar</button>} />);
    const bar = screen.getByRole("banner");
    expect(bar.hasAttribute("data-narrow")).toBe(true);
    expect(screen.queryByRole("searchbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search schedules" }));
    expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Search schedules" }));
    expect(bar.className).toContain("is-searching");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitem", { name: "Notes" })).toBeTruthy();
    box.mockRestore();
  });
});

describe("the status chip", () => {
  it("opens the details card when its state says more there", () => {
    render(<PageBar title="Weekend menu" status={{ tone: "warn", word: "Read outside text", opensDetails: true }} details={{ about: "It read a web page.", children: <button type="button">Trust this chat again</button> }} />);
    fireEvent.click(screen.getByRole("button", { name: "Read outside text" }));
    expect(screen.getByRole("dialog", { name: "About Weekend menu" }).textContent).toContain("Trust this chat again");
  });

  it("goes to what its state asks for on the page, saying it opens nothing", () => {
    const onPress = vi.fn();
    render(<PageBar title="Secrets" status={{ tone: "needs", word: "Vault locked", onPress }} />);
    const chip = screen.getByRole("button", { name: "Vault locked" });
    expect(chip.getAttribute("aria-haspopup")).toBeNull();
    fireEvent.click(chip);
    expect(onPress).toHaveBeenCalledOnce();
  });

  it("shows two states where neither may hide the other, the card hung from the one that opens it", () => {
    render(<PageBar title="Weekend menu" titleStill status={[{ tone: "needs" }, { tone: "warn", word: "Read outside text", opensDetails: true }]} details={{ children: <button type="button">Trust this chat again</button> }} />);
    expect(screen.getAllByRole("status").map((s) => s.textContent)).toEqual(["Needs you", "Read outside text"]);
    fireEvent.click(screen.getByRole("button", { name: "Read outside text" }));
    expect(screen.getByRole("dialog").textContent).toContain("Trust this chat again");
  });

  it("says its state in words, as a status", () => {
    render(<StatusChip tone="needs" />);
    expect(screen.getByRole("status").textContent).toBe("Needs you");
  });

  it("keeps the whole of what its word rounds in its tooltip, and says it after the word", () => {
    render(<PageBar title="Weekend menu" status={{ tone: "needs", word: "49m left", exact: "Expires at 3:42 PM" }} />);
    const chip = screen.getByRole("status");
    expect(chip.querySelector(".status-chip-word")?.textContent).toBe("49m left");
    expect(chip.querySelector(".sr-only")?.textContent).toBe(", Expires at 3:42 PM");
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerEnter(chip);
    expect(screen.getByRole("tooltip").textContent).toBe("Expires at 3:42 PM");
  });

  it("is in the bar only when given one, and takes a word of the page's own", () => {
    const { rerender } = render(<PageBar title="Weekend menu" />);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<PageBar title="Weekend menu" status={{ tone: "editing", word: "Editing, unsaved" }} />);
    expect(screen.getByRole("status").textContent).toBe("Editing, unsaved");
    expect(screen.getByRole("status").className).toContain("status-chip--editing");
  });
});

describe("what steers the title", () => {
  it("sits right after the title, in the bar's where, not with the actions", () => {
    render(<PageBar title="Dec 14 – 20" beside={<button type="button">Today</button>} actions={<button type="button">Week</button>} />);
    const today = screen.getByRole("button", { name: "Today" });
    expect(today.closest(".page-bar-where")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Week" }).closest(".page-bar-where")).toBeNull();
  });
});

describe("a status chip that opens", () => {
  it("hands its button to a ref, so a card can be set beside it and the focus come back to it", () => {
    const ref = createRef<HTMLButtonElement>();
    render(<StatusChip tone="warn" word="School needs a sign-in" onOpen={() => undefined} ref={ref} />);
    expect(ref.current).toBe(screen.getByRole("button", { name: "School needs a sign-in" }));
  });
});
