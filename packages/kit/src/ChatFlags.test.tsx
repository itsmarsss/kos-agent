// @vitest-environment jsdom
import type { BrowsingGrant } from "@kos/shared";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatFlags } from "./ChatFlags.js";

afterEach(cleanup);

const READ = "After reading: a page on www.indigo.ca, an email from x@evil.example, a file offer-letter.md";
const GRANT: BrowsingGrant = { id: 3, sites: ["indigo.ca", "bookcity.ca", "bmvbookshop.com", "adifferentbooklist.com"], purpose: "Compare paperback prices", searches: ["Zhuangzi The Complete Writings"], until: Date.UTC(2026, 11, 9, 6, 50) };

/** The flags as a chat header holds them: the host's state, cleared when the owner trusts it. */
function Header({ trust }: { trust: () => Promise<void> }): ReactElement {
  const [tainted, setTainted] = useState<string | undefined>(READ);
  return <ChatFlags tainted={tainted} onTrust={() => trust().then(() => setTainted(undefined))} />;
}

describe("ChatFlags", () => {
  it("draws nothing for a chat that read nothing and has no grant", () => {
    const { container } = render(<ChatFlags />);
    expect(container.innerHTML).toBe("");
  });

  it("flags outside text with what it read and what that changes, as its description and on hover", () => {
    render(<ChatFlags tainted={READ} onTrust={async () => undefined} />);
    const flag = screen.getByText("Read outside text").closest<HTMLElement>(".kos-chat-flag")!;
    const said = "This chat read text KOS did not write (a page on www.indigo.ca, an email from x@evil.example, a file offer-letter.md), so risky actions here check with you even in Auto, and saved yeses do not cover them.";
    const describedBy = flag.getAttribute("aria-describedby");
    expect(describedBy && document.getElementById(describedBy)?.textContent).toBe(said);
    // A tab stop of its own (keyboard focus opens the tip, as hover does).
    expect(flag.tabIndex).toBe(0);
    fireEvent.pointerEnter(flag, { pointerType: "mouse" });
    expect(screen.getByRole("tooltip").textContent).toBe(said);
    expect(screen.getByRole("button", { name: "Trust this chat again" }).className).toContain("btn");
  });

  it("trusts the chat again with a real button, and says what that changed once the flag is gone", async () => {
    const trust = vi.fn(async () => undefined);
    render(<Header trust={trust} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Trust this chat again" }));
    });
    expect(trust).toHaveBeenCalledOnce();
    expect(screen.queryByText("Read outside text")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Trusted again. Auto and saved yeses apply here until this chat reads outside text again.");
  });

  it("says a live browsing grant briefly, whole on its tip, and ends it", async () => {
    const end = vi.fn(async () => undefined);
    render(<ChatFlags tainted={READ} browsing={GRANT} onEndBrowsing={end} />);
    const until = new Date(GRANT.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const flag = screen.getByText(`Browsing indigo.ca +3 until ${until}`).closest<HTMLElement>(".kos-chat-flag")!;
    fireEvent.pointerEnter(flag, { pointerType: "mouse" });
    expect(screen.getByRole("tooltip").textContent).toContain("indigo.ca, bookcity.ca, bmvbookshop.com and adifferentbooklist.com");
    // The outside-text flag says what the grant still lets run.
    const outside = screen.getByText("Read outside text").closest(".kos-chat-flag")!.getAttribute("aria-describedby")!;
    expect(document.getElementById(outside)?.textContent).toContain(`still run under the browsing grant until ${until}`);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "End browsing" }));
    });
    expect(end).toHaveBeenCalledOnce();
  });
});
