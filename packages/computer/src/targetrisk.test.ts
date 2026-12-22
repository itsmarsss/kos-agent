import { describe, expect, it } from "vitest";

import type { ScreenIndex } from "./protocol.js";
import { TARGET_GATES, factsOf, menuItemOf, needsScreen, readTarget, stepGate, type ScreenFacts } from "./targetrisk.js";

const frame = { x: 0, y: 0, width: 10, height: 10 };
const press = (name: string, role = "button", intent?: string, facts?: ScreenFacts): string | false => stepGate({ action: "left_click", ref: "@e1", target: { role, name } }, facts, intent);

describe("a press, judged by what is pressed", () => {
  it("holds a control named for sending or posting", () => {
    for (const name of ["Send", "Send Message", "send", "Post", "Publish…", "Tweet", "Send feedback"]) expect(press(name), name).toMatch(/which sends or posts something others see/);
  });

  it("holds a control named for deleting", () => {
    for (const name of ["Delete", "Delete Draft", "Remove", "Erase All Content", "Move to Trash", "Move to Bin", "Empty Trash", "Empty the Bin", "Discard Changes", "Don’t Save", "Don't Save", "Uninstall", "Trash"]) expect(press(name), name).toMatch(/which deletes something/);
  });

  it("holds a control named for paying", () => {
    for (const name of ["Buy", "Buy Now", "Pay", "Pay $12.00", "Place Order", "Place your order", "Place Bid", "Checkout", "Check out", "Subscribe", "Donate", "Confirm Purchase", "Confirm and pay", "Complete your order", "Send Money", "Transfer", "Order now", "Purchase"]) expect(press(name), name).toMatch(/which pays or places an order/);
  });

  it("names the control on the card, cut to a line", () => {
    expect(press("Send")).toBe("presses “Send”, which sends or posts something others see");
    expect(press(`Delete ${"x".repeat(200)}`)).toMatch(/^presses “Delete x{52}…”, which deletes something$/);
  });

  it("reads leading words only, so a name that merely holds the word is let be", () => {
    for (const name of ["Don't Send", "Resend code later", "Posts", "Postpone", "Sender", "Undelete", "Payroll", "Buyers", "Paywall settings", "Cancel", "Next", "Open", "Transfers", "Trashed items", "Removed", "Save", "Attach", "Reply", "", "Compose"]) expect(press(name), name).toBe(false);
  });

  it("gates links and menu items too, and never a field, a tab or a tick", () => {
    expect(press("Delete account", "link")).toMatch(/deletes/);
    expect(press("Send", "menuitem")).toMatch(/sends/);
    for (const role of ["textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "tab", "slider", "row", "option", "cell", "treeitem", "text"]) expect(press("Send a message", role), role).toBe(false);
  });

  it("holds any click kind on a gated control, and a menu pick by the item's own name", () => {
    for (const action of ["left_click", "right_click", "middle_click", "double_click", "triple_click"]) expect(stepGate({ action, target: { role: "button", name: "Send" } }, undefined, undefined), action).toMatch(/sends/);
    expect(stepGate({ action: "pick", text: "File > Move to Trash" }, undefined, undefined)).toMatch(/presses “Move to Trash”, which deletes/);
    expect(stepGate({ action: "pick", text: "Message>Send" }, undefined, undefined)).toMatch(/sends/);
    expect(stepGate({ action: "pick", text: "File > Save As…" }, undefined, undefined)).toBe(false);
    // The pop-up the pick opens is not what is pressed: its item is.
    expect(stepGate({ action: "pick", ref: "@e3", text: "Delete", target: { role: "combobox", name: "Actions" } }, undefined, undefined)).toMatch(/deletes/);
    expect(menuItemOf(" Edit > Find > Find… ")).toBe("Find…");
  });

  it("is not moved by the intent when the target is known", () => {
    expect(press("Attach", "button", "send the email and delete the draft")).toBe(false);
    expect(press("Send", "button", "just looking around")).toMatch(/sends/);
    expect(press("Message", "textbox", "delete the typo")).toBe(false);
  });

  it("keeps holding a click said to pay, whatever it lands on", () => {
    expect(press("Next", "button", "Place order")).toBe("a click that places an order or pays");
    expect(stepGate({ action: "left_click", coordinate: [5, 5] }, undefined, "confirm purchase of the mug")).toMatch(/places an order or pays/);
    expect(stepGate({ action: "left_click", coordinate: [5, 5] }, undefined, "open the payroll report")).toBe(false);
  });

  it("falls back to the intent only where the target could not be read", () => {
    const blind = (intent: string): string | false => stepGate({ action: "left_click", coordinate: [5, 5] }, undefined, intent);
    expect(blind("send the message")).toMatch(/said to send or post, on a target KOS could not read/);
    expect(blind("post the reply")).toMatch(/send or post/);
    expect(blind("delete the old draft")).toMatch(/said to delete/);
    expect(blind("empty the trash")).toMatch(/said to delete/);
    expect(blind("open the Sent folder")).toBe(false);
    expect(blind("open the Quizzes tab")).toBe(false);
    expect(stepGate({ action: "left_click", coordinate: [5, 5] }, undefined, undefined)).toBe(false);
  });

  it("holds a submit only on a form with payment fields", () => {
    const paying: ScreenFacts = { payment: true };
    for (const name of ["Submit", "Continue", "Confirm", "Next", "Done", "OK", "Save", "Proceed", "Authorize", "Authorise payment", "Add card", "Review order"]) {
      expect(press(name, "button", undefined, paying), name).toMatch(/on a form with payment fields/);
      expect(press(name, "button", undefined, { payment: false }), name).toBe(false);
      expect(press(name), name).toBe(false);
    }
    for (const name of ["Cancel", "Back", "Close", "Help", "Edit address"]) expect(press(name, "button", undefined, paying), name).toBe(false);
  });
});

describe("a key, judged by what it would press", () => {
  const key = (text: string, facts?: ScreenFacts, intent?: string): string | false => stepGate({ action: "key", text }, facts, intent);

  it("holds Return on a payment form, on a gated default button, and on a gated button with focus", () => {
    expect(key("Return", { payment: true })).toMatch(/Return on a form with payment fields/);
    expect(key("Enter", { payment: false, default: { role: "button", name: "Delete" } })).toMatch(/presses “Delete”, which deletes/);
    expect(key("return", { payment: false, default: { role: "button", name: "Save" }, focused: { role: "button", name: "Send" } })).toMatch(/presses “Send”/);
    expect(key("KP_Enter", { payment: false, default: { role: "button", name: "Place Order" } })).toMatch(/pays/);
  });

  it("lets a plain Return through where nothing it presses is gated", () => {
    expect(key("Return", { payment: false, default: { role: "button", name: "Save" } })).toBe(false);
    expect(key("Return", { payment: false, focused: { role: "textbox", name: "Search" } })).toBe(false);
    expect(key("Return", { payment: false })).toBe(false);
    expect(key("Return")).toBe(false);
    expect(key("Tab", { payment: true })).toBe(false);
    expect(key("cmd+s", { payment: true })).toBe(false);
  });

  it("reads the intent for a Return with nothing known to press", () => {
    expect(key("Return", { payment: false, focused: { role: "textbox", name: "Message" } }, "send the message")).toMatch(/said to send or post/);
    expect(key("Return", undefined, "delete it")).toMatch(/said to delete/);
    expect(key("Return", { payment: false }, "search for mugs")).toBe(false);
  });

  it("holds Command-Return always", () => {
    for (const combo of ["cmd+Return", "command+enter", "Meta+Return", "super+Return", "cmd+shift+return"]) expect(key(combo, { payment: false }), combo).toMatch(/Command-Return, which sends or submits/);
    expect(key("cmd+Return")).toMatch(/Command-Return/);
  });

  it("holds Command-Delete outside a text field, where it deletes what is selected", () => {
    expect(key("cmd+backspace", { payment: false })).toMatch(/Command-Delete outside a text field/);
    expect(key("cmd+delete", { payment: false, focused: { role: "row", name: "report.pdf" } })).toMatch(/Command-Delete/);
    expect(key("cmd+BackSpace", { payment: false, focused: { role: "textbox", name: "Message" } })).toBe(false);
    expect(key("backspace", { payment: false })).toBe(false);
    // With no index nothing is known of the focus: the intent is all there is.
    expect(key("cmd+backspace")).toBe(false);
    expect(key("cmd+backspace", undefined, "delete the file")).toMatch(/said to delete/);
  });

  it("treats typed text that ends a line as the Return it is", () => {
    const paying: ScreenFacts = { payment: true };
    expect(stepGate({ action: "type", text: "4242 4242\n" }, paying, undefined)).toMatch(/Return on a form with payment fields/);
    expect(stepGate({ action: "fill", ref: "@e1", text: "a\r\nb", target: { role: "textbox", name: "Note" } }, paying, undefined)).toMatch(/Return/);
    expect(stepGate({ action: "type", text: "4242 4242" }, paying, undefined)).toBe(false);
    expect(stepGate({ action: "type", text: "send it now" }, { payment: false }, "send the message")).toBe(false);
  });
});

describe("what never asks", () => {
  it("lets looks, moves, scrolls, waits and plain typing through", () => {
    const paying: ScreenFacts = { payment: true, default: { role: "button", name: "Pay" } };
    for (const step of [{ action: "screenshot" }, { action: "zoom", region: [0, 0, 5, 5] }, { action: "wait", duration: 2 }, { action: "mouse_move", coordinate: [1, 1] }, { action: "scroll", scroll_direction: "down" }, { action: "scroll_to", ref: "@e1" }, { action: "focus", ref: "@e1" }, { action: "left_click_drag", start_coordinate: [1, 1], coordinate: [2, 2] }, { action: "fill", ref: "@e1", text: "4242" }]) {
      expect(stepGate(step, paying, "pay and send and delete"), step.action).toBe(false);
    }
  });

  it("reads a malformed step as nothing known, never as safe to press", () => {
    expect(stepGate({ action: "left_click", target: "Send" }, undefined, "send it")).toMatch(/send or post/);
    expect(stepGate({ action: "left_click", target: { name: "Send" } }, undefined, "send it")).toMatch(/send or post/);
    expect(readTarget({ role: "button", name: 4 })).toEqual({ role: "button" });
    expect(readTarget(["button"])).toBeUndefined();
    expect(stepGate({}, undefined, undefined)).toBe(false);
  });
});

describe("the screen's facts", () => {
  const index = (elements: ScreenIndex["elements"], over: Partial<ScreenIndex> = {}): ScreenIndex => ({ elements, total: elements.length, ...over });

  it("finds payment fields by name, among fields only", () => {
    for (const name of ["Card number", "Credit card", "CVC", "CVV", "Security code", "Expiry date", "Expiration (MM/YY)", "Name on card", "IBAN", "Account number", "Routing number", "Sort code"]) {
      expect(factsOf(index([{ ref: "e1", role: "textbox", name, frame }]))?.payment, name).toBe(true);
    }
    expect(factsOf(index([{ ref: "e1", role: "textbox", name: "Search", frame }]))?.payment).toBe(false);
    // A button or words that name a card are not a field to fill.
    expect(factsOf(index([{ ref: "e1", role: "button", name: "Card number", frame }, { role: "text", name: "Card number" }]))?.payment).toBe(false);
  });

  it("reads the default button and what has focus", () => {
    const facts = factsOf(index([{ ref: "e1", role: "textbox", name: "To", states: ["focused"], frame }, { ref: "e2", role: "button", name: "Send", states: ["default"], frame }]));
    expect(facts).toEqual({ payment: false, default: { role: "button", name: "Send" }, focused: { role: "textbox", name: "To" } });
  });

  it("knows nothing of a screen with no index, or a hidden app's", () => {
    expect(factsOf(undefined)).toBeUndefined();
    expect(factsOf(index([], { hidden: true }))).toBeUndefined();
  });
});

describe("what a run looks at again before it goes on", () => {
  it("is a Return, a Command-Delete, a typed line end, and a submit", () => {
    expect(needsScreen({ action: "key", text: "Return" })).toBe(true);
    expect(needsScreen({ action: "key", text: "cmd+backspace" })).toBe(true);
    expect(needsScreen({ action: "type", text: "x\n" })).toBe(true);
    expect(needsScreen({ action: "left_click", target: { role: "button", name: "Continue" } })).toBe(true);
    expect(needsScreen({ action: "left_click", target: { role: "button", name: "Attach" } })).toBe(false);
    expect(needsScreen({ action: "key", text: "Tab" })).toBe(false);
    expect(needsScreen({ action: "type", text: "x" })).toBe(false);
  });
});

describe("the gates as data", () => {
  it("are leading-word rules, each with words for the card", () => {
    expect(TARGET_GATES.length).toBe(3);
    for (const gate of TARGET_GATES) {
      expect(gate.words.source.startsWith("^")).toBe(true);
      expect(gate.words.flags).toBe("i");
      expect(gate.why).toMatch(/^(pays|sends|deletes)/);
    }
  });
});
