// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { arrivalCount, arrivedByStep, atRest, closeTo, goBack, goTo, holdPage, keepPlace, keptPlace, leaveLayer, offOwnLayer, onArrive, onEntry, onFreeLayer, openRoot, overPage, position, previousHash, pushLayer, dropLayer, releaseLayer, replaceHash, sender, startHistory, watchStepKeys, type Arrival } from "./navhistory.js";

/** Lets the browser's queued work (a step's popstate, a hashchange) run. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

/** A link, as the address bar or an anchor makes one: a new entry. */
async function link(hash: string): Promise<void> {
  goTo(hash);
  await settle();
}

async function back(): Promise<void> {
  history.back();
  await settle();
}

let stop: () => void;
beforeEach(async () => {
  sessionStorage.clear();
  history.replaceState(null, "", "#/chats/a");
  await settle();
  stop = startHistory(window);
});
afterEach(() => stop());

describe("the tab's history", () => {
  it("tells a link from Back and Forward, and knows the entry before", async () => {
    const start = position();
    await link("#/artifacts/x");
    expect(position()).toBe(start + 1);
    expect(arrivedByStep()).toBe(false);
    expect(previousHash()).toBe("#/chats/a");
    await back();
    expect(position()).toBe(start);
    expect(arrivedByStep()).toBe(true);
    expect(window.location.hash).toBe("#/chats/a");
    history.forward();
    await settle();
    expect(position()).toBe(start + 1);
    expect(arrivedByStep()).toBe(true);
  });

  it("keeps a replace in its place, whoever calls it, so Back is still Back", async () => {
    const start = position();
    await link("#/calendar");
    // A page's own query, as the calendar keeps its view: no entry, and the stamp stays.
    history.replaceState(null, "", "#/calendar?view=week");
    expect(position()).toBe(start + 1);
    await link("#/inbox");
    await back();
    expect(window.location.hash).toBe("#/calendar?view=week");
    expect(position()).toBe(start + 1);
    expect(arrivedByStep()).toBe(true);
  });

  it("goes to a new address in place, and says so as a hashchange", async () => {
    const heard = vi.fn();
    window.addEventListener("hashchange", heard);
    const start = position();
    replaceHash("#/blobs/recap/c1");
    window.removeEventListener("hashchange", heard);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(position()).toBe(start);
    expect(window.location.hash).toBe("#/blobs/recap/c1");
  });

  it("goes back to the page that sent you, and to the parent where none did, which nothing sent you to either", async () => {
    // Opened on its address: the parent, a root from then on, so the two do not send you to each other.
    await link("#/project/bakery/c1");
    stop();
    window.history.replaceState(null, "");
    stop = startHistory();
    expect(sender()).toBeUndefined();
    goBack("#/project/bakery");
    await settle();
    expect(window.location.hash).toBe("#/project/bakery");
    expect(previousHash()).toBe("#/project/bakery/c1");
    expect(sender()).toBeUndefined();
    // Sent there by a link: the page it was on, as a step back.
    await link("#/inbox");
    const inbox = position();
    await link("#/project/bakery/c1");
    expect(sender()).toEqual({ hash: "#/inbox", at: inbox, steps: 1 });
    goBack("#/project/bakery");
    await settle();
    expect([window.location.hash, position(), arrivedByStep()]).toEqual(["#/inbox", inbox, true]);
  });

  it("keeps a root one through a replace, a reload and a step back, and marks no other page", async () => {
    await link("#/inbox");
    openRoot("#/projects");
    await settle();
    expect(window.location.hash).toBe("#/projects");
    expect(sender()).toBeUndefined();
    window.history.replaceState(null, "", "#/projects?sort=name");
    expect(sender()).toBeUndefined();
    stop();
    stop = startHistory();
    expect(sender()).toBeUndefined();
    await link("#/project/bakery");
    expect(sender()?.hash).toBe("#/projects?sort=name");
    window.history.back();
    await settle();
    expect(sender()).toBeUndefined();
    // Chosen while it is shown: no entry, and the next page is not marked for it.
    openRoot(window.location.hash);
    await link("#/files");
    expect(sender()?.hash).toBe("#/projects?sort=name");
  });

  it("has no sender while an overlay holds the entry, and passes over an entry of the same address", async () => {
    await link("#/inbox");
    await link("#/chats/a");
    const layer = pushLayer();
    expect([sender(), overPage()]).toEqual([undefined, true]);
    releaseLayer(layer);
    expect(sender()).toMatchObject({ hash: "#/inbox", steps: 2 });
  });

  it("shuts an addressed sheet back to the entry it opened over, else in place", async () => {
    await link("#/schedule");
    await link("#/schedule/7");
    closeTo("#/schedule");
    await settle();
    expect(window.location.hash).toBe("#/schedule");
    expect(arrivedByStep()).toBe(true);
    // Opened by its own address, with no list before it: the list takes its place.
    await link("#/inbox");
    await link("#/schedule/8");
    const at = position();
    closeTo("#/schedule");
    await settle();
    expect(window.location.hash).toBe("#/schedule");
    expect(position()).toBe(at);
  });

  it("gives a place back only on a step, never on a link", async () => {
    keepPlace("page", 400);
    await link("#/artifacts/x");
    expect(keptPlace("page")).toBeUndefined();
    await back();
    expect(keptPlace("page")).toBe(400);
    await link("#/inbox");
    expect(keptPlace("page")).toBeUndefined();
  });

  it("forgets the places kept on entries a push cut off", async () => {
    await link("#/inbox");
    keepPlace("page", 900);
    await back();
    // A new page where #/inbox stood: the same place in history, none of its scroll.
    await link("#/files");
    await back();
    history.forward();
    await settle();
    expect(window.location.hash).toBe("#/files");
    expect(keptPlace("page")).toBeUndefined();
  });

  it("tells each arrival after it is stamped", async () => {
    const seen: [number, boolean][] = [];
    const off = onArrive((a) => seen.push([a.pos, a.traversed]));
    const start = position();
    await link("#/inbox");
    await back();
    off();
    expect(seen).toEqual([
      [start + 1, false],
      [start, true],
    ]);
  });
});

describe("an overlay's entry", () => {
  it("is the same address over the page, and its own close takes it back off", async () => {
    const start = position();
    const at = pushLayer();
    expect(at).toBe(start + 1);
    expect(window.location.hash).toBe("#/chats/a");
    dropLayer(at);
    await settle();
    expect(position()).toBe(start);
  });

  it("is not an arrival, coming or going: the page under it was not left, and nothing of it is put back", async () => {
    await link("#/files");
    await back();
    const count = arrivalCount();
    keepPlace("page", 300);
    const heard: boolean[] = [];
    const pages: Arrival[] = [];
    const stops = [onEntry((still) => heard.push(still)), onArrive((a) => pages.push(a))];
    dropLayer(pushLayer());
    await settle();
    pushLayer();
    await back();
    stops.forEach((off) => off());
    expect(heard).toEqual([true, true, true, true]);
    expect(pages).toEqual([]);
    expect(arrivalCount()).toBe(count);
    // The next page is one, and the way back from it.
    await link("#/calendar");
    expect(arrivalCount()).toBe(count + 1);
    await back();
    expect(keptPlace("page")).toBe(300);
  });

  it("with an address of its own is a page, a menu over which is no arrival either", async () => {
    await link("#/history");
    const run = pushLayer();
    replaceHash("#/history?run=1");
    await link("#/chats/b");
    releaseLayer(run);
    await back();
    expect(window.location.hash).toBe("#/history?run=1");
    const count = arrivalCount();
    dropLayer(pushLayer());
    await settle();
    expect([position(), arrivalCount()]).toEqual([run, count]);
    // Off it to the list is one.
    await back();
    expect([window.location.hash, arrivalCount()]).toEqual(["#/history", count + 1]);
  });

  it("drops an address asked for on a page the tab has gone on from", async () => {
    await link("#/history");
    const layer = pushLayer();
    leaveLayer(layer);
    replaceHash("#/history?run=1");
    await link("#/chats/b");
    dropLayer(layer);
    await settle();
    expect(window.location.hash).toBe("#/chats/b");
    await back();
    expect(window.location.hash).toBe("#/history");
  });

  it("left by a choice, has what that does with the address done on the page's own entry", async () => {
    await link("#/files/a?open=1");
    const page = position();
    const layer = pushLayer();
    leaveLayer(layer);
    replaceHash("#/files");
    expect(window.location.hash).toBe("#/files/a?open=1");
    dropLayer(layer);
    await settle();
    expect([window.location.hash, position(), previousHash()]).toEqual(["#/files", page, "#/chats/a"]);
  });

  it("is stepped over once its overlay has gone, the way the reader was going", async () => {
    const start = position();
    const at = pushLayer();
    // A link from inside the overlay: the overlay goes with the page, its entry stays behind.
    await link("#/files");
    dropLayer(at);
    await settle();
    expect(window.location.hash).toBe("#/files");
    await back();
    await settle();
    expect(position()).toBe(start);
    expect(window.location.hash).toBe("#/chats/a");
  });
});

describe("an overlay's entry, at the ends", () => {
  it("is a page view of its own when Forward lands on it with nothing past it", async () => {
    const start = position();
    const at = pushLayer();
    await back();
    // Shut by Back; Forward lands on its entry, and there is nothing to step on to.
    dropLayer(at);
    history.forward();
    await new Promise((r) => setTimeout(r, 300));
    expect(position()).toBe(start + 1);
    expect(arrivedByStep()).toBe(true);
    expect((history.state as { kosLayer?: number }).kosLayer).toBeUndefined();
  });

  it("is a page view after a reload, its overlay not having come back", () => {
    stop();
    history.replaceState({ kosPos: 4, kosRun: "earlier", kosLayer: 4 }, "", "#/chats/a");
    stop = startHistory(window);
    expect(position()).toBe(4);
    expect((history.state as { kosLayer?: number }).kosLayer).toBeUndefined();
  });
});

describe("runs of the tab's history", () => {
  it("reads an earlier run's entries with that run's addresses, not the new one's", async () => {
    await link("#/inbox");
    const old = history.state as { kosRun: string; kosPos: number };
    // The tab left KOS and came back by a link: a new document, a new run from 0.
    stop();
    history.replaceState(null, "", "#/files");
    stop = startHistory(window);
    expect(position()).toBe(0);
    await link("#/memory");
    expect(previousHash()).toBe("#/files");
    // Back into the earlier run (as a step back into its document would): its own addresses.
    stop();
    history.replaceState({ kosPos: old.kosPos, kosRun: old.kosRun }, "", "#/inbox");
    stop = startHistory(window);
    expect(previousHash()).toBe("#/chats/a");
  });
});

describe("the keys and buttons that step", () => {
  it("steps on Cmd+[ and Cmd+], and the side buttons, but not in a field", async () => {
    Object.defineProperty(window.navigator, "platform", { value: "MacIntel", configurable: true });
    const off = watchStepKeys(window);
    await link("#/inbox");
    const key = new KeyboardEvent("keydown", { key: "[", metaKey: true, cancelable: true, bubbles: true });
    window.dispatchEvent(key);
    await settle();
    expect(key.defaultPrevented).toBe(true);
    expect(window.location.hash).toBe("#/chats/a");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "]", metaKey: true, bubbles: true }));
    await settle();
    expect(window.location.hash).toBe("#/inbox");
    window.dispatchEvent(new MouseEvent("mouseup", { button: 3, bubbles: true }));
    await settle();
    expect(window.location.hash).toBe("#/chats/a");
    const plain = document.body.appendChild(document.createElement("div"));
    plain.setAttribute("contenteditable", "plaintext-only");
    plain.dispatchEvent(new KeyboardEvent("keydown", { key: "]", metaKey: true, bubbles: true }));
    await settle();
    expect(window.location.hash).toBe("#/chats/a");
    plain.remove();
    const field = document.body.appendChild(document.createElement("textarea"));
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "]", metaKey: true, bubbles: true }));
    await settle();
    expect(window.location.hash).toBe("#/chats/a");
    field.remove();
    off();
  });
});

describe("waiting off an overlay's entry", () => {
  it("acts as its own entry is stepped off, the one under it kept, once only", async () => {
    const under = pushLayer();
    await settle();
    const own = pushLayer();
    await settle();
    const acted = vi.fn();
    offOwnLayer(acted);
    dropLayer(own);
    await settle();
    expect(acted).toHaveBeenCalledOnce();
    expect(position()).toBe(under);
    await new Promise((r) => setTimeout(r, 450));
    expect(acted).toHaveBeenCalledOnce();
    dropLayer(under);
    await settle();
  });

  it("acts at once on an overlay's entry no overlay holds any more (a pane kept as the window widened)", async () => {
    const kept = pushLayer();
    await settle();
    releaseLayer(kept);
    const acted = vi.fn();
    offOwnLayer(acted);
    expect(acted).toHaveBeenCalledOnce();
    // A question over it waits for its own entry, and acts once.
    const asked = pushLayer();
    await settle();
    const confirmed = vi.fn();
    offOwnLayer(confirmed);
    expect(confirmed).not.toHaveBeenCalled();
    dropLayer(asked);
    await settle();
    expect(confirmed).toHaveBeenCalledOnce();
    expect(position()).toBe(kept);
    await new Promise((r) => setTimeout(r, 450));
    expect(confirmed).toHaveBeenCalledOnce();
  });

  it("tells an overlay's entry no overlay holds from a held one and from a page's", async () => {
    expect(onFreeLayer()).toBe(false);
    const layer = pushLayer();
    await settle();
    expect(onFreeLayer()).toBe(false);
    releaseLayer(layer);
    expect(onFreeLayer()).toBe(true);
    await back();
    expect(onFreeLayer()).toBe(false);
  });

  it("gives up without acting if the owner went somewhere else while it waited", async () => {
    pushLayer();
    await settle();
    const acted = vi.fn();
    offOwnLayer(acted);
    await link("#/inbox");
    await new Promise((r) => setTimeout(r, 450));
    expect(acted).not.toHaveBeenCalled();
  });

  it("acts anyway, once, if the step off never comes", async () => {
    pushLayer();
    await settle();
    const acted = vi.fn();
    offOwnLayer(acted);
    await new Promise((r) => setTimeout(r, 450));
    expect(acted).toHaveBeenCalledOnce();
    await back();
    expect(acted).toHaveBeenCalledOnce();
  });
});

describe("an overlay opened as a step off another's entry is on its way", () => {
  /** An overlay shut by its own close, its step back asked for and not landed. */
  const shutting = async (): Promise<number> => {
    const layer = pushLayer();
    await settle();
    dropLayer(layer);
    return layer;
  };

  it("has its entry once the step lands, not one the step takes the tab off", async () => {
    const start = position();
    await shutting();
    let opened: number | undefined;
    atRest(() => (opened = pushLayer()));
    expect(opened).toBeUndefined();
    await settle();
    expect(opened).toBe(start + 1);
    expect(position()).toBe(start + 1);
    dropLayer(opened!);
    await settle();
  });

  it("has one entry though another waited for the same step and made its own first", async () => {
    const start = position();
    await shutting();
    const opened: number[] = [];
    atRest(() => opened.push(pushLayer()));
    atRest(() => opened.push(pushLayer()));
    await settle();
    // The first's push arrives, and that arrival opens the second, over it.
    expect([...opened].sort()).toEqual([start + 1, start + 2]);
    expect(position()).toBe(start + 2);
  });

  it("has none when it is called off, in the very arrival it waited for too", async () => {
    await shutting();
    const second = vi.fn();
    let callOff = (): void => undefined;
    atRest(() => callOff());
    callOff = atRest(second);
    await settle();
    expect(second).not.toHaveBeenCalled();
    await link("#/inbox");
    expect(second).not.toHaveBeenCalled();
  });

  it("has its entry all the same should the step never land", async () => {
    const layer = pushLayer();
    await settle();
    const lost = vi.spyOn(history, "back").mockImplementation(() => undefined);
    dropLayer(layer);
    lost.mockRestore();
    const opened = vi.fn();
    atRest(opened);
    // Late is not lost: what waits would move the entry the step is still to leave.
    await new Promise((r) => setTimeout(r, 1000));
    expect(opened).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 4100));
    expect(opened).toHaveBeenCalledOnce();
  }, 10_000);

  it("shuts a sheet by its address however late the steps off its question land", async () => {
    await link("#/schedule");
    await link("#/schedule/31");
    const sheet = pushLayer();
    await settle();
    const question = pushLayer(true);
    await settle();
    const real = history.back.bind(history);
    vi.spyOn(history, "back").mockImplementationOnce(() => void setTimeout(real, 700));
    dropLayer(question);
    dropLayer(sheet);
    closeTo("#/schedule");
    await new Promise((r) => setTimeout(r, 1000));
    expect(window.location.hash).toBe("#/schedule");
    vi.restoreAllMocks();
  });

  it("gives up on a step after 5 s, and one that lands later opens the sheet again rather than lose the tab's place", async () => {
    await link("#/schedule");
    await link("#/schedule/31");
    const sheet = pushLayer();
    await settle();
    const question = pushLayer(true);
    await settle();
    const real = history.back.bind(history);
    vi.spyOn(history, "back").mockImplementationOnce(() => void setTimeout(real, 5600));
    dropLayer(question);
    dropLayer(sheet);
    closeTo("#/schedule");
    await new Promise((r) => setTimeout(r, 5300));
    expect(window.location.hash).toBe("#/schedule");
    await new Promise((r) => setTimeout(r, 600));
    expect(window.location.hash).toBe("#/schedule/31");
    // Nothing is stuck: its × goes to the list from there.
    closeTo("#/schedule");
    await settle();
    expect(window.location.hash).toBe("#/schedule");
    vi.restoreAllMocks();
  }, 10_000);

  it("asks an open draft before an address typed is heard, and goes there once told to", async () => {
    await link("#/schedule/31");
    const start = position();
    const heard = vi.fn();
    window.addEventListener("hashchange", heard);
    let go: (() => void) | undefined;
    const free = holdPage((then) => {
      if (go) return false;
      go = then;
      return true;
    });
    await link("#/inbox");
    await settle();
    expect(window.location.hash).toBe("#/schedule/31");
    expect(position()).toBe(start);
    expect(heard.mock.calls.filter(([e]) => (e as HashChangeEvent).newURL.endsWith("#/inbox"))).toEqual([]);
    go!();
    await settle();
    expect(window.location.hash).toBe("#/inbox");
    window.removeEventListener("hashchange", heard);
    free();
  });

  it("asks an open draft before a step over several entries is heard, and lands where that was going", async () => {
    await link("#/inbox");
    await link("#/schedule");
    await link("#/schedule/31");
    const start = position();
    const sheet = pushLayer();
    await settle();
    const heard = vi.fn();
    window.addEventListener("hashchange", heard);
    const arrived = vi.fn();
    const off = onArrive(arrived);
    let go: (() => void) | undefined;
    const free = holdPage((then) => {
      if (go) return false;
      go = then;
      return true;
    });
    history.go(-3);
    await settle();
    await settle();
    expect(window.location.hash).toBe("#/schedule/31");
    expect(position()).toBe(sheet);
    expect(arrived).not.toHaveBeenCalled();
    expect(heard.mock.calls.filter(([e]) => (e as HashChangeEvent).newURL.endsWith("#/inbox"))).toEqual([]);
    // Told to: the sheet's own entry goes first, and the step ends where it was asked to.
    dropLayer(sheet);
    atRest(() => go!());
    await settle();
    await settle();
    expect(window.location.hash).toBe("#/inbox");
    expect(position()).toBe(start - 2);
    window.removeEventListener("hashchange", heard);
    off();
    free();
  });

  it("asks nothing of the page's draft where a step only shuts what is over it", async () => {
    await link("#/schedule/31");
    const start = position();
    pushLayer();
    await settle();
    pushLayer(true);
    await settle();
    const ask = vi.fn(() => true);
    const free = holdPage(ask);
    history.go(-2);
    await settle();
    expect(position()).toBe(start);
    expect(ask).not.toHaveBeenCalled();
    free();
  });

  it("asks every open draft, the last opened first, until one has something to lose", async () => {
    const asked: string[] = [];
    const under = holdPage(() => asked.push("under") > 0);
    const over = holdPage(() => (asked.push("over"), false));
    goTo("#/blobs");
    await settle();
    expect(asked).toEqual(["over", "under"]);
    expect(window.location.hash).not.toBe("#/blobs");
    over();
    under();
  });
});
