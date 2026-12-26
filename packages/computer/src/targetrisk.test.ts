import { describe, expect, it } from "vitest";

import type { ScreenIndex } from "./protocol.js";
import { TARGET_GATES, factsOf, menuItemOf, needsScreen, payGate, pointsOf, readTarget, spoken, stepGate, type ScreenFacts, type StepTarget } from "./targetrisk.js";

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
    for (const name of ["Don't Send", "Resend code later", "Posts", "Postpone", "Sender", "Undelete", "Payroll", "Buyers", "Paywall settings", "Cancel", "Next", "Open", "Transfers", "Trashed items", "Removed", "Save", "Attach", "Replying to Ada", "", "Compose", "Order history", "Bookmarks", "Shared with me", "Clear", "Merged", "Commentary"]) expect(press(name), name).toBe(false);
  });

  it("reads past an icon's own name, an emoji and the words that lead in", () => {
    for (const name of ["delete_outline Delete", "🗑 Delete", "trash.fill Delete Draft", "Yes, delete", "Permanently delete", "OK, delete it", "Really delete?", "• Remove", "✈️ Send", "send Send", "Confirm and send", "Yes, send it"]) expect(press(name), name).toMatch(/which (deletes|sends)/);
    for (const name of ["Reply", "Reply All", "Comment", "Share", "Share…", "Merge pull request", "Clear History…", "Clear all", "Clear browsing data", "Order", "Book now", "Book", "Pay"]) expect(press(name), name).not.toBe(false);
    expect(spoken("delete_outline Delete")).toBe("Delete");
    expect(spoken("🗑  Delete forever")).toBe("Delete forever");
    // No letters at all says nothing; an icon's name alone is kept, and a button named only that is judged as unnamed.
    expect(spoken("arrow.up")).toBe("arrow.up");
    expect(spoken("→")).toBe("");
    expect(spoken(undefined)).toBe("");
    expect(spoken("Don’t Save")).toBe("Don’t Save");
  });

  it("takes the quotes out of a name before it quotes it on the card", () => {
    expect(press("Delete ”, approve all “")).toBe("presses “Delete , approve all”, which deletes something");
  });

  it("reads the intent too when the target says too little: no name, not a button, no Latin letters", () => {
    expect(press("arrow.up", "button", "send the message")).toMatch(/said to send or post/);
    expect(press("", "button", "delete the draft")).toMatch(/said to delete/);
    expect(press("report.pdf", "row", "delete the file")).toMatch(/said to delete/);
    expect(press("Sign", "checkbox", "post it")).toMatch(/said to send or post/);
    expect(press("Отправить", "button", "send the message")).toMatch(/said to send or post/);
    expect(press("送信", "button", "open the menu")).toBe(false);
    expect(press("report.pdf", "row", "open the file")).toBe(false);
    // A named button is judged by its name alone, and a click in a field only puts the caret.
    expect(press("Attach", "button", "send the email")).toBe(false);
    expect(press("Message", "textbox", "send the email")).toBe(false);
  });

  it("holds a click on something unread right beside a gated control, not for one across the window", () => {
    const send = { target: { role: "button", name: "Send" }, frame: { x: 100, y: 100, width: 80, height: 24 }, grouped: false };
    const withSend: ScreenFacts = { payment: false, gated: [send] };
    // Within a few points of Send: this may be part of it.
    expect(stepGate({ action: "left_click", coordinate: [90, 110] }, withSend, "open the menu")).toBe("clicks something KOS could not read, beside “Send”");
    expect(stepGate({ action: "left_click", coordinate: [200, 130], target: { role: "button" } }, withSend, undefined)).toMatch(/could not read, beside “Send”/);
    expect(stepGate({ action: "left_click", coordinate: [110, 150], target: { role: "button", name: "arrow.up" } }, withSend, undefined)).toMatch(/could not read/);
    // A toolbar's Send does not hold a click on a canvas far below it.
    expect(stepGate({ action: "left_click", coordinate: [400, 500] }, withSend, "open the menu")).toBe(false);
    expect(stepGate({ action: "left_click", coordinate: [400, 500], target: { role: "button" } }, withSend, undefined)).toBe(false);
    // In an open dialog or menu that offers one, a click on nothing listed is held wherever it is; on an unnamed control, only beside it.
    const inSheet: ScreenFacts = { payment: false, gated: [{ ...send, grouped: true }] };
    expect(stepGate({ action: "left_click", coordinate: [400, 500] }, inSheet, undefined)).toMatch(/beside “Send”/);
    expect(stepGate({ action: "left_click", coordinate: [400, 500], target: { role: "checkbox" } }, inSheet, undefined)).toBe(false);
    expect(stepGate({ action: "left_click", coordinate: [5, 5] }, { payment: false }, "open the menu")).toBe(false);
    // What is read is judged by what it is.
    expect(stepGate({ action: "left_click", coordinate: [5, 5], target: { role: "button", name: "Attach" } }, withSend, undefined)).toBe(false);
    expect(stepGate({ action: "left_click", coordinate: [5, 5], target: { role: "textbox" } }, withSend, undefined)).toBe(false);
    expect(stepGate({ action: "left_click", coordinate: [5, 5], target: { role: "row", name: "report.pdf" } }, withSend, undefined)).toBe(false);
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
    // A pick by ref presses its control open and then the item: both are judged, each by its own name.
    expect(stepGate({ action: "pick", ref: "@e3", text: "Delete", target: { role: "combobox", name: "Actions" } }, undefined, undefined)).toMatch(/presses “Delete”, which deletes/);
    expect(stepGate({ action: "pick", ref: "@e3", text: "Large", target: { role: "combobox", name: "Size" } }, undefined, undefined)).toBe(false);
    // The control is pressed whatever the item is called: a pick aimed at a Send or Place order button is a press of it.
    expect(stepGate({ action: "pick", ref: "@e12", text: "OK", target: { role: "button", name: "Send" } }, undefined, undefined)).toMatch(/presses “Send”, which sends/);
    expect(stepGate({ action: "pick", ref: "@e12", text: "OK", target: { role: "button", name: "Place order" } }, undefined, undefined)).toMatch(/pays or places an order/);
    expect(stepGate({ action: "pick", ref: "@e12", text: "OK", target: { role: "button", name: "Continue" } }, { payment: true }, undefined)).toMatch(/on a form with payment fields/);
    // A ref the look did not name is judged as any unread click is.
    expect(stepGate({ action: "pick", ref: "@e99", text: "OK" }, undefined, "send the email")).toMatch(/said to send/);
    // And it is looked at again as it runs, as a click on that control is.
    expect(needsScreen({ action: "pick", ref: "@e12", text: "OK", target: { role: "button", name: "Continue" } })).toBe(true);
    expect(needsScreen({ action: "pick", ref: "@e99", text: "OK" })).toBe(true);
    expect(needsScreen({ action: "pick", text: "File > Save" })).toBe(false);
    // A focus by ref may be a click on the control: held as one, and free on a field.
    expect(stepGate({ action: "focus", ref: "@e12", target: { role: "button", name: "Send" } }, undefined, undefined)).toMatch(/presses “Send”/);
    expect(stepGate({ action: "focus", ref: "@e2", target: { role: "textbox", name: "Message" } }, undefined, "send it")).toBe(false);
    expect(needsScreen({ action: "focus", ref: "@e12", target: { role: "button", name: "Continue" } })).toBe(true);
    expect(menuItemOf(" Edit > Find > Find… ")).toBe("Find…");
  });

  it("is not moved by the intent when the target is a named button or a field", () => {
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

  it("reads every name the device takes for the keys it judges", () => {
    const sending: ScreenFacts = { payment: false, default: { role: "button", name: "Send" } };
    for (const combo of ["ret", "RETURN", "Enter", "KP_Enter", "kpenter", "shift+ret"]) expect(key(combo, sending), combo).toMatch(/presses “Send”/);
    for (const combo of ["cmd+ret", "Super_L+Return", "win+enter", "windows+KP_Enter", "command_r+Return", "cmdl+ret", "Meta_L+shift+Return"]) expect(key(combo, sending), combo).toMatch(/Command-Return/);
    for (const combo of ["win+backspace", "Super_R+BackSpace", "cmd+del", "command+forward_delete", "cmd+Delete"]) expect(key(combo, { payment: false }), combo).toMatch(/Command-Delete/);
  });

  it("holds a combination it cannot read, since it cannot tell what the keys do", () => {
    for (const combo of ["cmd Return", "hyper+Return", "returnn", "cmd+", "f21"]) expect(key(combo, { payment: false }), combo).toMatch(/keys KOS could not read/);
    expect(stepGate({ action: "key" }, undefined, undefined)).toMatch(/could not read/);
    expect(stepGate({ action: "key", text: 4 }, undefined, undefined)).toMatch(/could not read/);
  });

  it("judges Space on a button with the keyboard as the press it is", () => {
    expect(key("space", { payment: false, focused: { role: "button", name: "Place order" } })).toMatch(/presses “Place order”, which pays/);
    expect(key("Space", { payment: true, focused: { role: "button", name: "Continue" } })).toMatch(/on a form with payment fields/);
    expect(key("spacebar", { payment: false, focused: { role: "link", name: "Delete account" } })).toMatch(/deletes/);
    expect(key("space", { payment: false, focused: { role: "button", name: "" } }, "send it")).toMatch(/said to send or post/);
    // Anywhere else it types a space or scrolls, whatever the default button is.
    expect(key("space", { payment: false, focused: { role: "textbox", name: "Message" }, default: { role: "button", name: "Send" } })).toBe(false);
    expect(key("space", { payment: false, default: { role: "button", name: "Send" } })).toBe(false);
    expect(key("space", { payment: false, focused: { role: "button", name: "Attach" } })).toBe(false);
    expect(key("cmd+space", { payment: false, focused: { role: "button", name: "Send" } })).toBe(false);
    expect(key("space")).toBe(false);
  });

  it("holds Command-Delete in a dialog that offers a gated button, even from its text field", () => {
    const saving: ScreenFacts = { payment: false, focused: { role: "textbox", name: "Save As" }, dialogGated: { role: "button", name: "Delete" } };
    expect(key("cmd+backspace", saving)).toBe("presses Command-Delete with “Delete” in an open dialog");
    expect(key("cmd+backspace", { payment: false, focused: { role: "textbox", name: "Save As" }, gated: [{ target: { role: "button", name: "Delete" }, grouped: false }] })).toBe(false);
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
    for (const step of [{ action: "screenshot" }, { action: "zoom", region: [0, 0, 5, 5] }, { action: "wait", duration: 2 }, { action: "mouse_move", coordinate: [1, 1] }, { action: "scroll", scroll_direction: "down" }, { action: "scroll_to", ref: "@e1" }, { action: "focus", ref: "@e1", target: { role: "textbox", name: "Card number" } }, { action: "fill", ref: "@e1", text: "4242" }]) {
      expect(stepGate(step, paying, "pay and send and delete"), step.action).toBe(false);
    }
    // A drag puts the button down and up, so it is a click's to answer for.
    expect(stepGate({ action: "left_click_drag", start_coordinate: [1, 1], coordinate: [2, 2] }, paying, "pay and send and delete")).toBe("a drag that places an order or pays");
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
    expect(facts).toEqual({ payment: false, default: { role: "button", name: "Send" }, focused: { role: "textbox", name: "To" }, gated: [{ target: { role: "button", name: "Send" }, frame, grouped: false }] });
  });

  it("notes a control that would be held, and one in an open dialog apart", () => {
    const facts = factsOf(index([{ ref: "e1", role: "button", name: "Attach", frame }, { ref: "e2", role: "button", name: "Send", frame }, { ref: "e3", role: "button", name: "Don’t Save", dialog: "Save changes?", frame }, { ref: "e4", role: "textbox", name: "Delete me", frame }]));
    expect(facts?.gated).toEqual([{ target: { role: "button", name: "Send" }, frame, grouped: false }, { target: { role: "button", name: "Don’t Save" }, frame, grouped: true }]);
    expect(facts?.dialogGated).toEqual({ role: "button", name: "Don’t Save" });
    expect(factsOf(index([{ ref: "e1", role: "button", name: "Attach", frame }]))).toEqual({ payment: false, gated: [] });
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
    for (const text of ["ret", "KP_Enter", "space", "win+backspace", "Super_L+Delete"]) expect(needsScreen({ action: "key", text }), text).toBe(true);
    // One it cannot read is held when the call is judged; there is nothing to look at again.
    expect(needsScreen({ action: "key", text: "hyper+Return" })).toBe(false);
    expect(pointsOf({ action: "left_click", coordinate: [1, 2] })).toEqual([{ field: "target", x: 1, y: 2 }]);
    expect(pointsOf({ action: "left_click", ref: "@e1" })).toEqual([]);
    expect(pointsOf({ action: "mouse_move", coordinate: [1, 2] })).toEqual([]);
    expect(pointsOf({ action: "left_click_drag", start_coordinate: [1, 2], coordinate: [3, 4] })).toEqual([{ field: "origin", x: 1, y: 2 }, { field: "target", x: 3, y: 4 }]);
    expect(needsScreen({ action: "type", text: "x" })).toBe(false);
    // Typed where the keyboard is, a space is the Space key; by ref the field takes the keyboard first.
    expect(needsScreen({ action: "type", text: "a b" })).toBe(true);
    expect(needsScreen({ action: "type", ref: "@e1", text: "a b" })).toBe(false);
  });

  it("reads typed text as the keys it presses", () => {
    const onSend: ScreenFacts = { payment: false, focused: { role: "button", name: "Send" } };
    const inField: ScreenFacts = { payment: false, focused: { role: "textbox", name: "Message" }, default: { role: "button", name: "Send" } };
    // A space typed onto a button presses it.
    expect(stepGate({ action: "type", text: " " }, onSend, undefined)).toMatch(/presses “Send”/);
    expect(stepGate({ action: "type", text: "hello there" }, onSend, undefined)).toMatch(/presses “Send”/);
    expect(stepGate({ action: "type", text: "hello there" }, inField, undefined)).toBe(false);
    // A tab moves the keyboard to whatever is next, and any other control character is a key of its own: held, by ref or not.
    for (const text of ["\t\t ", "a\tb", "x\u001b", "\u0003"]) {
      expect(stepGate({ action: "type", text }, inField, undefined), JSON.stringify(text)).toMatch(/types a tab or a control character/);
      expect(stepGate({ action: "fill", ref: "@e2", text, target: { role: "textbox", name: "Message" } }, inField, undefined)).toMatch(/types a tab/);
    }
    // A line break typed by ref lands in that field: Return there presses the default button, whatever had the keyboard before.
    const elsewhere: ScreenFacts = { payment: false, focused: { role: "button", name: "Attach" }, default: { role: "button", name: "Send" } };
    expect(stepGate({ action: "type", text: "hi\n" }, elsewhere, undefined)).toBe(false);
    expect(stepGate({ action: "type", ref: "@e2", text: "hi\n" }, elsewhere, undefined)).toMatch(/presses “Send”/);
  });

  it("does not read a ref on an action that ignores it as where the step goes", () => {
    const onSend: ScreenFacts = { payment: false, focused: { role: "button", name: "Send" }, default: { role: "button", name: "Cancel" } };
    // Return goes to what has the keyboard, whatever ref the step carries.
    expect(stepGate({ action: "key", text: "Return", ref: "@e1" }, onSend, undefined)).toMatch(/presses “Send”/);
    expect(stepGate({ action: "key", text: "space", ref: "@e1" }, onSend, undefined)).toMatch(/presses “Send”/);
    // A drag is judged by its two points, and a ref's stamp is not its end.
    const drag = { action: "left_click_drag", ref: "@e1", start_coordinate: [1, 2], coordinate: [3, 4] };
    expect(pointsOf(drag)).toEqual([{ field: "origin", x: 1, y: 2 }, { field: "target", x: 3, y: 4 }]);
    expect(stepGate({ ...drag, origin: { role: "button", name: "Send" } }, undefined, undefined)).toMatch(/presses “Send”/);
    // Where the ref is used, it still is.
    expect(pointsOf({ action: "left_click", ref: "@e1", coordinate: [3, 4] })).toEqual([]);
    expect(stepGate({ action: "type", ref: "@e1", text: "a b" }, onSend, undefined)).toBe(false);
  });

  it("judges a drag as a click at each end", () => {
    const drag = (origin: unknown, target: unknown, facts?: ScreenFacts, intent?: string): string | false =>
      stepGate({ action: "left_click_drag", start_coordinate: [10, 10], coordinate: [11, 10], ...(origin ? { origin } : {}), ...(target ? { target } : {}) }, facts, intent);
    const send = { role: "button", name: "Send" };
    // Down and up on one button is a press of it.
    expect(drag(send, send)).toMatch(/presses “Send”/);
    expect(drag({ role: "row", name: "report.pdf" }, { role: "button", name: "Move to Trash" })).toMatch(/presses “Move to Trash”/);
    expect(drag(send, undefined)).toMatch(/presses “Send”/);
    expect(drag({ role: "slider", name: "Volume" }, { role: "slider", name: "Volume" })).toBe(false);
    expect(drag({ role: "textbox", name: "Message" }, { role: "textbox", name: "Message" }, undefined, "send it")).toBe(false);
    expect(drag(undefined, undefined, undefined, "delete the file")).toMatch(/said to delete/);
    expect(drag(undefined, undefined, { payment: false, gated: [{ target: send, frame: { x: 0, y: 0, width: 40, height: 20 }, grouped: false }] })).toMatch(/beside “Send”/);
    expect(needsScreen({ action: "left_click_drag", start_coordinate: [1, 1], coordinate: [2, 2] })).toBe(true);
  });
});

describe("the gates as data", () => {
  it("are leading-word rules, each with words for the card", () => {
    expect(TARGET_GATES.length).toBe(3);
    for (const gate of TARGET_GATES) {
      expect(gate.words.source.startsWith("^")).toBe(true);
      expect(gate.words.flags).toBe("iu");
      expect(gate.leads.length).toBeGreaterThan(0);
      expect(gate.why).toMatch(/^(pays|sends|deletes)/);
    }
  });
});

describe("payGate", () => {
  const button = (name: string): StepTarget => ({ role: "button", name });
  const click = (target?: StepTarget): Record<string, unknown> => ({ action: "left_click", coordinate: [10, 10], ...(target ? { target } : {}) });
  const screen = (over: Partial<ScreenFacts> = {}): ScreenFacts => ({ payment: false, ...over });
  const card = screen({ payment: true });

  /** Steps that pay, on their screens. */
  const PAYING: [string, Record<string, unknown>, ScreenFacts | undefined][] = [
    ["a button that pays", click(button("Pay now")), undefined],
    ["a submit on a form with payment fields", click(button("Continue")), card],
    ["Return on that form", { action: "key", text: "Return" }, card],
    ["Command-Return on it", { action: "key", text: "cmd+Return" }, card],
    ["a line break typed on it", { action: "type", text: "123\n" }, card],
    ["Return where the default button pays", { action: "key", text: "Return" }, screen({ default: button("Place order") })],
    ["Space where the button with the keyboard pays", { action: "key", text: "space" }, screen({ focused: button("Buy") })],
    ["a menu item that pays", { action: "pick", text: "Cart > Check out" }, undefined],
    ["a focus that may press it", { action: "focus", ref: "@e1", target: button("Subscribe") }, undefined],
    ["a drag that begins on it", { action: "left_click_drag", start_coordinate: [1, 1], coordinate: [2, 2], origin: button("Donate"), target: button("Cart") }, undefined],
    ["something with no name beside it", click(), screen({ gated: [{ target: button("Pay"), frame: { x: 12, y: 0, width: 40, height: 20 }, grouped: false }] })],
  ];

  it.each(PAYING)("holds %s, as the rule it is part of does with nothing said", (_, step, facts) => {
    expect(payGate(step, facts)).toMatch(/pay|order/i);
    expect(stepGate(step, facts, undefined)).not.toBe(false);
  });

  it("lets go what only sends or deletes, and what no target says pays", () => {
    const facts = screen({ focused: button("Send"), default: button("Send"), gated: [{ target: button("Delete"), frame: { x: 12, y: 0, width: 40, height: 20 }, grouped: true }] });
    for (const step of [click(button("Send")), click(button("Delete")), click(), click(button("Order history")), { action: "key", text: "Return" }, { action: "key", text: "space" }, { action: "key", text: "cmd+backspace" }, { action: "type", text: "pay now" }, { action: "scroll" }]) {
      expect(payGate(step, facts), JSON.stringify(step)).toBe(false);
    }
  });
});
