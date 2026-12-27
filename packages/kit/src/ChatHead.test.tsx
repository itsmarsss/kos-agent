// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CHAT_HEAD_LOOK as LOOK, type ChatHeadState } from "@kos/shared";

import { ChatHead, showWaiting, type ChatHeadProps } from "./ChatHead.js";

const REST: ChatHeadState = { link: "on", working: false, waiting: 0, held: false, outside: false };
const draw = (over: Partial<ChatHeadState> = {}, props: Partial<ChatHeadProps> = {}): ReturnType<typeof render> => render(<ChatHead state={{ ...REST, ...over }} name="Friday launch checklist" {...props} />);

afterEach(cleanup);

describe("a chat's header", () => {
  it("says KOS over the chat's name, and Can't reach KOS in its place with the name kept", () => {
    const { container, rerender } = draw();
    const line = (): string => container.querySelector(".chat-head-line")!.textContent!;
    expect(line()).toBe("KOS");
    rerender(<ChatHead state={{ ...REST, link: "away", waiting: 2, outside: true }} name="Friday launch checklist" />);
    expect(container.querySelector('.chat-head-kos[data-tone="warn"]')?.textContent).toBe("Can't reach KOS");
    expect(screen.getByRole("heading").textContent).toBe("Friday launch checklist");
  });

  it("opens the chats from the name, and not where there is no chat to leave", () => {
    const toggle = vi.fn();
    const { rerender } = draw({}, { chats: { open: false, toggle } });
    fireEvent.click(screen.getByRole("button", { name: "Chats, Friday launch checklist" }));
    expect(toggle).toHaveBeenCalledOnce();
    rerender(<ChatHead state={{ ...REST, link: "unpaired" }} name="" chats={{ open: false, toggle }} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("heading").textContent).toBe("Not paired yet");
  });

  it("goes straight to what waits when that is all there is", () => {
    const onWaiting = vi.fn();
    draw({ waiting: 2 }, { onWaiting });
    fireEvent.click(screen.getByRole("button", { name: "2 waiting on you" }));
    expect(onWaiting).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("leaves the blob's ! out while the hand says it", () => {
    const { container, rerender } = draw({ waiting: 1 });
    expect(container.querySelector(".blob--needs-you")).not.toBeNull();
    expect(container.querySelector('[data-part="mark"]')).toBeNull();
    rerender(<ChatHead state={{ ...REST, held: true }} name="Friday launch checklist" />);
    expect(container.querySelector('[data-part="mark"]')?.textContent).toBe("!");
  });

  it("opens one menu from the globe: trust, then what waits, and shuts at a choice", async () => {
    const onTrust = vi.fn();
    const onWaiting = vi.fn();
    draw({ waiting: 1, outside: true }, { onTrust, onWaiting });
    fireEvent.click(screen.getByRole("button", { name: "1 waiting on you, Read outside text" }));
    const menu = screen.getByRole("menu", { name: "Read outside text" });
    expect([...menu.querySelectorAll('.kos-menu-head, [role="menuitem"]')].map((e) => e.textContent)).toEqual(["Read outside text", "Trust this chat again", "1 waiting on you"]);
    expect(onWaiting).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("menuitem", { name: "Trust this chat again" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(onTrust).toHaveBeenCalledOnce();
    // Never left on the page's body, the mark gone from under it.
    expect(document.activeElement).toBe(screen.getByRole("heading"));
  });

  it("goes to the card that waits with the focus, and to the thread's end where it waits somewhere else", () => {
    const seen: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      seen.push(this.id);
    };
    const { container } = render(<div><p id="words" /><section id="card" className="ask-card" /><p id="end" /></div>);
    showWaiting(container.firstElementChild);
    expect(document.activeElement?.id).toBe("card");
    container.querySelector("#card")!.remove();
    showWaiting(container.firstElementChild);
    expect(seen).toEqual(["card", "end"]);
  });

  it("is drawn at the contract's sizes", () => {
    const css = readFileSync(`${import.meta.dirname}/kit.css`, "utf8");
    const rule = (selector: string): string => new RegExp(`^${selector.replace(/[.:]/g, "\\$&")} \\{([^}]*)\\}`, "m").exec(css)![1]!;
    const px = (selector: string, property: string): number => Number(new RegExp(`(?:^|[; ])${property}: ([\\d.]+)px`).exec(rule(selector))![1]);
    // A step of the scale, at its size at a desk (ui/src/styles.css, browser-extension/static/kos.css).
    const STEPS = { "--text-base": 13, "--text-lg": 15 } as const;
    const size = (selector: string): number => STEPS[/font-size: var\((--text-\w+)\)/.exec(rule(selector))![1] as keyof typeof STEPS];
    const MENUS = ".kos-menu, .sel-menu, .box-menu, .artifact-view-menu";
    expect(px(".chat-head", "height")).toBe(LOOK.height);
    expect(px(".chat-head-who", "gap")).toBe(LOOK.gap);
    expect(px(".chat-head-who", "height")).toBe(LOOK.tap);
    expect([size(".chat-head-line"), px(".chat-head-line", "line-height")]).toEqual([LOOK.line.size, LOOK.line.height]);
    expect([size(".chat-head-name"), px(".chat-head-name", "line-height")]).toEqual([LOOK.name.size, LOOK.name.height]);
    expect(size(".chat-head-marks")).toBe(LOOK.count);
    expect(px(".chat-head-marks::after", "height")).toBe(LOOK.tap);
    expect(px(".chat-head .chat-head-btn", "width")).toBe(LOOK.tap);
    expect([px(".kos-menu-row", "min-height"), /padding: (.*?);/.exec(rule(".kos-menu-row"))![1]]).toEqual([LOOK.menu.row, `5px ${LOOK.menu.inset}px`]);
    expect(/padding: (.*?);/.exec(rule(".kos-menu-head"))![1]).toBe(`${LOOK.menu.head}px ${LOOK.menu.inset}px`);
    expect([px(MENUS, "padding"), size(MENUS)]).toEqual([LOOK.menu.pad, LOOK.menu.size]);
    expect(rule(MENUS)).toContain("border-radius: var(--r-md)");
  });
});
