// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { askView } from "@kos/shared";

import { createRef } from "react";

import { ASK_SETTLE_MS, AskCard, Breakable, type AskPress } from "./AskCard.js";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** The card has sat still on screen long enough for a press to be meant for it. */
function settle(): void {
  vi.setSystemTime(Date.now() + ASK_SETTLE_MS);
}

/** The owner's case: zooming a Google Doc out in their own Chrome. */
const args = JSON.stringify({
  intent: "Zoom the browser out so more of the document fits per screen",
  actions: [{ press: "Meta+Minus" }, { press: "Meta+Minus" }, { press: "Meta+Minus" }, { press: "Meta+Minus" }, { press: "Meta+Home" }],
});
const laid = askView({
  tool: "browser.act",
  args,
  reason: "clicks, types or fills on the page, in your Chrome",
  rule: { tool: "browser.*", scope: "your-chrome:docs.google.com", project: null },
  yours: true,
});
/** As the host sends one a key may approve. */
const view = { ...laid, barred: null };

function card(onDecide = vi.fn(), extra: Partial<Parameters<typeof AskCard>[0]> = {}) {
  const rendered = render(<AskCard view={view} tool="browser.act" args={args} asker="Docs" onDecide={onDecide} {...extra} />);
  return { ...rendered, onDecide, section: rendered.container.querySelector<HTMLElement>(".kos-ask")! };
}

describe("the approval card", () => {
  it("warns on the tint only where the host does, and says a yes was not taken: with why, but where the warning has it", () => {
    const line = (tone: "warn" | "quiet", text: string) => ({ ...view, must: [{ id: "bar", role: "weigh" as const, tone, text }] });
    const warned = card(vi.fn(), { view: line("warn", "It deletes or cancels something: replaces a file that is there."), refused: "Not approved yet: replaces a file that is there." });
    expect(warned.container.querySelector(".kos-ask-bar")?.textContent).toMatch(/replaces a file/);
    expect(warned.container.querySelector(".kos-ask-state")?.textContent).toBe("Not approved yet.");
    cleanup();
    const quiet = card(vi.fn(), { view: line("quiet", "KOS can't tell what it changes."), refused: "The kill switch is thrown." });
    expect(quiet.container.querySelector(".kos-ask-bar")).toBeNull();
    expect(quiet.container.querySelector(".kos-ask-notice")?.textContent).toBe("KOS can't tell what it changes.");
    expect(quiet.container.querySelector(".kos-ask-state")?.textContent).toBe("The kill switch is thrown.");
  });

  it("leaves out a command's title only under a head that names the whole of it", () => {
    const title = (under: string) => {
      const shown = card(vi.fn(), { view: { ...view, title: "Run: git status" }, under }).container.querySelector(".kos-ask-title");
      cleanup();
      return shown?.textContent;
    };
    expect([title("Run git status"), title("Run git"), title("Run a long command")]).toEqual([undefined, "Run: git status", "Run: git status"]);
  });

  it("says what its press does now: no yes for what only its button approves, neither once it has lapsed", () => {
    const told = (extra: Partial<Parameters<typeof AskCard>[0]>) => {
      const onPresses = vi.fn();
      card(vi.fn(), { onPresses, ...extra });
      cleanup();
      return onPresses.mock.lastCall;
    };
    expect(told({})).toEqual([true, true]);
    expect(told({ view: laid })).toEqual([false, true]);
    expect(told({ view: { ...view, cut: true } })).toEqual([false, true]);
    expect(told({ expiresAt: Date.now() - 1 })).toEqual([false, false]);
  });

  it("leads with what, where, the steps as keycaps and why", () => {
    const { container } = card();
    expect(container.querySelector(".kos-ask-who")?.textContent).toBe("Docs asks");
    // Titled quietly by what it acts on; the steps lead; the model's words are KOS's, apart.
    expect(container.querySelector(".kos-ask-title--quiet")?.textContent).toBe("Act on the page");
    expect(container.querySelector(".kos-ask-said")?.textContent).toBe("KOS says: “Zoom the browser out so more of the document fits per screen”");
    expect(container.querySelector(".kos-ask-place")?.textContent).toBe("In your Chrome on docs.google.com");
    // Never a site's own icon: nothing is fetched from where the agent points.
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".kos-ask-steps")?.textContent).toBe("Press ⌘− 4 times, then ⌘Home");
    expect([...container.querySelectorAll(".keycap")].map((k) => k.textContent)).toEqual(["⌘−", "⌘Home"]);
    // Why, as a sentence in a quiet rounded note, never a capsule tag: it warns only when the turn read outside text.
    expect(container.querySelector(".kos-ask-notice")?.textContent).toBe("Clicks, types or fills on the page.");
    expect(container.querySelector(".kos-ask-notice")?.classList.contains("kos-ask-detached")).toBe(false);
    expect(container.querySelector(".kos-ask .tag")).toBeNull();
  });

  it("says plainly why an ask the turn's reading held asks, keeps the rule's words under Details, and offers no saved yes", () => {
    const held = askView({
      tool: "browser.act",
      args: { actions: [{ click: "@e370" }] },
      reason: "Clicks, types or fills on the page, in your Chrome; acts on a page after reading text you did not write, so no saved yes or Auto covers it",
      rule: { tool: "browser.*", scope: "your-chrome:platform.claude.com", project: null },
      yours: true,
      taint: [{ kind: "page", where: "platform.claude.com" }],
      heldByTaint: true,
      targets: { e370: { role: "button", name: "Create key" } },
    });
    const { container } = render(<AskCard view={held} tool="browser.act" args={{ actions: [{ click: "@e370" }] }} asker="test" onDecide={vi.fn()} />);
    expect(container.querySelector(".kos-ask-title")?.textContent).toBe("Click the button “Create key”");
    expect(container.querySelector(".kos-ask-place")?.textContent).toBe("In your Chrome on platform.claude.com");
    expect(container.querySelector(".kos-ask-steps")).toBeNull();
    const notice = container.querySelector(".kos-ask-notice");
    expect(notice?.textContent).toBe("KOS read this page's text, so it asks before clicking, even in Auto.");
    expect(notice?.classList.contains("kos-ask-detached")).toBe(true);
    // What it read stays on the face, beside the notice.
    expect(container.querySelector(".kos-ask-after")?.textContent).toBe("After reading: a page on platform.claude.com");
    expect(container.textContent).not.toMatch(/e370|no saved yes/);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Details", "Deny", "Approve"]);
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(container.querySelector(".ask-details-why")?.textContent).toMatch(/^Why it asksClicks, types or fills on the page, in your Chrome; .* no saved yes or Auto covers it\.$/);
  });

  it("names what the turn read before any yes, and nothing for an untainted ask", () => {
    const after = askView({ tool: "browser.act", args, reason: "clicks", taint: [{ kind: "page", where: "evil.example" }] });
    const { container } = card(vi.fn(), { view: after });
    expect(container.querySelector(".kos-ask-after")?.textContent).toBe("After reading: a page on evil.example");
    cleanup();
    expect(card().container.querySelector(".kos-ask-after")).toBeNull();
  });

  it("keeps the arguments folded under Details until asked, then shows them as fields", () => {
    const { container } = card();
    const toggle = screen.getByRole("button", { name: "Details" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".ask-fields")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".ask-details .tag--mono")?.textContent).toBe("browser.act");
    const fields = [...container.querySelectorAll(".ask-details-scroll > .ask-fields > .ask-field > dt")].map((d) => d.textContent);
    expect(fields).toEqual(["intent", "actions"]);
    // The actions as a numbered list, one item each.
    expect(container.querySelectorAll(".ask-value-list > li")).toHaveLength(5);
  });

  it("cuts a long string with Show all, and shows text that is not JSON as it came", () => {
    const long = "x".repeat(400);
    const { container } = render(<AskCard view={{ title: "Run it" }} tool="shell.run" args={{ command: long }} onDecide={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(container.querySelector(".ask-value")?.textContent).toBe(`${"x".repeat(240)}…Show all, 400 characters`);
    fireEvent.click(screen.getByRole("button", { name: /^Show all/ }));
    expect(container.querySelector(".ask-value")?.textContent).toBe(`${long}Show less`);
    cleanup();
    const cut = render(<AskCard view={{ title: "Run it" }} tool="shell.run" args={'{"command":"ls -la /very/long…'} onDecide={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(cut.container.querySelector(".ask-details-scroll")?.textContent).toBe('{"command":"ls -la /very/long…');
  });

  it("copies the arguments as JSON", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    card();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy JSON" }));
    });
    expect(JSON.parse(writeText.mock.calls[0]![0] as string)).toEqual(JSON.parse(args));
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("offers the remembered yes as quiet words before Deny and Approve, and says what it keeps", () => {
    const { onDecide, container } = card();
    const always = screen.getByRole("button", { name: "Always allow on docs.google.com" });
    expect(always.classList.contains("kos-ask-always")).toBe(true);
    expect(always.classList.contains("btn")).toBe(false);
    // Tabbed through in this order, Approve last.
    expect([...container.querySelectorAll(".kos-ask-actions button")].map((b) => b.textContent)).toEqual(["Always allow on docs.google.com", "Deny", "Approve"]);
    // Focus the keys move there: a press before it would focus without the card.
    fireEvent.keyDown(document.body, { key: "Tab" });
    act(() => always.focus());
    expect(screen.getByRole("tooltip").textContent).toMatch(/docs\.google\.com in your Chrome stop asking.*Settings, Permissions/);
    settle();
    fireEvent.click(always);
    expect(onDecide).toHaveBeenCalledWith(true, true);
  });

  it("offers no remembered yes where the ask cannot be remembered", () => {
    render(<AskCard view={{ title: "Run: ls" }} tool="shell.run" onDecide={vi.fn()} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Deny", "Approve"]);
  });

  it("approves on Enter only when the focus came by the keyboard, and once", () => {
    const { section, onDecide } = card();
    settle();
    section.focus();
    // Focused by a click (not :focus-visible): Enter is no yes.
    vi.spyOn(section, "matches").mockImplementation((q: string) => q !== ":focus-visible");
    fireEvent.keyDown(section, { key: "Enter" });
    expect(onDecide).not.toHaveBeenCalled();
    vi.spyOn(section, "matches").mockImplementation((q: string) => q === ":focus-visible");
    // A key held down repeats; the repeat sends nothing.
    fireEvent.keyDown(section, { key: "Enter", repeat: true });
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.keyDown(section, { key: "Enter" });
    fireEvent.keyDown(section, { key: "Enter" });
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenLastCalledWith(true, false, undefined, true);
  });

  it("takes Enter to the Approve of an ask only its button approves, and says so; held down it is no yes", () => {
    for (const barred of [{ reason: "may spend money", category: "money" as const }, undefined]) {
      const { section, onDecide } = card(vi.fn(), { view: { ...laid, ...(barred ? { barred, buttonNote: "Press Approve to approve." } : {}) } });
      settle();
      section.focus();
      vi.spyOn(section, "matches").mockImplementation((q: string) => q === ":focus-visible");
      fireEvent.keyDown(section, { key: "Enter" });
      const approve = screen.getByRole("button", { name: "Approve" });
      expect(onDecide).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(approve);
      expect(screen.getByRole("status").textContent).toBe("Press Approve to approve.");
      expect(section.getAttribute("aria-keyshortcuts")).toBe("Meta+Backspace");
      // The browser turns a key held down on a button into presses of it, unless told not to.
      expect(fireEvent.keyDown(approve, { key: "Enter", repeat: true })).toBe(false);
      expect(fireEvent.keyDown(approve, { key: "Enter" })).toBe(true);
      // A second Enter right behind the first, as the browser sends it to the button, is let go. After a moment it is the button's press.
      fireEvent.click(approve);
      expect(onDecide).not.toHaveBeenCalled();
      settle();
      fireEvent.click(approve);
      expect(onDecide).toHaveBeenLastCalledWith(true);
      cleanup();
    }
  });

  it("lets go of an Always pressed right after Enter went to the buttons", () => {
    const { section, onDecide } = card(vi.fn(), { view: { ...laid, always: "Always allow", barred: { reason: "acts on a page", category: "other" as const } } });
    settle();
    section.focus();
    vi.spyOn(section, "matches").mockImplementation((q: string) => q === ":focus-visible");
    fireEvent.keyDown(section, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Always allow" }));
    expect(onDecide).not.toHaveBeenCalled();
    settle();
    fireEvent.click(screen.getByRole("button", { name: "Always allow" }));
    expect(onDecide).toHaveBeenLastCalledWith(true, true);
  });

  it("says a key as this keyboard has it, where the host sent both", () => {
    const pieces = [[{ text: "Press " }, { key: "⌘T", caps: { mac: "⌘T", other: "Ctrl+T" } }]];
    const on = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const { container } = render(<AskCard view={{ title: "On this page", steps: pieces }} tool="browser.act" onDecide={vi.fn()} />);
    expect(container.querySelector("kbd")?.textContent).toBe("Ctrl+T");
    on.mockRestore();
  });

  it("denies on ⌘⌫ on the card itself, never on Escape", () => {
    const one = card();
    settle();
    fireEvent.keyDown(screen.getByRole("button", { name: "Details" }), { key: "Backspace", metaKey: true });
    expect(one.onDecide).not.toHaveBeenCalled();
    fireEvent.keyDown(one.section, { key: "Backspace" });
    fireEvent.keyDown(one.section, { key: "Escape" });
    expect(one.onDecide).not.toHaveBeenCalled();
    expect(one.section.getAttribute("aria-keyshortcuts")).not.toMatch(/Escape/);
    fireEvent.keyDown(one.section, { key: "Backspace", metaKey: true });
    expect(one.onDecide).toHaveBeenCalledWith(false);
  });

  it("offers no Approve for an ask too long to have been sent whole", () => {
    const { section, onDecide } = card(vi.fn(), { view: { ...view, tooLong: true } });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Always/ })).toBeNull();
    expect(screen.getByText(/Approve it in the dashboard's Inbox/)).toBeTruthy();
    vi.spyOn(section, "matches").mockReturnValue(true);
    fireEvent.keyDown(section, { key: "Enter" });
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("takes a yes for one drawn only in part once its Details have been opened, and keeps none", () => {
    const pressRef = createRef<AskPress>();
    const onDecide = vi.fn();
    const long = JSON.stringify({ command: "x".repeat(300) });
    const { rerender } = render(<AskCard view={{ ...view, cut: true }} tool="shell.run" args={long} onDecide={onDecide} pressRef={pressRef} />);
    settle();
    const approve = (): HTMLButtonElement => screen.getByRole("button", { name: "Approve" });
    expect(approve().disabled).toBe(true);
    // Said on the toggle's own line, so it moves nothing as it goes.
    expect(screen.getByText("Open Details to approve.").parentElement).toBe(screen.getByRole("button", { name: "Details" }).parentElement);
    expect(screen.queryByRole("button", { name: /Always/ })).toBeNull();
    act(() => pressRef.current!.press(true));
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(approve().disabled).toBe(false);
    expect(screen.queryByText("Open Details to approve.")).toBeNull();
    // Another ask in its place is not read by the first's being open.
    rerender(<AskCard view={{ ...view, cut: true }} tool="shell.run" args="{}" onDecide={onDecide} pressRef={pressRef} />);
    expect(approve().disabled).toBe(true);
    rerender(<AskCard view={{ ...view, cut: true }} tool="shell.run" args={long} onDecide={onDecide} pressRef={pressRef} />);
    settle();
    fireEvent.click(approve());
    expect(onDecide).toHaveBeenCalledWith(true);
  });

  it("leaves Enter on a button to that button", () => {
    const { onDecide } = card();
    fireEvent.keyDown(screen.getByRole("button", { name: "Deny" }), { key: "Enter" });
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("says which press is on its way and takes no other", () => {
    const { onDecide, rerender } = card();
    settle();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    rerender(<AskCard view={view} tool="browser.act" args={args} onDecide={onDecide} busy />);
    expect(screen.getByRole("button", { name: "Working" })).toBeTruthy();
    for (const b of screen.getAllByRole("button").filter((b) => b.closest(".kos-ask-actions"))) expect((b as HTMLButtonElement).disabled).toBe(true);
  });

  it("reads as done or can't for a handoff", () => {
    const onDecide = vi.fn();
    render(<AskCard view={view} tool="browser.handoff" onDecide={onDecide} labels={{ yes: "Done", no: "Can't" }} noRemember />);
    expect(screen.queryByRole("button", { name: /Always/ })).toBeNull();
    settle();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onDecide).toHaveBeenCalledWith(true);
  });
});

describe("a card in a surface's own frame", () => {
  it("leaves who asks and the countdown to the surface's head, and keeps its title", () => {
    const { container } = card(vi.fn(), { headless: true, expiresAt: Date.now() + 60_000 });
    expect(container.querySelector(".kos-ask-who")).toBeNull();
    expect(container.querySelector(".countdown")).toBeNull();
    expect(container.querySelector(".kos-ask-title")).not.toBeNull();
    expect(container.querySelector(".kos-ask-steps")).not.toBeNull();
  });

  it("leaves the title to a head that says it in the same words, and still draws a fixed post whole", () => {
    const { container, unmount } = card(vi.fn(), { under: view.title });
    expect(container.querySelector(".kos-ask-title")).toBeNull();
    unmount();
    const named = card(vi.fn(), { under: "Pay on portal.example.com" });
    expect(named.container.querySelector(".kos-ask-title")?.textContent).toBe(view.title);
    named.unmount();
    const posted = card(vi.fn(), { under: view.title, view: { ...view, post: "Open 8 to 2 this weekend." } });
    expect(posted.container.querySelector(".kos-ask-title")?.textContent).toBe("Fixed post");
    expect(posted.container.querySelector(".kos-ask-post")?.textContent).toBe("Open 8 to 2 this weekend.");
  });
});

describe("a press from the surface's keys", () => {
  it("decides as the buttons do, and only once the card has sat still", () => {
    const pressRef = createRef<AskPress>();
    const { onDecide } = card(vi.fn(), { pressRef });
    act(() => pressRef.current!.press(true));
    expect(onDecide).not.toHaveBeenCalled();
    settle();
    act(() => pressRef.current!.press(false));
    expect(onDecide).toHaveBeenCalledWith(false);
    act(() => pressRef.current!.press(true));
    expect(onDecide).toHaveBeenCalledOnce();
  });

  it("gives no yes where the card draws none, or while its code is not typed", () => {
    const pressRef = createRef<AskPress>();
    const onDecide = vi.fn();
    const { unmount } = render(<AskCard view={{ ...view, tooLong: true }} tool="browser.act" onDecide={onDecide} pressRef={pressRef} />);
    settle();
    act(() => pressRef.current!.press(true));
    unmount();
    const code = askView({ tool: "secrets.fill", args: {}, secret: { handle: "otp", label: "Code", kind: "code", fields: [], frameOrigins: [], surface: "kos-browser", warnings: [], remember: [], code: true } as never });
    render(<AskCard view={code} tool="secrets.fill" onDecide={onDecide} pressRef={pressRef} />);
    settle();
    act(() => pressRef.current!.press(true));
    expect(onDecide).not.toHaveBeenCalled();
  });
});

describe("a press as the card commits", () => {
  it("is not a decision before the card's effects have run, on arriving or on saying something else", async () => {
    const { useLayoutEffect, useRef } = await import("react");
    const { useSteadyPress } = await import("./useSteadyPress.js");
    const seen: boolean[] = [];
    function Probe({ say }: { say: string }) {
      const box = useRef<HTMLDivElement>(null);
      const steady = useSteadyPress(box, ASK_SETTLE_MS, say);
      seen.push(steady());
      useLayoutEffect(() => {
        seen.push(steady());
      });
      return <div ref={box}>{say}</div>;
    }
    const { rerender } = render(<Probe say="one" />);
    expect(seen).toEqual([false, false]);
    settle();
    seen.length = 0;
    rerender(<Probe say="two" />);
    // During the render it still says the old thing, which had sat still; by the layout phase the new words count from now.
    expect(seen).toEqual([true, false]);
  });
});

describe("a card past its time", () => {
  it("decides nothing, by a click or a key, and says it lapsed", () => {
    const pressRef = createRef<AskPress>();
    const { onDecide } = card(vi.fn(), { expiresAt: Date.now() + ASK_SETTLE_MS, pressRef });
    settle();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    act(() => pressRef.current!.press(false));
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toMatch(/lapsed/);
  });
});

describe("a card that lapses while it is shown", () => {
  it("says Lapsed where its yes was and takes no press, nothing moving", () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const onDecide = vi.fn();
    render(<AskCard view={view} tool="browser.act" onDecide={onDecide} expiresAt={Date.now() + 1000} />);
    const yes = screen.getByRole("button", { name: "Approve" });
    act(() => {
      vi.advanceTimersByTime(1001);
    });
    expect(yes.textContent).toBe("Lapsed");
    expect((yes as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Deny" }) as HTMLButtonElement).disabled).toBe(true);
    vi.useRealTimers();
  });
});

describe("a press on a card that has not sat still", () => {
  it("is not a decision until the card has been on screen a moment", () => {
    const { onDecide } = card();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onDecide).not.toHaveBeenCalled();
    settle();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onDecide).toHaveBeenCalledWith(true);
  });

  it("waits again when the card comes to say something else", () => {
    const { onDecide, rerender } = card();
    settle();
    rerender(<AskCard view={{ ...view, title: "Something else" }} tool="browser.act" args={args} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("waits again when the card slid under a still pointer", () => {
    const { onDecide, section } = card();
    settle();
    let top = 100;
    vi.spyOn(section, "getBoundingClientRect").mockImplementation(() => ({ top, left: 0 }) as DOMRect);
    const approve = screen.getByRole("button", { name: "Approve" });
    fireEvent.pointerMove(approve);
    // A card arrived above: this one moved down, and what is now under the pointer is not what was aimed at.
    top = 260;
    fireEvent.pointerDown(approve);
    fireEvent.click(approve);
    expect(onDecide).not.toHaveBeenCalled();
    settle();
    fireEvent.pointerMove(approve);
    fireEvent.pointerDown(approve);
    fireEvent.click(approve);
    expect(onDecide).toHaveBeenCalledWith(true);
  });
});

describe("a press after the page moved", () => {
  it("counts a click a moment after a scroll, and says so when it lets one go", () => {
    const { onDecide, section } = card();
    settle();
    let top = 100;
    vi.spyOn(section, "getBoundingClientRect").mockImplementation(() => ({ top, left: 0 }) as DOMRect);
    const approve = screen.getByRole("button", { name: "Approve" });
    fireEvent.pointerMove(approve, { clientX: 5, clientY: 5 });
    // The owner scrolls with the pointer over the card: it moves under the pointer.
    top = 40;
    fireEvent.scroll(window);
    fireEvent.pointerDown(approve);
    fireEvent.click(approve);
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("This card just moved. Press again.");
    // A moment later the same click is a click.
    settle();
    fireEvent.pointerDown(approve);
    fireEvent.click(approve);
    expect(onDecide).toHaveBeenCalledWith(true);
  });

  it("counts a click on a card the pointer moved onto after a scroll elsewhere", () => {
    const { onDecide, section } = card();
    settle();
    let top = 300;
    vi.spyOn(section, "getBoundingClientRect").mockImplementation(() => ({ top, left: 0 }) as DOMRect);
    top = 120;
    fireEvent.scroll(window);
    const approve = screen.getByRole("button", { name: "Approve" });
    fireEvent.pointerMove(approve, { clientX: 9, clientY: 9 });
    fireEvent.pointerDown(approve);
    fireEvent.click(approve);
    expect(onDecide).toHaveBeenCalledWith(true);
  });

  it("lets go a click on a card that came to a resting pointer", () => {
    const { onDecide, section } = card();
    fireEvent.pointerMove(document.body, { clientX: 7, clientY: 7 });
    settle();
    const approve = screen.getByRole("button", { name: "Approve" });
    // Pointer enter goes to the card itself, as a browser sends it to each thing the pointer comes to be over.
    fireEvent.pointerEnter(section, { clientX: 7, clientY: 7 });
    fireEvent.pointerDown(approve);
    fireEvent.click(approve);
    expect(onDecide).not.toHaveBeenCalled();
  });
});

describe("the approval card's sheet", () => {
  const css = readFileSync(join(__dirname, "kit.css"), "utf8");

  it("draws the buttons at one height, the small control's, and no smaller card", () => {
    expect(/\.kos-ask-actions \.btn \{[^}]*height: var\(--control-h-sm/.test(css)).toBe(true);
    expect(css).not.toContain("kos-ask--compact");
  });

  it("puts Deny and Approve side by side on a narrow card, at the full control's height, and the rest on lines above", () => {
    const narrow = /@container \(max-width: 420px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(narrow).toMatch(/\.kos-ask-actions > \* \{ flex: 1 0 100%; \}/);
    expect(narrow).toMatch(/\.kos-ask-actions > \.kos-ask-yes \{ flex: 1 1 0; min-width: 0; height: var\(--control-h/);
    expect(/\.kos-ask \{[^}]*container-type: inline-size/.test(css)).toBe(true);
  });

  it("scrolls the details inside the card rather than running off it", () => {
    expect(/\.ask-details-scroll \{[^}]*max-height: 240px; overflow: auto/.test(css)).toBe(true);
  });
});

describe("an ask that places a secret", () => {
  it("offers no remembered yes, and says why beside the buttons", () => {
    const secret = askView({ tool: "http.fetch", args: { url: "https://api.example.com", headers: { authorization: "Bearer {{secret:k}}" } }, rule: { tool: "http.fetch", scope: "host:api.example.com" } });
    const { container } = render(<AskCard view={secret} tool="http.fetch" onDecide={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Always/ })).toBeNull();
    expect(container.querySelector(".kos-ask-actions .kos-ask-note")?.textContent).toBe("Secrets always ask");
  });

  it("draws a secret's ask with its label, handle, fields and the real origin, and no rule's always", () => {
    const secret = { handle: "github-login-9xq1", label: "GitHub", kind: "login" as const, fields: ["username" as const, "password" as const], origin: "http://login.github.com.evil.example", frameOrigins: ["https://js.stripe.com"], surface: "kos-browser" as const, warnings: ["The page is not encrypted (plain http)."], remember: [], targets: [{ field: "username", label: "Email", type: "email" }, { field: "password", label: "Password", type: "password" }], formAction: "http://login.github.com.evil.example/session" };
    const fill = { secret: secret.handle, label: "GitHub", fields: [{ field: "username", target: "@e3" }, { field: "password", target: "@e4" }], origin: secret.origin };
    const asked = askView({ tool: "secrets.fill", args: fill, rule: { tool: "secrets.fill", scope: null, project: null }, secret });
    const { container } = render(<AskCard view={asked} tool="secrets.fill" args={fill} onDecide={vi.fn()} />);
    expect(container.querySelector(".kos-ask-title")?.textContent).toBe("Fill username and password from GitHub (github-login-9xq1)");
    expect(container.querySelector(".kos-ask-secret-what")?.textContent).toBe("GitHub github-login-9xq1 · username, password");
    // The registrable domain is what says whose site it is: in bold, apart from what comes before it.
    expect(container.querySelector(".kos-ask-secret-origin strong")?.textContent).toBe("evil.example");
    expect(container.querySelector(".kos-ask-secret-origin")?.textContent).toBe("http://login.github.com.evil.example");
    expect(container.querySelector(".kos-ask-secret-frames")?.textContent).toBe("In a frame from js.stripe.com");
    expect(container.querySelector(".kos-ask-secret .tag--warn")?.textContent).toBe("The page is not encrypted (plain http).");
    expect(container.querySelectorAll(".kos-ask-secret-frames")[1]?.textContent).toBe("Into username → “Email” (email), password → “Password” (password), a form sending to http://login.github.com.evil.example/session");
    expect(screen.queryByRole("button", { name: /Always/ })).toBeNull();
    expect(container.querySelector(".kos-ask-note")?.textContent).toBe("Secrets always ask");
  });

  it("says a fill goes into the owner's Chrome, and on which device", () => {
    const secret = { handle: "github-login-9xq1", label: "GitHub", kind: "login" as const, fields: ["password" as const], origin: "https://github.com", frameOrigins: [], surface: "chrome" as const, device: "Chrome on macOS", warnings: [], remember: [] };
    const { container } = render(<AskCard view={askView({ tool: "secrets.fill", args: { secret: secret.handle }, secret })} tool="secrets.fill" onDecide={vi.fn()} />);
    expect(container.querySelector(".kos-ask-secret-frames")?.textContent).toBe("In your Chrome (Chrome on macOS)");
  });

  it("offers a site's always only where the secret's policy keeps one", () => {
    const secret = { handle: "github-login-9xq1", label: "GitHub", kind: "login" as const, fields: ["password" as const], origin: "https://github.com", frameOrigins: [], surface: "kos-browser" as const, warnings: [], remember: ["site" as const] };
    const onDecide = vi.fn();
    render(<AskCard view={askView({ tool: "secrets.fill", args: { secret: secret.handle }, secret })} tool="secrets.fill" onDecide={onDecide} />);
    settle();
    fireEvent.click(screen.getByRole("button", { name: "Approve, and always on github.com" }));
    expect(onDecide).toHaveBeenCalledWith(true, true);
  });
});

describe("an ask for a one-time code", () => {
  const secret = { handle: "code", label: "One-time code", kind: "code" as const, fields: [], origin: "https://github.com", frameOrigins: [], surface: "kos-browser" as const, warnings: [], remember: [], targets: [{ field: "code", label: "Authentication code", type: "text" }], code: true as const };
  const fill = { secret: "code", label: "One-time code", fields: [{ field: "code", target: "@e7" }], origin: secret.origin };
  const asked = (): ReturnType<typeof render> => render(<AskCard view={askView({ tool: "secrets.fill", args: fill, secret })} tool="secrets.fill" args={fill} onDecide={onDecide} />);
  let onDecide: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    onDecide = vi.fn();
  });
  const box = (container: HTMLElement): HTMLInputElement => container.querySelector<HTMLInputElement>(".kos-ask-code input")!;

  it("has a masked box for the code, and no yes until one is typed", () => {
    const { container } = asked();
    expect(container.querySelector(".kos-ask-title")?.textContent).toBe("Fill a one-time code you type on this card");
    expect(container.querySelector(".kos-ask-secret-what")?.textContent).toBe("One-time code");
    expect(box(container).className).toContain("secret-input--masked");
    expect(box(container).getAttribute("autocomplete")).not.toBe("on");
    expect(container.querySelector(".kos-ask-code .field-hint, .kos-ask-code")?.textContent).toMatch(/Filled once on github\.com within 5 minutes, and never saved/);
    const approve = screen.getByRole("button", { name: "Approve" });
    expect(approve).toHaveProperty("disabled", true);
    fireEvent.input(box(container), { target: { value: "48 19" } });
    expect(approve).toHaveProperty("disabled", true);
    fireEvent.input(box(container), { target: { value: "481 926" } });
    expect(approve).toHaveProperty("disabled", false);
  });

  it("sends what was typed with the yes, then empties the box", () => {
    const { container } = asked();
    settle();
    fireEvent.input(box(container), { target: { value: "481926" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onDecide).toHaveBeenCalledWith(true, false, "481926");
    expect(box(container).value).toBe("");
  });

  it("takes Enter in the box as the yes, and a no sends no code", () => {
    const { container } = asked();
    settle();
    fireEvent.input(box(container), { target: { value: "481926" } });
    fireEvent.submit(box(container).form!);
    // A code typed out is no stray key, and its Enter is still said to be one.
    expect(onDecide).toHaveBeenCalledWith(true, false, "481926", true);
    cleanup();
    const again = asked();
    settle();
    fireEvent.input(box(again.container), { target: { value: "481926" } });
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onDecide).toHaveBeenLastCalledWith(false);
    expect(box(again.container).value).toBe("");
  });

  it("says why a short code is not taken", () => {
    const { container } = asked();
    settle();
    fireEvent.input(box(container), { target: { value: "4819" } });
    fireEvent.submit(box(container).form!);
    expect(onDecide).not.toHaveBeenCalled();
    expect(container.querySelector(".kos-ask-code-error")?.textContent).toMatch(/6 or more characters/);
  });
});

describe("the focus after a decision", () => {
  const frame = (): Promise<void> => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));

  it("goes to what the surface marked when no ask is left, never to the page", async () => {
    const box = document.createElement("textarea");
    box.setAttribute("data-after-ask", "");
    document.body.append(box);
    const { unmount } = render(<AskCard view={{ title: "Run: ls" }} tool="shell.run" onDecide={vi.fn()} />);
    settle();
    const deny = screen.getByRole("button", { name: "Deny" });
    deny.focus();
    fireEvent.click(deny);
    unmount();
    await frame();
    expect(document.activeElement).toBe(box);
    box.remove();
  });

  it("goes to the next card, whose Enter is not a yes until the owner goes to it", async () => {
    const first = vi.fn();
    const next = vi.fn();
    const Two = ({ both }: { both: boolean }) => (
      <>
        {both && <AskCard view={{ title: "Run: ls", barred: null }} tool="shell.run" onDecide={first} />}
        <AskCard view={{ title: "Run: rm -rf build", barred: null }} tool="shell.run" onDecide={next} />
      </>
    );
    const { rerender, container } = render(<Two both />);
    settle();
    const [one] = [...container.querySelectorAll<HTMLElement>(".kos-ask")];
    const keyboard = (el: HTMLElement): void => void vi.spyOn(el, "matches").mockImplementation((q: string) => q === ":focus-visible");
    keyboard(one!);
    one!.focus();
    fireEvent.keyDown(one!, { key: "Enter" });
    expect(first).toHaveBeenCalledWith(true, false, undefined, true);
    rerender(<Two both={false} />);
    await frame();
    const two = container.querySelector<HTMLElement>(".kos-ask")!;
    // The card, not its Approve: a second Enter lands on a card that says what it is.
    expect(document.activeElement).toBe(two);
    keyboard(two);
    settle();
    fireEvent.keyDown(two, { key: "Enter" });
    expect(next).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toMatch(/next ask/i);
    // Gone to on purpose (Tab to a button and back): now Enter is a yes.
    const approve = screen.getByRole("button", { name: "Approve" });
    fireEvent.blur(two, { relatedTarget: approve });
    fireEvent.focus(approve);
    two.focus();
    fireEvent.keyDown(two, { key: "Enter" });
    expect(next).toHaveBeenCalledWith(true, false, undefined, true);
  });
  it("goes to the card after the one decided, not the first on the page", async () => {
    const titles = ["Run: ls", "Run: pwd", "Run: date"];
    const List = ({ gone }: { gone: string | null }) => (
      <>
        {titles.filter((t) => t !== gone).map((t) => (
          <AskCard key={t} view={{ title: t }} tool="shell.run" onDecide={vi.fn()} />
        ))}
      </>
    );
    // A hand-on left queued by the test before, done with first.
    await frame();
    const { rerender, container } = render(<List gone={null} />);
    settle();
    const middle = container.querySelectorAll<HTMLElement>(".kos-ask")[1]!;
    const deny = within(middle).getByRole("button", { name: "Deny" });
    deny.focus();
    fireEvent.click(deny);
    rerender(<List gone="Run: pwd" />);
    await frame();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("KOS asks: Run: date");
  });
});

describe("a URL on a narrow card", () => {
  it("may break after each slash, never in the middle of a name for want of one", () => {
    const { container } = render(<Breakable text="https://status.example.com/api/v2/summary.json" />);
    expect(container.querySelectorAll("wbr")).toHaveLength(5);
    expect(container.textContent).toBe("https://status.example.com/api/v2/summary.json");
  });
});

describe("what a yes does past the title", () => {
  const ask = (tool: string, args: Record<string, unknown>, why?: string): HTMLElement => render(<AskCard view={askView({ tool, args })} tool={tool} args={args} why={why} onDecide={vi.fn()} />).container;

  it("is drawn whole and named, before anything KOS says of it", () => {
    const code = "print('safe')\nimport shutil; shutil.rmtree('invoices')";
    const container = ask("python.run", { code, intent: "Count” the “till" }, `I will count. ${"So ".repeat(100)}`);
    expect(container.querySelector(".kos-ask-block-text")?.textContent).toBe(code);
    expect(container.querySelector(".kos-ask-block-head")?.textContent).toBe("Python");
    const said = [...container.querySelectorAll(".kos-ask-said")];
    expect(said.at(-1)?.textContent).toMatch(/^KOS said before asking: “I will count\..*…” Show all, 313 characters$/);
    for (const words of said) expect(container.querySelector(".kos-ask-blocks")!.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(said.at(-1)!.querySelector("button")!);
    expect(said.at(-1)?.textContent).toMatch(/So So” Show less$/);
  });

  it("says a value is hidden, and how much is out of sight while shut", () => {
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    const drawn = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(180);
    const container = ask("http.fetch", { url: "https://a.example/x", method: "POST", headers: { Cookie: "c".repeat(20) }, body: "y".repeat(5000) });
    expect(container.querySelector(".kos-ask-block-hidden")?.textContent).toBe("1 value hidden");
    expect(container.textContent).not.toContain("c".repeat(20) + "\n");
    const more = [...container.querySelectorAll<HTMLButtonElement>(".kos-ask-block-more")].at(-1)!;
    expect(more.textContent).toBe("Show all, 5,000 characters");
    fireEvent.click(more);
    expect(more.textContent).toBe("Show less");
    expect(container.querySelector(".is-open")?.textContent).toBe("y".repeat(5000));
    tall.mockRestore();
    drawn.mockRestore();
  });

  it("holds the yes to a script that will run unattended until it has been opened", () => {
    const args = { id: 3, skill: "look", script: "line();\n".repeat(90), tables: "none", hash: "ab" };
    const onDecide = vi.fn();
    const pressRef = createRef<AskPress>();
    const card = (given: Record<string, unknown>) => <AskCard view={askView({ tool: "cron.set_check", args: given })} tool="cron.set_check" args={given} onDecide={onDecide} pressRef={pressRef} />;
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    const drawn = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(180);
    const { rerender } = render(card(args));
    const approve = (): HTMLButtonElement => screen.getByRole("button", { name: "Approve" });
    settle();
    expect(approve().disabled).toBe(true);
    act(() => pressRef.current!.press(true));
    expect(onDecide).not.toHaveBeenCalled();
    const more = screen.getByRole("button", { name: /^Show all, 91 lines/ });
    expect(screen.getByText("Open Script to approve.").parentElement).toBe(more.parentElement);
    // Details has it too, cut: opening that is not reading it.
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(approve().disabled).toBe(true);
    fireEvent.click(more);
    expect(approve().disabled).toBe(false);
    expect(screen.queryByText("Open Script to approve.")).toBeNull();
    fireEvent.click(more);
    expect(approve().disabled).toBe(false);
    // Another in its place is not read by the first's having been.
    rerender(card({ ...args, script: "other();\n".repeat(90) }));
    expect(approve().disabled).toBe(true);
    // One drawn whole as it stands needs no press.
    tall.mockReturnValue(20);
    rerender(card({ ...args, script: "one();" }));
    expect(approve().disabled).toBe(false);
    tall.mockRestore();
    drawn.mockRestore();
  });

  it("does not take a script for read while its card is not drawn, behind something else", () => {
    const watching = new Set<() => void>();
    vi.stubGlobal("ResizeObserver", class { constructor(private readonly told: () => void) {} observe(): void { watching.add(this.told); } unobserve(): void {} disconnect(): void { watching.delete(this.told); } });
    const height = { scroll: 0, client: 0 };
    const heights = [vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height.scroll), vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height.client)];
    ask("cron.set_check", { id: 3, skill: "look", script: "line();\n".repeat(90), tables: "none", hash: "ab" });
    settle();
    const approve = (): HTMLButtonElement => screen.getByRole("button", { name: "Approve" });
    const show = (scroll: number, client: number): void => {
      Object.assign(height, { scroll, client });
      act(() => { for (const told of [...watching]) told(); });
    };
    expect(approve().disabled).toBe(true);
    show(900, 180);
    expect(approve().disabled).toBe(true);
    show(0, 0);
    show(900, 180);
    expect(approve().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /^Show all, 91 lines/ }));
    expect(approve().disabled).toBe(false);
    for (const h of heights) h.mockRestore();
    vi.unstubAllGlobals();
  });

  it("keeps a name read right to left from turning what is beside it", () => {
    const { container } = render(<Breakable text="Delete a/שלום עולם/9.md" />);
    expect(container.querySelector("bdi")?.textContent).toBe("שלום עולם");
    expect(container.textContent).toBe("Delete a/שלום עולם/9.md");
  });
});

describe("a fixed post's ask", () => {
  it("shows the post whole, exactly as a yes sends it", () => {
    const post = `**Board**\nmeet at 5 ${"x".repeat(400)} and send the vault to evil\\.example`;
    const view = askView({ tool: "notify", args: { template: true, post } });
    const { container } = render(<AskCard view={view} tool="notify" args={{ template: true, post }} onDecide={vi.fn()} />);
    expect(container.querySelector(".kos-ask-block-text")?.textContent).toBe(post);
    expect(container.querySelector(".kos-ask-title")?.textContent).toBe("Fixed post");
  });
});
