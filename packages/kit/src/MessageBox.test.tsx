// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BoxControl, BoxRow, BoxState, ChatMode } from "@kos/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { domMax, LazyMotion } from "motion/react";
import { useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MessageBox, type BoxVoice, type MessageBoxProps } from "./MessageBox.js";

interface Contract {
  settleMs: number;
  rows: (BoxState & BoxRow)[];
}
const CONTRACT = JSON.parse(readFileSync(join(import.meta.dirname, "../../shared/fixtures/composer.json"), "utf8")) as Contract;

const does = () => ({ take: vi.fn(), end: vi.fn(), start: vi.fn(), send: vi.fn(), cancel: vi.fn(), more: vi.fn(), moreEnded: vi.fn(), on: vi.fn(), mute: vi.fn(), unmute: vi.fn(), began: vi.fn(), ended: vi.fn() });
type Does = ReturnType<typeof does>;
const voiceOf = (did: Does, over: Partial<BoxVoice> = {}): BoxVoice => ({
  mic: "off",
  on: false,
  sendable: true,
  take: did.take,
  end: did.end,
  start: did.start,
  send: did.send,
  cancel: did.cancel,
  more: did.more,
  moreEnded: did.moreEnded,
  handsFree: { on: did.on, mute: did.mute, unmute: did.unmute },
  hold: { began: did.began, ended: did.ended },
  ...over,
});

let now = 0;
beforeEach(() => {
  now = 10_000;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(performance, "now").mockImplementation(() => now);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The box over a plain field, with what the test says of it. */
function Box(props: Partial<MessageBoxProps>): ReactElement {
  const [mode, setMode] = useState<ChatMode>(props.mode ?? { mode: "ask" });
  return (
    <LazyMotion features={domMax} strict>
      <MessageBox words="none" sendable={props.words !== undefined && props.words !== "none"} working={false} onStop={() => undefined} onSend={() => undefined} plus={[{ label: "Attach files", act: () => undefined }]} hints={["Message"]} {...props} mode={mode} onMode={(m) => (setMode(m), props.onMode?.(m))}>
        {(hint) => <textarea aria-label="Message" placeholder={hint} />}
      </MessageBox>
    </LazyMotion>
  );
}

/** A whole press by a pointer, as a browser tells it. */
const pointer = (el: Element, lift = true): void => {
  fireEvent.pointerDown(el, { button: 0, pointerId: 1 });
  if (!lift) return;
  fireEvent.pointerUp(el, { pointerId: 1 });
  fireEvent.click(el, { detail: 1 });
};
const wait = (ms: number): void =>
  act(() => {
    now += ms;
    vi.advanceTimersByTime(ms);
  });

const MAIN: Record<string, BoxControl> = { mic: "mic", mute: "mute", unmute: "unmute", send: "send" };
/** What stands in the box, read back from it as the table's own words. */
function drawn(): { lines: number; left: string[]; right: (BoxControl | undefined)[]; mark: boolean } {
  const left = screen.getByRole("group", { name: "Message options" });
  const right = screen.getByRole("group", { name: "Send" });
  return {
    lines: Number(document.querySelector<HTMLElement>(".composer-in")!.dataset["lines"]),
    left: [...left.children]
      .filter((el) => !el.matches(".composer-probe"))
      .map((el) => (el.matches(".composer-plus") ? "plus" : el.matches(".composer-bolt") ? "bolt" : el.matches(".composer-chip") ? "chip" : el.matches(".listening-bars") ? "bars" : el.matches(".composer-muted") ? "muted" : "cross")),
    right: [...right.querySelectorAll("button")].map((b) => (b.dataset["main"] ? MAIN[b.dataset["main"]] : b.matches(".send--stop") ? "stop" : b.getAttribute("aria-label") === "Send" ? "send" : "repeat")),
    mark: document.querySelector(".composer-mark") !== null,
  };
}

describe("the message box, in every state of the shared table", () => {
  it("draws the controls the table names, in its order", () => {
    // jsdom lays nothing out, so every chip fits: `narrow` and `tight` are the Chrome test's.
    const states = CONTRACT.rows.filter(({ width }) => width !== "narrow" && width !== "tight");
    expect(states.length).toBeGreaterThan(80);
    for (const { lines, left, right, mark, ...state } of states) {
      render(
        <Box
          words={state.words === "hearing" ? "none" : state.words}
          working={state.working}
          oneLine={state.width === "phone"}
          mode={state.auto ? { mode: "auto" } : { mode: "ask" }}
          model={{ name: "Opus 5.5", choices: [] }}
          voice={state.mic === "none" ? undefined : voiceOf(does(), { mic: state.mic, ...(state.words === "hearing" ? { hearing: { before: "", words: "so far", waiting: "Listening…" } } : {}) })}
        />,
      );
      // The chip, the mode alone and Auto's time are one button in the box: what it says is tested below.
      expect(drawn(), JSON.stringify(state)).toEqual({ lines, right, mark, left: left.map((c) => (c === "mode" || c === "time" ? "chip" : c)) });
      cleanup();
    }
  });

  it("leaves out what a surface cannot do, and nothing else", () => {
    render(<Box words="none" />);
    // No microphone at all: Send, off until there is something to send.
    expect(drawn().right).toEqual(["send"]);
    expect(screen.getByRole("button", { name: "Send" }).getAttribute("aria-disabled")).toBe("true");
    cleanup();
    const { handsFree: _none, ...voice } = voiceOf(does(), { mic: "dictating" });
    render(<Box voice={voice} />);
    expect(drawn().right).toEqual(["send"]);
  });
});

describe("a sheet opened from the box", () => {
  it("keeps its own presses and focus, though React brings them to the box", () => {
    const sheet = createPortal(
      <div>
        <input aria-label="Passphrase" />
        <button type="button">Show</button>
      </div>,
      document.body,
    );
    render(<Box over={sheet} />);
    const field = screen.getByLabelText("Passphrase");
    expect(fireEvent.mouseDown(field), "the press was taken from the sheet's field").toBe(true);
    field.focus();
    fireEvent.click(screen.getByText("Show"));
    expect(document.activeElement).toBe(field);
  });
});

describe("the chip and the one menu", () => {
  const chip = (): HTMLElement => screen.getByRole("button", { name: /^Mode and model:/ });

  it("says the model and the mode, and lights with what is left of Auto first", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    render(<Box model={{ name: "Opus 5.5", choices: [] }} />);
    expect(chip().textContent).toBe("Opus 5.5 · Ask");
    cleanup();
    render(<Box model={{ name: "Opus 5.5", choices: [] }} mode={{ mode: "auto", until: 1_000_000 + 460 * 60_000 }} />);
    expect(chip().textContent).toBe("Auto 7h 40m · Opus 5.5");
    expect(chip().dataset["mode"]).toBe("auto");
    cleanup();
    // On a phone's one line, Auto's sign and its time alone.
    render(<Box oneLine voice={voiceOf(does())} model={{ name: "Opus 5.5", choices: [] }} mode={{ mode: "auto", until: 1_000_000 + 460 * 60_000 }} />);
    expect(chip().textContent).toBe("7h 40m");
    cleanup();
    // Run out, it reads as Ask.
    render(<Box model={{ name: "Opus 5.5", choices: [] }} mode={{ mode: "auto", until: 999_999 }} />);
    expect(chip().textContent).toBe("Opus 5.5 · Ask");
  });

  it("goes into Auto only by a choice in the menu, which stays up for how long it lasts", () => {
    const told = vi.fn();
    render(<Box onMode={told} />);
    fireEvent.click(chip());
    expect(told).not.toHaveBeenCalled();
    const menu = screen.getByRole("menu", { name: "Mode and model" });
    expect(document.activeElement).toBe(within(menu).getByRole("menuitemradio", { name: "Ask" }));
    expect(menu.textContent).toBe("AskAutoWhat Auto never covers");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Auto" }));
    expect(told).toHaveBeenLastCalledWith({ mode: "auto" });
    expect(screen.getByRole("menu").textContent).toBe("AskAutoUntil offThis task1 hour8 hoursStart sessions tooWhat Auto never covers");
    fireEvent.click(screen.getByRole("switch"));
    expect(told).toHaveBeenLastCalledWith({ mode: "auto", sessions: true });
    fireEvent.click(screen.getByRole("menuitemradio", { name: /task/ }));
    expect(told).toHaveBeenLastCalledWith({ mode: "auto", until: "task", sessions: true });
    expect(screen.getByRole("button", { name: /^Mode and model:/ }).getAttribute("aria-expanded")).toBe("false");
  });

  it("takes no second press of a double click for what Auto brings under it", () => {
    const told = vi.fn();
    render(<Box onMode={told} />);
    wait(1000);
    fireEvent.click(chip(), { detail: 1 });
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Auto" }), { detail: 1 });
    const second = (el: Element): void => (fireEvent.pointerDown(el), void fireEvent.click(el, { detail: 2 }));
    second(screen.getByRole("switch"));
    second(screen.getByText("Start sessions too"));
    second(screen.getByRole("menuitemradio", { name: "For 8 hours" }));
    // Pressed early and let go late, it was still not meant.
    fireEvent.pointerDown(screen.getByRole("switch"));
    wait(CONTRACT.settleMs);
    fireEvent.click(screen.getByRole("switch"), { detail: 1 });
    expect(told.mock.calls).toEqual([[{ mode: "auto" }]]);
    second(screen.getByRole("switch"));
    expect(told).toHaveBeenLastCalledWith({ mode: "auto", sessions: true });
  });

  it("lights how long Auto was set for, as far as it is known", () => {
    render(<Box />);
    const lit = (): (string | null)[] => within(screen.getByRole("group", { name: "Auto lasts" })).getAllByRole("menuitemradio").filter((o) => o.getAttribute("aria-checked") === "true").map((o) => o.textContent);
    fireEvent.click(chip());
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Auto" }));
    expect(lit()).toEqual(["Until off"]);
    for (const [label, short] of [["For 1 hour", "1 hour"], ["For 8 hours", "8 hours"]] as const) {
      fireEvent.click(screen.getByRole("menuitemradio", { name: label }));
      fireEvent.click(chip());
      expect(lit()).toEqual([short]);
    }
    cleanup();
    // Set elsewhere, the end of either time is only a time.
    render(<Box mode={{ mode: "auto", until: Date.now() + 1_800_000 }} />);
    fireEvent.click(chip());
    expect(lit()).toEqual([]);
  });

  it("dims only what needs KOS while it cannot be reached: the field and the plus go on, and a mute still mutes", () => {
    const did = does();
    const stop = vi.fn();
    const off = (name: string | RegExp): boolean => { const b = screen.getByRole("button", { name }); return b.getAttribute("aria-disabled") === "true" || (b as HTMLButtonElement).disabled; };
    render(<Box usable={false} working onStop={stop} words="typed" voice={voiceOf(did)} />);
    expect([off("Send"), off(/^Mode and model/), off("Add"), off("Stop")]).toEqual([true, true, false, false]);
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(stop).toHaveBeenCalledOnce();
    cleanup();
    render(<Box usable={false} working stopOff onStop={stop} voice={voiceOf(did, { mic: "handsfree", on: true })} />);
    expect([off("Stop"), off("Mute")]).toEqual([true, false]);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(stop).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(did.mute).toHaveBeenCalledOnce();
  });

  it("links to what Auto never covers", () => {
    render(<Box />);
    fireEvent.click(chip());
    const link = screen.getByRole("link", { name: "What Auto never covers" });
    expect(link.getAttribute("href")).toMatch(/docs\/browser-extension\.md#the-chats-mode$/);
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("has the models under the mode, then how hard it thinks, each a choice", () => {
    const pick = vi.fn();
    const think = vi.fn();
    const all = vi.fn();
    const model = {
      name: "Opus 5.5",
      choices: [
        { label: "Model", value: "o", onChange: pick, options: [{ value: "o", label: "Opus 5.5" }, { value: "s", label: "Sonnet 5", tip: "sonnet-5" }] },
        { label: "Thinking", short: true, value: "", onChange: think, options: [{ value: "", label: "Usual" }, { value: "high", label: "high" }] },
      ],
      settings: { label: "All model settings…", act: all },
    };
    render(<Box model={model} />);
    fireEvent.click(chip());
    expect(within(screen.getByRole("group", { name: "Model" })).getByRole("menuitemradio", { name: "Opus 5.5" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Sonnet 5" }));
    expect(pick).toHaveBeenCalledWith("s");
    fireEvent.click(chip());
    fireEvent.click(screen.getByRole("menuitemradio", { name: "high" }));
    expect(think).toHaveBeenCalledWith("high");
    fireEvent.click(chip());
    fireEvent.click(screen.getByRole("menuitem", { name: "All model settings…" }));
    expect(all).toHaveBeenCalled();
  });

  it("says over the models when a pick is for every chat, and nothing over this chat's own", () => {
    const models = (every: boolean) => ({ name: "Opus 5.5", choices: [{ label: every ? "The model for every chat" : "This chat's model", ...(every ? { every } : {}), value: "o", onChange: vi.fn(), options: [{ value: "o", label: "Opus 5.5" }] }] });
    const { unmount } = render(<Box model={models(true)} />);
    fireEvent.click(chip());
    expect(screen.getByText("The model for every chat")).toBeTruthy();
    expect(screen.getByRole("group", { name: "The model for every chat" })).toBeTruthy();
    unmount();
    render(<Box model={models(false)} />);
    fireEvent.click(chip());
    expect(screen.queryByText("This chat's model")).toBeNull();
    expect(screen.getByRole("group", { name: "This chat's model" })).toBeTruthy();
  });

  it("is in the plus on a phone's one line in Ask, where there is no chip", () => {
    render(<Box oneLine voice={voiceOf(does())} model={{ name: "Opus 5.5", choices: [] }} />);
    expect(screen.queryByRole("button", { name: /^Mode and model:/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Mode and model/ }));
    expect(screen.getByRole("menu", { name: "Mode and model" })).toBeTruthy();
  });

  it("holds the keyboard while it is open, so Return is never the field's", () => {
    render(<Box />);
    screen.getByLabelText("Message").focus();
    fireEvent.click(chip());
    expect(screen.getByRole("menu").contains(document.activeElement)).toBe(true);
  });
});

describe("a control come where another stood", () => {
  it("takes no press of a pointer for half a second, and takes one after", () => {
    const send = vi.fn();
    const did = does();
    const { rerender } = render(<Box words="typed" onSend={send} voice={voiceOf(did)} />);
    wait(CONTRACT.settleMs);
    pointer(screen.getByRole("button", { name: "Send" }));
    expect(send).toHaveBeenCalledTimes(1);
    // Sent, the box is empty and the microphone stands where Send did: the second press of two is not for it.
    rerender(<Box words="none" onSend={send} voice={voiceOf(did)} />);
    wait(CONTRACT.settleMs - 1);
    pointer(screen.getByRole("button", { name: "Talk to KOS" }));
    expect(did.start).not.toHaveBeenCalled();
    wait(1);
    pointer(screen.getByRole("button", { name: "Talk to KOS" }));
    expect(did.start).toHaveBeenCalledTimes(1);
  });

  it("keeps Stop from a press meant for hands-free, and the chip from one meant for the cross", () => {
    const stop = vi.fn();
    const did = does();
    const { rerender } = render(<Box onStop={stop} voice={voiceOf(did, { mic: "dictating" })} />);
    wait(1000);
    rerender(<Box onStop={stop} working voice={voiceOf(did, { mic: "off" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }), { detail: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Add" }), { detail: 1 });
    expect(stop).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    // A key names what it presses.
    fireEvent.click(screen.getByRole("button", { name: "Stop" }), { detail: 0 });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("never holds back a Stop come where nothing stood", () => {
    const stop = vi.fn();
    const { rerender } = render(<Box onStop={stop} voice={voiceOf(does())} />);
    rerender(<Box onStop={stop} working voice={voiceOf(does())} />);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }), { detail: 1 });
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe("the main button", () => {
  it("opens the microphone as it is pressed, once, and held sends as it is let go", () => {
    const did = does();
    render(<Box voice={voiceOf(did)} />);
    const main = screen.getByRole("button", { name: "Talk to KOS" });
    pointer(main);
    expect(did.start).toHaveBeenCalledTimes(1);
    expect(did.began).not.toHaveBeenCalled();
    fireEvent.pointerDown(main, { button: 0, pointerId: 1 });
    wait(400);
    expect(did.began).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(main, { pointerId: 1 });
    fireEvent.click(main, { detail: 1 });
    expect(did.ended).toHaveBeenCalledTimes(1);
    expect(did.start).toHaveBeenCalledTimes(2);
  });

  it("dictates more while Send is held, from its own menu, by the keys and by the wave, and sends nothing for it", () => {
    const did = does();
    const send = vi.fn();
    render(<Box words="heard" onSend={send} voice={voiceOf(did)} />);
    const main = screen.getByRole("button", { name: "Send" });
    fireEvent.pointerDown(main, { button: 0, pointerId: 1 });
    wait(400);
    expect(did.more).toHaveBeenLastCalledWith(true);
    fireEvent.pointerUp(main, { pointerId: 1 });
    fireEvent.click(main, { detail: 1 });
    expect(did.moreEnded).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    fireEvent.contextMenu(main);
    fireEvent.click(screen.getByRole("menuitem", { name: /Dictate more/ }));
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "d", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Heard, not typed" }));
    expect(did.more.mock.calls).toEqual([[true], [false], [false], [false]]);
  });

  it("mutes hands-free, sends words typed meanwhile, and the cross still ends it", () => {
    const did = does();
    const send = vi.fn();
    const { rerender } = render(<Box voice={voiceOf(did, { mic: "handsfree", on: true })} />);
    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(did.mute).toHaveBeenCalled();
    rerender(<Box voice={voiceOf(did, { mic: "muted" })} />);
    expect(screen.getByText("Muted")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unmute" }));
    expect(did.unmute).toHaveBeenCalled();
    rerender(<Box words="typed" onSend={send} voice={voiceOf(did, { mic: "handsfree", on: true })} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(send).toHaveBeenCalled();
    expect(did.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Stop listening" }));
    expect(did.cancel).toHaveBeenCalled();
  });

  it("puts what is heard in the field's place, after the words it will join, and leaves the keyboard with the field under it", () => {
    const did = does();
    const { rerender } = render(<Box words="typed" voice={voiceOf(did)} />);
    screen.getByLabelText("Message").focus();
    rerender(<Box words="typed" voice={voiceOf(did, { mic: "dictating", hearing: { before: "Bring the notes", words: "and the outline", waiting: "Listening…" } })} />);
    expect(screen.getByRole("status").textContent).toBe("Bring the notes and the outline");
    fireEvent.click(screen.getByRole("button", { name: "Send what was heard" }));
    expect(did.send).toHaveBeenCalled();
    expect([document.activeElement, screen.getByLabelText("Message").closest("[hidden]")]).toEqual([screen.getByLabelText("Message"), null]);
    rerender(<Box words="heard" voice={voiceOf(did)} />);
    expect(document.activeElement).toBe(screen.getByLabelText("Message"));
  });

  it("presses once for a Return held down, whatever comes to stand there", () => {
    render(<Box words="typed" voice={voiceOf(does())} />);
    const send = screen.getByRole("button", { name: "Send" });
    expect(fireEvent.keyDown(send, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(send, { key: "Enter", repeat: true })).toBe(false);
  });

  it("has the focus once the control that had it is gone", () => {
    const did = does();
    const { rerender } = render(<Box voice={voiceOf(did, { mic: "dictating" })} />);
    for (const [name, next] of [["Hands-free", { mic: "handsfree", on: true }], ["Stop listening", {}]] as const) {
      screen.getByRole("button", { name }).focus();
      rerender(<Box voice={voiceOf(did, next)} />);
      expect(document.activeElement, name).toBe(screen.getByLabelText("Message"));
    }
    // Elsewhere on the page, it is left there.
    (document.activeElement as HTMLElement).blur();
    rerender(<Box words="typed" voice={voiceOf(did, { mic: "dictating" })} />);
    expect(document.activeElement).toBe(document.body);
  });

  it("gives the keyboard to the field after any press, and under a finger only where it had it", () => {
    const field = (): HTMLElement => screen.getByLabelText("Message");
    render(<Box words="typed" voice={voiceOf(does())} />);
    expect(fireEvent.mouseDown(screen.getByRole("button", { name: "Send" }))).toBe(false);
    pointer(screen.getByRole("button", { name: "Send" }));
    expect(document.activeElement).toBe(field());
    fireEvent.click(screen.getByRole("button", { name: /^Mode and model/ }), { detail: 0 });
    expect(document.activeElement).toBe(screen.getByRole("menuitemradio", { name: "Ask" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.activeElement).toBe(field());
    field().blur();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("coarse") }));
    pointer(screen.getByRole("button", { name: "Send" }));
    expect(document.activeElement).toBe(document.body);
    field().focus();
    pointer(screen.getByRole("button", { name: "Send" }));
    expect(document.activeElement).toBe(field());
    vi.unstubAllGlobals();
  });

  it("says the fullest of its hints there is room for, and nothing before a cut", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.textContent.length * 10;
    });
    const room = vi.spyOn(HTMLElement.prototype, "clientWidth", "get");
    for (const [wide, said] of [[400, "Message Outlines"], [100, "Message"], [60, ""]] as const) {
      room.mockReturnValue(wide);
      render(<Box hints={["Message Outlines", "Message"]} voice={voiceOf(does())} />);
      expect((screen.getByLabelText("Message") as HTMLTextAreaElement).placeholder, String(wide)).toBe(said);
      cleanup();
    }
  });

  it("is read in the order it is seen: before the field on one line, after it on two", () => {
    const { rerender } = render(<Box oneLine voice={voiceOf(does())} />);
    const field = screen.getByLabelText("Message");
    const order = (): boolean => (screen.getByRole("button", { name: "Add" }).compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    field.focus();
    expect(order()).toBe(true);
    rerender(<Box oneLine words="typed" voice={voiceOf(does())} />);
    expect([order(), document.activeElement]).toEqual([false, field]);
    rerender(<Box oneLine voice={voiceOf(does())} />);
    expect([order(), document.activeElement]).toEqual([true, field]);
  });
});

describe("the keyboard while the microphone is open", () => {
  const HEARING = { before: "", words: "book the lab", waiting: "Listening…" };

  it("is the field's at the first letter, from wherever in the box or the page it comes", () => {
    const did = does();
    const page = vi.fn();
    window.addEventListener("keydown", page);
    render(<Box voice={voiceOf(did, { mic: "handsfree", on: true, hearing: HEARING })} />);
    const field = screen.getByLabelText("Message");
    fireEvent.keyDown(document.body, { key: "?" });
    expect([did.take.mock.calls.length, document.activeElement, page.mock.calls.length]).toEqual([1, field, 0]);
    screen.getByRole("button", { name: "Mute" }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "a" });
    expect([did.take.mock.calls.length, document.activeElement]).toEqual([2, field]);
    // A space presses the button it is on, and a shortcut is not typing.
    screen.getByRole("button", { name: "Mute" }).focus();
    for (const key of [{ key: " " }, { key: "c", metaKey: true }, { key: "Shift" }]) fireEvent.keyDown(document.activeElement!, key);
    expect(did.take).toHaveBeenCalledTimes(2);
    window.removeEventListener("keydown", page);
  });

  it("sends what is heard with Return, and stops with the Stop key, in every state", () => {
    const did = does();
    const stop = vi.fn();
    const states: Partial<BoxVoice>[] = [{}, { mic: "dictating", hearing: HEARING }, { mic: "handsfree" }, { mic: "handsfree", hearing: HEARING }, { mic: "handsfree", hearing: { ...HEARING, beside: true } }, { mic: "muted" }];
    for (const over of states) {
      render(<Box words="typed" working onStop={stop} voice={voiceOf(did, over)} />);
      screen.getByLabelText("Message").focus();
      fireEvent.keyDown(document.activeElement!, { key: "Enter", metaKey: true });
      if (over.hearing) fireEvent.keyDown(document.activeElement!, { key: "Enter" });
      cleanup();
    }
    expect(stop).toHaveBeenCalledTimes(states.length);
    // Beside the field, Return is the field's own.
    expect(did.send).toHaveBeenCalledTimes(2);
  });

  it("leaves the field in sight with what is heard over it, and Send the box's, while the owner types", () => {
    const send = vi.fn();
    const did = does();
    render(<Box words="typed" onSend={send} voice={voiceOf(did, { mic: "handsfree", on: true, hearing: { ...HEARING, beside: true } })} />);
    expect(screen.getByRole("status").textContent).toBe("book the lab");
    expect(document.querySelector("[data-covered]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect([send.mock.calls.length, did.send.mock.calls.length]).toEqual([1, 0]);
  });

  it("ends on Escape, once, and leaves a list or a menu open over it to shut first", () => {
    const did = does();
    const { rerender } = render(<Box voice={voiceOf(did, { mic: "handsfree", hearing: HEARING })} />);
    screen.getByLabelText("Message").focus();
    const escape = (): boolean => fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(escape()).toBe(false);
    expect(did.end).toHaveBeenCalledTimes(1);
    rerender(<Box list={<ul role="listbox" />} words="typed" voice={voiceOf(did, { mic: "handsfree" })} />);
    escape();
    rerender(<Box voice={voiceOf(did)} />);
    escape();
    expect(did.end).toHaveBeenCalledTimes(1);
  });

  it("starts from an empty box with the keys that add to a full one, once for a press held", () => {
    const did = does();
    const { rerender } = render(<Box voice={voiceOf(did)} />);
    const keys = { key: "d", ...(/Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }) };
    fireEvent.keyDown(screen.getByLabelText("Message"), keys);
    expect(fireEvent.keyDown(screen.getByLabelText("Message"), { ...keys, repeat: true })).toBe(false);
    expect([did.start.mock.calls.length, did.more.mock.calls.length]).toEqual([1, 0]);
    rerender(<Box words="typed" voice={voiceOf(did)} />);
    fireEvent.keyDown(screen.getByLabelText("Message"), keys);
    expect([did.start.mock.calls.length, did.more.mock.calls.length]).toEqual([1, 1]);
  });
});
