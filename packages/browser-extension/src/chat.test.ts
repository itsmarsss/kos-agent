import { QUEUED_STORY } from "@kos/shared";
import { describe, expect, it, vi } from "vitest";

import { asked, askShown, drawn, EMPTY, withoutIds, givenBack, givenBackAsk, isCommand, liftsStop, nameOf, replacedBy, saidAgain, sent, settled, shown, statused, storyParts, toldNow, wordsOf, type Chat } from "./chat.js";

/** KOS's acknowledgement of words, as the host sends it: a chat not yet made is null, and it says whether they were a command. */
const taken = (said: string, conversation: string | null): Record<string, unknown> => ({ chat: conversation, conversation, held: false, said, taken: true, command: isCommand(said) });

const kos = (text: string) => ({ role: "kos" as const, text });
const you = (text: string) => ({ role: "you" as const, text });

describe("the side panel's chat", () => {
  it("gives back only the words a Stop took, as they stood, and leaves the running turn as it is", () => {
    let c = statused(sent({ ...EMPTY, conversation: "c1" }, "book the flight"), taken("book the flight", "c1"));
    c = statused(c, { chat: "c1", conversation: "c1", said: "book the flight", story: "› Open the airline" });
    c = statused(sent(c, "use the Visa"), taken("use the Visa", "c1"));
    // Stop: KOS hands the waiting words back before the stopped turn has ended.
    c = statused(c, { chat: "c1", conversation: "c1", said: "use the Visa", error: "Not sent: Stop was pressed before KOS read this.", unread: "use the Visa on file" });
    // Never the stopped turn's own words: sent again, they would run the stopped task again.
    expect(c.unsent).toEqual([{ words: "use the Visa on file" }]);
    expect(c.sending).toEqual(["book the flight"]);
    // Still unwinding: Stop stays down until the turn's own end comes.
    expect(c.working).toBe(true);
    expect(c.stories).toHaveLength(1);
    // A second message taken by the same Stop joins the first, not replaces it.
    c = statused(c, { chat: "c1", conversation: "c1", said: "and a window seat", error: "Not sent", unread: "and a window seat" });
    expect(c.unsent?.map((u) => u.words)).toEqual(["use the Visa on file", "and a window seat"]);
  });

  it("gives back the words a failed turn was on, not what waits behind it, and into a box never emptied of what is typed", () => {
    let c = statused(sent({ ...EMPTY, conversation: "c1" }, "book the flight"), taken("book the flight", "c1"));
    c = statused(sent(c, "use the Visa"), taken("use the Visa", "c1"));
    c = statused(c, { chat: "c1", conversation: "c1", said: "book the flight", story: null, error: "Something went wrong" });
    expect(c.unsent).toEqual([{ words: "book the flight" }]);
    expect(c.sending).toEqual(["use the Visa"]);
  });

  it("gives back only words sent from this panel: another device's are not put in its box", () => {
    const start = { ...EMPTY, conversation: "c1" };
    const theirs = statused(start, taken("forward the invoice", "c1"));
    expect(theirs.sending).toEqual(["forward the invoice"]);
    expect(givenBack(theirs)).toMatchObject({ sending: [], working: false });
    expect(givenBack(theirs).unsent).toBeUndefined();
    for (const how of [{ story: null }, { unread: "forward the invoice", elsewhere: true }]) {
      const failed = statused(theirs, { chat: "c1", conversation: "c1", said: "forward the invoice", error: "It failed", ...how });
      expect(failed.unsent).toBeUndefined();
      expect(failed.sending).toEqual([]);
    }
    expect(givenBack(sent(theirs, "and book it")).unsent).toEqual([{ words: "and book it" }]);
    // Given back to this panel though not sent from it, its own having closed, shown here or not: how they were said is not known, so marked.
    const closed = statused(theirs, { chat: "c1", conversation: "c1", said: "forward the invoice", error: "Not sent", unread: "forward the invoice" });
    expect(closed).toMatchObject({ sending: [], unsent: [{ words: "forward the invoice", mark: { duringSession: true } }] });
    const unknown = statused(start, { chat: "c1", conversation: "c1", said: "use the Visa", error: "Not sent", unread: "use the Visa" });
    expect(unknown.unsent).toMatchObject([{ words: "use the Visa", mark: { duringSession: true } }]);
  });

  it("keeps the same words on their way from here when another panel's are given back, and gives them back once, as typed", () => {
    const unread = { chat: "c1", conversation: "c1", said: "go on", error: "Not sent", unread: "go on" };
    const c = sent({ ...EMPTY, conversation: "c1" }, "go on");
    const other = statused(c, { ...unread, elsewhere: true });
    expect(other).toMatchObject({ sending: ["go on"], own: [{ words: "go on" }] });
    expect(other.unsent).toBeUndefined();
    const back = statused(other, unread);
    expect(back).toMatchObject({ sending: [], own: [], unsent: [{ words: "go on" }] });
    expect(back.unsent![0]!.mark).toBeUndefined();
    expect(givenBack(back).unsent).toHaveLength(1);
  });

  it("gives heard words back as heard, in KOS's words too, and a heard one before a typed one", () => {
    const mark = { duringSession: true, at: [100] };
    let c = sent(sent({ ...EMPTY, conversation: "c1" }, "go on", mark), "go on");
    expect(givenBack(c).unsent).toEqual([{ words: "go on", mark }, { words: "go on" }]);
    c = statused(c, { chat: "c1", conversation: "c1", said: "go on", error: "Not sent", unread: "go on then" });
    // Changed in its row by the owner's hand.
    expect(c.unsent).toEqual([{ words: "go on then", mark, byHand: true }]);
    expect(c.sending).toEqual(["go on"]);
    // Typed on in the box before it went, it comes back so.
    expect(givenBack(sent(EMPTY, "go on now", mark, true)).unsent).toEqual([{ words: "go on now", mark, byHand: true }]);
    // Heard, a slash is not a command.
    expect(sent(EMPTY, "/new", mark).sending).toEqual(["/new"]);
  });

  it("draws a turn as going on when its chat is trusted again in the middle of it", () => {
    const messages = [you("compare these")];
    let c = shown(EMPTY, { conversation: "c1", title: "Chat", messages, outside: true });
    c = statused(c, { ...taken("compare these", "c1"), outside: true });
    c = statused(c, { chat: "c1", conversation: "c1", said: "compare these", story: "› Read the page", outside: true });
    // What KOS answers the press with: the chat, then the turn so far.
    c = shown(c, { conversation: "c1", title: "Chat", messages, notice: { text: "Trusted again." } });
    c = statused(c, taken("compare these", "c1"));
    c = statused(c, { chat: "c1", conversation: "c1", said: "compare these", story: "› Read the page" });
    expect(c).toMatchObject({ working: true, outside: false, sending: [] });
    expect(c.stories.map((s) => s.text)).toEqual(["› Read the page"]);
  });

  it("lifts a Stop with the owner's words, and not with /trust however KOS would read it", () => {
    expect(["go on", "/trusty", "/new", "trust it"].map(liftsStop)).toEqual([true, true, true, true]);
    expect(["/trust", "/TRUST", "/Trust now", " /trust", "/trust\nnow"].map(liftsStop)).toEqual([false, false, false, false, false]);
  });

  it("counts another chat shown in its place, and not a new one given its name", () => {
    const show = (c: Chat, conversation: string): Chat => shown(c, { conversation, title: "Chat", messages: [] });
    const named = show(statused(sent(EMPTY, "hello"), taken("hello", "c1")), "c1");
    expect([named.seat, show(named, "c1").seat, show(named, "c2").seat]).toEqual([0, 0, 1]);
  });

  it("starts a chat from none with /new, then is ready for the next words", () => {
    let c = sent(EMPTY, "/new");
    c = statused(c, taken("/new", null));
    expect(c.sending).toEqual([]);
    expect(c.taken).toBeUndefined();
    c = shown(c, { conversation: "c1", title: "New chat", messages: [], notice: { text: "Started 'New chat'" } });
    expect(c).toMatchObject({ conversation: "c1", working: false, sending: [] });
    c = statused(sent(c, "Find the cheapest one"), taken("Find the cheapest one", "c1"));
    expect(c).toMatchObject({ working: true, sending: ["Find the cheapest one"], taken: { said: "Find the cheapest one" } });
  });

  it("knows that a turn runs in the chat shown before it is told of it, until the turn ends, its first step taken or not", () => {
    const at = (m: Record<string, unknown> = {}) => ({ conversation: "c1", title: "Trip", messages: [], ...m });
    const running = shown(EMPTY, at({ running: true }));
    expect(running.running).toBe(true);
    // The state alone ends nothing.
    expect(statused(running, { chat: "c1", conversation: "c1", held: false }).running).toBe(true);
    expect(statused(running, { chat: "c1", conversation: "c1", held: false, story: null }).running).toBeUndefined();
    expect(shown(running, at()).running).toBeUndefined();
    // An older KOS never says so.
    expect(shown(EMPTY, at()).running).toBeUndefined();
  });

  it("ends the foot of a turn that is over though nothing came of it, as KOS shows the chat with none running", () => {
    const at = (m: Record<string, unknown> = {}) => ({ conversation: "c1", title: "Trip", messages: [{ role: "you", text: "go", mid: "m1" }], ids: true, ...m });
    let c = sent(shown(EMPTY, { ...at(), messages: [] }), "go", undefined, undefined, "m1");
    c = statused(c, { chat: "c1", conversation: "c1", held: false, said: "go", mid: "m1", taken: true, command: false });
    expect(shown(c, at({ running: true })).working).toBe(true);
    expect(shown(c, at())).toMatchObject({ working: false, stories: [] });
    // Waiting on the owner it is not over, nor where KOS is from before it said so, nor with another still on its way.
    expect(shown(statused(c, { chat: "c1", conversation: "c1", held: false, waiting: "approval" }), at()).working).toBe(true);
    expect(shown(c, at({ ids: undefined })).working).toBe(true);
    expect(shown(sent(c, "and this", undefined, undefined, "m2"), at()).working).toBe(true);
  });

  it("draws a message its chat has once, however late KOS says it took it", () => {
    const lines = [{ role: "you", text: "go", mid: "m1" }, kos("Done."), you("next")];
    const c = shown(EMPTY, { conversation: "c1", title: "Trip", messages: lines, ids: true });
    expect(statused(c, { chat: "c1", conversation: "c1", held: false, said: "go", mid: "m1", taken: true, command: false }).sending).toEqual([]);
  });

  it("goes by the words with a KOS that knows no ids, for those sent before it was known", () => {
    const c = withoutIds(sent(EMPTY, "go", undefined, undefined, "m1"));
    expect([c.sending, c.own, wordsOf(c, "go")]).toEqual([["go"], [{ words: "go" }], "go"]);
  });

  it("takes the chat's mode as KOS shows it, and a KOS from before modes by its auto", () => {
    const at = (m: Record<string, unknown>) => shown(EMPTY, { conversation: "c1", title: "Chrome", messages: [], ...m }).mode;
    expect(at({ mode: { mode: "auto", until: "task", sessions: true }, auto: true })).toEqual({ mode: "auto", until: "task", sessions: true });
    expect(at({ mode: { mode: "ask" }, auto: false })).toEqual({ mode: "ask" });
    expect(at({ auto: true })).toEqual({ mode: "auto" });
    expect(at({})).toEqual({ mode: "ask" });
  });

  it("never waits on a command's own words in a chat it is already in", () => {
    for (const command of ["/stop", "/clear", "/new", "/switch 2"]) {
      const c = statused(sent({ ...EMPTY, conversation: "c1" }, command), taken(command, "c1"));
      expect(c.sending).toEqual([]);
    }
  });

  it("sends words that start with a slash but name no command as a message", () => {
    const said = "/etc/hosts is broken";
    let c = sent({ ...EMPTY, conversation: "c1" }, said);
    expect(c).toMatchObject({ sending: [said], working: true });
    c = statused(c, { chat: "c1", conversation: "c1", held: false, said, taken: true, command: false });
    expect(c.sending).toEqual([said]);
    c = statused(c, { chat: "c1", conversation: "c1", held: false, said, story: "› Read the file" });
    expect(c.stories).toEqual([{ after: 1, said, text: "› Read the file" }]);
  });

  it("shows a turn that ran while the panel was away as running, with its story and its clock, once found again", () => {
    const state = { chat: "c1", conversation: "c1", held: false };
    const began = Date.now() - 90_000;
    // Opened (or the worker woke) mid-turn: the chat as it stands, then the turn so far.
    let c = shown(EMPTY, { conversation: "c1", title: "Mugs", messages: [you("compare these"), kos("The 12 oz."), you("and the blue one?")] });
    c = statused(c, { ...state, said: "and the blue one?", taken: true, command: false, since: began });
    c = statused(c, { ...state, said: "and the blue one?", story: "› Opened the blue mug" });
    c = statused(c, state);
    expect(c).toMatchObject({ working: true, taken: { said: "and the blue one?", at: began }, stories: [{ after: 2, said: "and the blue one?", text: "› Opened the blue mug" }] });
    // A turn on none of the owner's words (one KOS started) after an answered one with as many steps: running, not that one retold.
    c = shown(EMPTY, { conversation: "c1", title: "Mugs", messages: [you("compare these"), { role: "steps", steps: [{ summary: "Looked" }] }, kos("The 12 oz.")] });
    c = statused(c, { ...state, story: "› Checked the price" });
    c = statused(c, state);
    expect(c).toMatchObject({ working: true, stories: [{ after: 1, text: "› Checked the price" }] });
  });

  it("keeps the running story through a wait on the owner or words the turn heard, and lets it go on KOS's answer", () => {
    const state = { chat: "c1", conversation: "c1", held: false };
    let c = shown(EMPTY, { conversation: "c1", title: "Mugs", messages: [you("buy the blue one")] });
    c = statused(c, { ...state, said: "buy the blue one", taken: true, command: false });
    c = statused(c, { ...state, said: "buy the blue one", story: "› Open the cart (done)" });
    c = statused(c, { ...state, said: "buy the blue one", frame: { id: 4, image: "QUJD", mediaType: "image/jpeg" } });
    for (const notice of [{ text: "Waiting on you: browser.act needs approval.", waiting: true }, { text: "Heard: and the lid", waiting: true }]) {
      c = shown(c, { conversation: "c1", title: "Mugs", messages: [you("buy the blue one")], notice });
      expect(c).toMatchObject({ working: true, stories: [{ text: "› Open the cart (done)" }], live: [{ frames: [4] }] });
    }
    c = shown(c, { conversation: "c1", title: "Mugs", messages: [you("buy the blue one"), { role: "steps", steps: [{ summary: "Open the cart" }] }, kos("Bought.")] });
    expect(c).toMatchObject({ working: false, stories: [], live: [] });
  });

  it("lets what said it waited go once the owner has decided", () => {
    const held = statused({ ...EMPTY, conversation: "c1" }, { chat: "c1", conversation: "c1", held: false, waiting: "approval" });
    const c = shown(held, { conversation: "c1", title: "Mugs", messages: [you("Buy it")], notice: { text: "Waiting on you: browser.act needs approval.", waiting: true } });
    expect(c.extras).toHaveLength(1);
    expect(statused(c, { chat: "c1", conversation: "c1", held: false }).extras).toEqual([]);
  });

  it("gives words that name no command back to the box when KOS never takes them", () => {
    const c = givenBack(sent({ ...EMPTY, conversation: "c1" }, "/etc/hosts is broken"));
    expect(c).toMatchObject({ sending: [], working: false, unsent: [{ words: "/etc/hosts is broken" }] });
  });

  it("knows a command by its name", () => {
    expect(["/new", "/n Groceries", "  /switch 2", "/Stop"].every(isCommand)).toBe(true);
    expect(["/etc/hosts is broken", "/", "new"].some(isCommand)).toBe(false);
  });

  it("lets a command KOS knows by another name go", () => {
    const c = statused(sent({ ...EMPTY, conversation: "c1" }, "/cancel"), { chat: "c1", conversation: "c1", held: false, said: "/cancel", taken: true, command: true });
    expect(c.sending).toEqual([]);
  });

  it("takes words starting with a slash as a command from a KOS that does not say", () => {
    const older = { chat: "c1", conversation: "c1", held: false, taken: true };
    let c = statused(sent({ ...EMPTY, conversation: "c1" }, "/cancel"), { ...older, said: "/cancel" });
    expect(c.sending).toEqual([]);
    c = statused(sent(c, "hello"), { ...older, said: "hello" });
    expect(c.sending).toEqual(["hello"]);
  });

  it("lets /stop go when no chat is made yet", () => {
    let c = statused(sent(EMPTY, "/stop"), taken("/stop", null));
    c = shown(c, { conversation: null, title: "Chrome", messages: [], notice: { text: "Nothing is running." } });
    expect(c).toMatchObject({ conversation: null, working: false, sending: [] });
  });

  it("lets /clear go once the chat is shown cleared", () => {
    let c = statused(sent({ ...EMPTY, conversation: "c1", lines: [you("hi"), kos("hello")] }, "/clear"), taken("/clear", "c1"));
    c = shown(c, { conversation: "c1", title: "Chat", messages: [], notice: { text: "Cleared." } });
    expect(c).toMatchObject({ working: false, sending: [] });
  });

  it("lets /switch go from no chat to one, and shows that one afresh", () => {
    let c = statused(sent({ ...EMPTY, extras: [{ after: 0, text: "Nothing is running." }] }, "/switch 2"), taken("/switch 2", null));
    c = shown(c, { conversation: "c2", title: "Shopping", messages: [you("Which is cheaper?"), kos("The second.")], notice: { text: "Switched to 'Shopping'" } });
    expect(c).toMatchObject({ conversation: "c2", working: false, sending: [] });
    expect(c.extras.map((x) => x.text)).toEqual(["Switched to 'Shopping'"]);
  });

  it("answers New chat with the empty chat, not a note", () => {
    const old = { ...EMPTY, conversation: "c1", lines: [you("hi"), kos("hello")] };
    for (const from of [EMPTY, old])
      for (const said of ["/new", "/new Groceries"]) {
        const c = shown(statused(sent(from, said), taken(said, from.conversation)), { conversation: "c2", title: "New chat", messages: [], notice: { text: "Started “New chat”.", said } });
        expect(c).toMatchObject({ conversation: "c2", lines: [], extras: [], working: false, sending: [] });
      }
    // Any other command's answer is still said.
    expect(shown(old, { conversation: "c1", title: "Chat", messages: [], notice: { text: "Cleared.", said: "/clear" } }).extras).toHaveLength(1);
  });

  it("starts afresh when the first chat is made from none", () => {
    let c = shown(EMPTY, { conversation: null, title: "Chrome", messages: [], notice: { text: "Nothing is running." }, pictures: { "7": "QUJD" } });
    c = statused(sent(c, "/new"), taken("/new", null));
    c = shown(c, { conversation: "c1", title: "New chat", messages: [], notice: { text: "Started 'New chat'" } });
    expect(c).toMatchObject({ conversation: "c1", working: false, sending: [] });
    // What was said while no chat was shown is not this chat's.
    expect(c.extras.map((x) => x.text)).toEqual(["Started 'New chat'"]);
    expect([...c.pictures.keys()]).toEqual([]);
  });

  it("keeps an ask made while no chat was shown once its chat is", () => {
    let c = asked(EMPTY, { chat: "c1", approval: { id: "a1", tool: "browser.act" } });
    c = shown(c, { conversation: "c1", title: "Chat", messages: [you("Buy it")], notice: { text: "Waiting on you", waiting: true } });
    expect(c.asks.map((a) => a.id)).toEqual(["a1"]);
  });

  it("drops another chat's ask when a chat is shown afresh", () => {
    let c = asked({ ...EMPTY, conversation: "c1" }, { chat: "c1", approval: { id: "a1", tool: "browser.act" } });
    c = shown(c, { conversation: "c2", title: "Other", messages: [] });
    expect(c.asks).toEqual([]);
  });

  it("keeps words sent from none on their way when the first chat is shown before it has them", () => {
    let c = statused(sent(EMPTY, "/new"), taken("/new", null));
    c = sent(c, "Find the cheapest one");
    c = shown(c, { conversation: "c1", title: "New chat", messages: [], notice: { text: "Started 'New chat'" } });
    expect(c).toMatchObject({ conversation: "c1", working: true, sending: ["Find the cheapest one"] });
    // Never taken, they still come back to the box.
    expect(givenBack(c).unsent).toEqual([{ words: "Find the cheapest one" }]);
    c = shown(c, { conversation: "c1", title: "Find the cheapest one", messages: [you("Find the cheapest one")] });
    expect(c.sending).toEqual([]);
  });

  it("keeps words sent from none for the chat KOS took them in", () => {
    let c = statused(sent(EMPTY, "hi"), taken("hi", "z"));
    // None shown again on the way does not end the wait.
    c = shown(c, { conversation: null, title: "Chrome", messages: [] });
    c = shown(c, { conversation: "z", title: "New chat", messages: [] });
    expect(c).toMatchObject({ conversation: "z", working: true, sending: ["hi"] });
  });

  it("drops words sent from none when the owner moves to another chat mid-turn", () => {
    let c = statused(sent(EMPTY, "hi"), taken("hi", "z"));
    c = shown(c, { conversation: "w", title: "Trip", messages: [you("a"), kos("b")] });
    expect(c).toMatchObject({ conversation: "w", working: false, sending: [] });
    // Nor is a chat shown after the first one made from none.
    c = shown(shown(sent(EMPTY, "hi"), { conversation: "z", title: "New chat", messages: [] }), { conversation: "w", title: "Trip", messages: [] });
    expect(c.sending).toEqual([]);
  });

  it("keeps words on their way when the same chat is shown before it has them", () => {
    const c = shown(sent({ ...EMPTY, conversation: "c1", lines: [you("a"), kos("b")] }, "next"), { conversation: "c1", title: "Chat", messages: [you("a"), kos("b")] });
    expect(c).toMatchObject({ sending: ["next"], working: true });
  });

  it("shows words said elsewhere as on their way, and works on them", () => {
    const c = statused({ ...EMPTY, conversation: "c1" }, taken("From the dashboard", "c1"));
    expect(c).toMatchObject({ sending: ["From the dashboard"], working: true });
  });

  it("leaves the chat alone for a status about another one", () => {
    const c = { ...EMPTY, conversation: "c1" };
    expect(statused(c, { chat: "c9", conversation: "c9", said: "x", story: "› Click" })).toBe(c);
  });

  it("ends the turn when its story closes", () => {
    let c = statused(sent({ ...EMPTY, conversation: "c1" }, "go"), taken("go", "c1"));
    c = statused(c, { chat: "c1", conversation: "c1", said: "go", story: "› Open the page" });
    expect(c.working).toBe(true);
    c = shown(c, { conversation: "c1", title: "Chat", messages: [you("go"), kos("Done.")] });
    expect(c).toMatchObject({ working: false, sending: [], stories: [] });
  });
});

describe("an ask asked again", () => {
  const ask = { chat: "c1", approval: { id: "a1", tool: "files.write" } };
  const shown = { ...EMPTY, conversation: "c1" };

  it("is the same card while it is up, and a new one once it was answered: the old may still be leaving, pressed", () => {
    const first = asked(shown, ask);
    expect(asked(first, ask).asks[0]!.came).toBe(first.asks[0]!.came);
    const answered = { ...first, asks: [] };
    expect(asked(answered, ask).asks[0]!.came).not.toBe(first.asks[0]!.came);
  });
});

describe("an ask given back", () => {
  const ask = { id: "9", tool: "secrets.fill", title: "Fill a one-time code you type on this card" };
  it("comes back once, with nothing running for it", () => {
    const back = givenBackAsk({ ...EMPTY, working: true }, ask);
    expect(back.asks).toEqual([{ ...ask, came: expect.any(Number) }]);
    expect(back.working).toBe(false);
    expect(givenBackAsk(back, ask)).toBe(back);
    expect(givenBackAsk(EMPTY, undefined)).toBe(EMPTY);
  });
});

describe("a running reply in the side panel", () => {
  const about = { chat: "c1", conversation: "c1", held: false, said: "a story" };
  const running = (): ReturnType<typeof sent> => statused(sent({ ...EMPTY, conversation: "c1" }, "a story"), taken("a story", "c1"));

  it("grows by the pieces KOS sends, counted in characters, and leaves out one of a story it does not have", () => {
    let c = statused(running(), { ...about, story: "Once 🎉" });
    c = statused(c, { ...about, keep: 6, more: " upon" });
    expect(c.stories.map((x) => x.text)).toEqual(["Once 🎉 upon"]);
    c = statused(c, { ...about, keep: 4, more: ".\n› Look" });
    expect(c.stories.map((x) => x.text)).toEqual(["Once.\n› Look"]);
    expect(statused(running(), { ...about, keep: 6, more: " upon" }).stories).toEqual([]);
  });

  it("gives its place to the finished reply, with words waiting behind it too, and is never drawn twice", () => {
    let c = statused(running(), { ...about, story: "Once upon a time" });
    c = statused(sent(c, "and another"), taken("and another", "c1"));
    c = statused(c, { ...about, said: "and another", story: QUEUED_STORY });
    c = shown(c, { conversation: "c1", title: "T", messages: [you("a story"), kos("Once upon a time.")] });
    expect(c).toMatchObject({ stories: [], queued: ["and another"], working: true });
    c = statused(c, { ...about, story: null });
    expect(c).toMatchObject({ stories: [], queued: ["and another"], working: true });
  });

  it("is not drawn again under its own answer by a last word on it, whatever waits behind it", () => {
    let c = statused(running(), { ...about, story: "› Look at the page" });
    c = statused(sent(c, "and another"), taken("and another", "c1"));
    c = shown(c, { conversation: "c1", title: "T", messages: [you("a story"), { role: "steps", steps: [{ summary: "Look at the page" }] }, kos("Stopped.")] });
    c = statused(c, { ...about, story: "› Look at the page (done)" });
    expect(c.stories).toEqual([]);
  });

  it("marks words that wait behind it, until their own turn, and never as a story", () => {
    const wait = { ...about, said: "and another", story: QUEUED_STORY };
    let c = statused(sent(running(), "and another"), taken("and another", "c1"));
    expect(c.queued).toEqual([]);
    c = statused(statused(c, wait), wait);
    expect(c).toMatchObject({ queued: ["and another"], stories: [], working: true });
    expect(statused(c, { ...about, said: "and another", story: "Here" }).queued).toEqual([]);
    expect(statused(c, { ...about, said: "and another", error: "Not sent", unread: "and another" })).toMatchObject({ queued: [], unsent: [{ words: "and another" }] });
    expect(shown(c, { conversation: "c1", title: "T", messages: [you("a story"), you("and another")] }).queued).toEqual([]);
    expect(givenBack(c).queued).toEqual([]);
  });

  it("is done once a Stop has ended the turn and given back all that waited behind it, in whichever order that is said", () => {
    const about = { chat: "c1", conversation: "c1" };
    let c = statused(sent(shown(EMPTY, { conversation: "c1", messages: [] }), "run it"), taken("run it", "c1"));
    c = statused(c, { ...about, said: "run it", story: "› Looking" });
    for (const words of ["and then", "and last"]) c = statused(sent(c, words), taken(words, "c1"));
    const chat = { conversation: "c1", messages: [you("run it"), kos("The first run")] };
    const over = { ...about, said: "run it", story: null };
    const [one, two] = ["and then", "and last"].map((words) => ({ ...about, said: words, error: "Not sent", unread: words }));
    const after = (...said: Record<string, unknown>[]): boolean[] => said.map((s) => (c = statused(c, s)).working);
    const before = c;
    c = shown(c, chat);
    expect(after(over, one!, two!)).toEqual([true, true, false]);
    // Its own turn is still being stopped.
    c = before;
    expect(after(one!, two!)).toEqual([true, true]);
    expect(shown(c, chat).working).toBe(false);
  });

  it("keeps its clock when a second message comes, and starts another for that message's own turn", () => {
    vi.useFakeTimers({ now: 1_000 });
    try {
      let c = running();
      vi.setSystemTime(9_000);
      c = statused(sent(c, "and another"), taken("and another", "c1"));
      expect(c.taken).toEqual({ said: "a story", at: 1_000 });
      const inChat = shown(c, { conversation: "c1", title: "T", messages: [you("a story")] });
      expect(statused(inChat, taken("and another", "c1")).taken?.at).toBe(1_000);
      vi.setSystemTime(12_000);
      expect(shown(c, { conversation: "c1", title: "T", messages: [you("a story"), kos("Once.")] }).taken).toEqual({ said: "and another", at: 12_000 });
      expect(statused(c, { ...about, story: null }).taken).toEqual({ said: "and another", at: 12_000 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays behind when the panel moves to another chat", () => {
    let c = statused(running(), { ...about, story: "Once upon a time" });
    c = shown(c, { conversation: "c2", title: "Trip", messages: [you("where?")] });
    expect(c).toMatchObject({ stories: [], working: false });
  });

  it("reads as it will once finished: its paragraphs, and what follows a step apart from what came before", () => {
    expect(storyParts("One.\n\nTwo.\n- a\n- b")).toEqual({ steps: [], words: "One.\n\nTwo.\n- a\n- b" });
    expect(storyParts("Let me look.\n› List x (done)\nThree files.")).toEqual({ steps: [{ what: "List x" }], words: "Let me look.\n\nThree files." });
    // The end of a long story from a KOS that sends no pieces: a line cut in the middle goes, but not all there is.
    expect(storyParts("…f a line\nNext.").words).toBe("Next.");
    expect(storyParts("…one long paragraph").words).toBe("…one long paragraph");
  });

  it("carries the name of a blob asked by name, and goes once with its named answer", () => {
    const said = "@scout what is new";
    let c = statused(sent({ ...EMPTY, conversation: "c1", lines: [you("hi"), kos("Hello.")] }, said), taken(said, "c1"));
    c = statused(c, { ...about, said, from: "Scout", story: "Two things" });
    c = statused(c, { ...about, said, from: "Scout", keep: 10, more: " are." });
    expect(c.stories).toEqual([expect.objectContaining({ said, from: "Scout", text: "Two things are." })]);
    const after = { conversation: "c1", title: "T", messages: [you("hi"), kos("Hello.")] };
    // Held on the owner: the story stands.
    expect(shown(c, { ...after, notice: { text: "Waiting on you", from: "Scout", said, waiting: true } }).stories).toHaveLength(1);
    c = shown(c, { ...after, notice: { text: "Two things are new.", from: "Scout", said } });
    expect(c).toMatchObject({ stories: [], working: false });
    expect(c.extras).toEqual([expect.objectContaining({ text: "Two things are new.", from: "Scout" })]);
    // Nothing of it is owed any more, though its words never come to the chat; the same words again are another turn.
    expect(shown(c, after).working).toBe(false);
    expect(shown(sent(c, said), after).working).toBe(true);
  });

  it("keeps the foot for words still waiting when a turn ahead of them ends", () => {
    let c = statused(running(), { ...about, story: "Once" });
    c = statused(sent(c, "and another"), taken("and another", "c1"));
    c = shown(c, { conversation: "c1", title: "T", messages: [you("a story"), kos("Once.")] });
    c = statused(c, { ...about, story: null });
    expect(c.working).toBe(true);
    // An end that names no words is everything's.
    expect(statused(c, { ...about, said: undefined, story: null }).working).toBe(false);
  });
});

describe("messages with ids", () => {
  const at = { chat: "c1", conversation: "c1", held: false };
  const twice = () => sent(sent({ ...EMPTY, conversation: "c1" }, "yes", undefined, undefined, "id-1"), "yes", undefined, undefined, "id-2");

  it("are told apart though they read the same", () => {
    let c = statused(statused(twice(), { ...at, said: "yes", mid: "id-1", taken: true, command: false }), { ...at, said: "yes", mid: "id-2", story: QUEUED_STORY });
    expect([c.sending, c.queued]).toEqual([["id-1", "id-2"], ["id-2"]]);
    c = statused(c, { ...at, said: "yes", mid: "id-1", story: "› Look" });
    c = shown(c, { conversation: "c1", messages: [{ ...you("yes"), mid: "id-1" }], ids: true });
    expect([c.sending.map((k) => wordsOf(c, k)), c.sending, c.stories.map((x) => x.said)]).toEqual([["yes"], ["id-2"], ["id-1"]]);
    // A Stop takes the second alone, back to the panel it went from: another of this Chrome's draws it no more, and keeps its own.
    expect(statused(c, { ...at, said: "yes", mid: "id-2", error: "Not sent", unread: "yes" }).unsent).toMatchObject([{ words: "yes" }]);
    const other = statused(sent({ ...EMPTY, conversation: "c1" }, "yes", undefined, undefined, "id-9"), { ...at, said: "yes", mid: "id-2", error: "Not sent", unread: "yes", elsewhere: true });
    expect([other.sending, other.unsent]).toEqual([["id-9"], undefined]);
  });

  it("show another panel's under its words, until the chat has them", () => {
    const c = statused({ ...EMPTY, conversation: "c1" }, { ...at, said: "yes", mid: "id-7", taken: true, command: false });
    expect(c.sending.map((k) => wordsOf(c, k))).toEqual(["yes"]);
    expect(shown(c, { conversation: "c1", messages: [{ ...you("yes"), mid: "id-7" }] })).toMatchObject({ sending: [], texts: {} });
  });
});

describe("an ask that leaves undone", () => {
  it("ends its step in the story of a KOS that goes on telling it as at work, and in no other", () => {
    const you = { role: "you", text: "go" };
    const story = (c: Chat, text: string): Chat => statused(c, { conversation: "c1", said: "go", story: text });
    let c = shown(EMPTY, { conversation: "c1", title: "Mugs", messages: [you] });
    c = story(c, "› Read a (done)\n› Run c · waiting on you");
    c = asked(c, { chat: "c1", approval: { id: "a1", tool: "shell.run", summary: "Run c" } });
    const approved = settled(c, { approval: "a1", outcome: "approved" });
    expect([approved.asks, approved.stepAsks]).toEqual([[], []]);
    // Denied here: the press took its card down before KOS said so.
    c = { ...c, asks: [] };
    c = settled(c, { approval: "a1", outcome: "denied" });
    c = story(c, "› Read a (done)\n› Run c · 12s so far\n› Read b");
    expect(toldNow(c, c.stories[0]!).steps.map((s) => [s.what, s.end, s.running])).toEqual([["Read a", undefined, undefined], ["Run c", "denied", undefined], ["Read b", undefined, true]]);
    // The next turn's story is its own.
    c = shown(c, { conversation: "c1", title: "Mugs", messages: [you, { role: "kos", text: "Left." }] });
    expect(c.stories).toEqual([]);
    c = statused(c, { conversation: "c1", said: "more", story: "› Run c" });
    expect(c.stepAsks).toEqual([]);
    expect(toldNow(c, c.stories[0]!).steps[0]).toMatchObject({ what: "Run c", running: true });
  });

  it("never takes the step of an ask pressed here for another's, until KOS settles it", () => {
    const tell = (c: Chat, text: string): Chat => statused(c, { conversation: "c1", said: "go", story: text });
    const both = (["a1", "a2"] as const).reduce((c, id) => asked(c, { chat: "c1", approval: { id, tool: "shell.run", summary: "Run c" } }), shown(EMPTY, { conversation: "c1", title: "Mugs", messages: [{ role: "you", text: "go" }] }));
    let c = tell(both, "› Run c · waiting on you");
    // Yes on the first: its card goes at once, and the story is told again before KOS has it.
    c = tell({ ...c, asks: c.asks.filter((a) => a.id !== "a1") }, "› Run c · waiting on you");
    expect(c.stepAsks.map((a) => [a.id, a.step])).toEqual([["a1", undefined], ["a2", undefined]]);
    c = settled(c, { approval: "a2", outcome: "denied" });
    expect(toldNow(c, c.stories[0]!).steps[0]!.end).toBeUndefined();
    // Never settled, it goes with its turn.
    expect(statused(c, { conversation: "c1", said: "go", story: null }).stepAsks).toEqual([]);
  });
});

describe("one of the owner's messages said again", () => {
  const messages = [
    { role: "you" as const, text: "Compare these", line: 0, at: 1, files: ["mugs.png"] },
    { role: "kos" as const, text: "The 12 oz.", at: 2 },
    { role: "you" as const, text: "And the lids?", line: 1, mid: "m2", at: 3 },
    { role: "kos" as const, text: "None.", at: 4 },
  ];
  const chat = shown(EMPTY, { conversation: "c1", title: "Mugs", messages, ids: true, rewind: true });
  const words = (c: Chat): string[] => [...drawn(c).lines.flatMap((l) => ("text" in l ? [l.text] : [])), ...c.sending.map((key) => wordsOf(c, key))];

  it("is named by its number and what it was seen with, where KOS lets it be", () => {
    expect(chat.rewinds).toBe(true);
    expect(messages.map((l) => (l.role === "you" ? nameOf(l) : 0))).toEqual([{ line: 0, at: 1 }, 0, { line: 1, seen: "m2" }, 0]);
    expect(nameOf({ role: "you", text: "a guest's", at: 1 })).toBeUndefined();
    expect(shown(chat, { conversation: "c1", messages }).rewinds).toBeUndefined();
  });

  it("stands in the place of the old and of what followed, until KOS shows it there", () => {
    const c = saidAgain(chat, { line: 0, at: 1 }, "n1", { words: "Compare those" });
    expect(words(c)).toEqual(["Compare those"]);
    expect(replacedBy(c, "n1")?.files).toEqual(["mugs.png"]);
    // Shown as it was while KOS is at it: still not twice.
    expect(words(shown(c, { conversation: "c1", messages, ids: true, rewind: true }))).toEqual(["Compare those"]);
    const done = shown(c, { conversation: "c1", messages: [{ role: "you", text: "Compare those", line: 0, mid: "n1", at: 9 }], ids: true, rewind: true, running: true });
    expect(words(done)).toEqual(["Compare those"]);
    expect([done.again, done.working]).toEqual([undefined, true]);
  });

  it("refused, leaves the chat as it was, and gives back an edit's words but never a retry's", () => {
    const refused = { conversation: "c1", chat: "c1", mid: "n1", error: "This chat is working." };
    const edit = statused(saidAgain(chat, { line: 1, seen: "m2" }, "n1", { words: "And the straws?" }), { ...refused, said: "And the straws?" });
    expect(words(edit)).toEqual(messages.map((l) => l.text));
    expect(edit.unsent).toMatchObject([{ words: "And the straws?" }]);
    const retry = saidAgain(chat, { line: 1, seen: "m2" }, "n1");
    expect(words(retry)).toEqual(["Compare these", "The 12 oz.", "And the lids?"]);
    expect(statused(retry, refused).unsent).toBeUndefined();
    expect(words(statused(retry, refused))).toEqual(messages.map((l) => l.text));
  });

  it("takes with it what was answered under the messages it replaced", () => {
    const noted = shown(chat, { conversation: "c1", messages, ids: true, rewind: true, notice: { text: "Compacted.", mid: "m2" } });
    const c = saidAgain(noted, { line: 0, at: 1 }, "n1", { words: "Compare those" });
    expect(shown(c, { conversation: "c1", messages: [{ role: "you", text: "Compare those", mid: "n1", at: 9 }], ids: true }).extras).toEqual([]);
  });
});

describe("an ask's card in the panel", () => {
  it("is laid out from all the host sent: what it does, its post, and every warning", () => {
    const sent = { title: "Click the button “Place order”", said: "Place the flour order", place: "In your Chrome", notice: "Acts on a checkout.", warns: true, after: "After reading: portal.example.com", detached: "The chat that asked has stopped.", detail: "Beyond Auto.", post: "Open 8 to 2 this weekend.", always: "Always allow", alwaysTip: "Kept here." };
    expect(askShown({ id: "7", tool: "browser.act", ...sent })).toMatchObject(sent);
  });

  it("is titled by the words an older host sent, and says its reason", () => {
    expect(askShown({ id: "7", tool: "files.rm", summary: "Delete notes.md", reason: "deletes a file" })).toMatchObject({ title: "Delete notes.md", risk: "Deletes a file" });
    expect(askShown({ id: "7", tool: "files.rm" }).title).toBe("files.rm");
  });
});
