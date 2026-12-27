// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CHAT_HEAD_LOOK as LOOK, type ChatHeadState } from "@kos/shared";

import { ChatHead, type ChatHeadProps } from "./ChatHead.js";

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
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers trust from the globe, with what was read and what waits, and shuts once it is trusted", async () => {
    const onTrust = vi.fn(async () => undefined);
    const onWaiting = vi.fn();
    draw({ waiting: 1, outside: true }, { onTrust, onWaiting, read: "After reading: a page on flights.example" });
    fireEvent.click(screen.getByRole("button", { name: "1 waiting on you, Read outside text" }));
    expect(screen.getByRole("dialog").textContent).toContain("After reading: a page on flights.example");
    expect(onWaiting).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Trust this chat again" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onTrust).toHaveBeenCalledOnce();
  });

  it("is drawn at the contract's sizes", () => {
    const css = readFileSync(new URL("./kit.css", import.meta.url), "utf8");
    const rule = (selector: string): string => new RegExp(`^${selector.replace(/[.:]/g, "\\$&")} \\{([^}]*)\\}`, "m").exec(css)![1]!;
    const px = (selector: string, property: string): number => Number(new RegExp(`(?:^|[; ])${property}: ([\\d.]+)px`).exec(rule(selector))![1]);
    // A step of the scale, at its size at a desk (ui/src/styles.css, browser-extension/static/kos.css).
    const STEPS = { "--text-base": 13, "--text-lg": 15 } as const;
    const size = (selector: string): number => STEPS[/font-size: var\((--text-\w+)\)/.exec(rule(selector))![1] as keyof typeof STEPS];
    expect(px(".chat-head", "height")).toBe(LOOK.height);
    expect(px(".chat-head-who", "gap")).toBe(LOOK.gap);
    expect(px(".chat-head-who", "height")).toBe(LOOK.tap);
    expect([size(".chat-head-line"), px(".chat-head-line", "line-height")]).toEqual([LOOK.line.size, LOOK.line.height]);
    expect([size(".chat-head-name"), px(".chat-head-name", "line-height")]).toEqual([LOOK.name.size, LOOK.name.height]);
    expect(size(".chat-head-marks")).toBe(LOOK.count);
    expect(px(".chat-head-marks::after", "height")).toBe(LOOK.tap);
    expect(px(".chat-head .chat-head-btn", "width")).toBe(LOOK.tap);
  });
});
