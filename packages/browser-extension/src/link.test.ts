import { KOS_SEED, drawingOf, lookOf, type FaceDrawing, type ThemeMode } from "@kos/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Link, type Hello, type Strange } from "./link.js";
import { PROTOCOL } from "./protocol.js";

/** Verifying KOS's welcome waits on a promise the test settles, as WebCrypto may take its time. */
let settle: (ok: boolean) => void = () => undefined;
vi.mock("./keys.js", () => ({
  nonce: () => "ours",
  sign: async () => "signed",
  verify: () => new Promise<boolean>((resolve) => (settle = resolve)),
}));

class FakeSocket {
  static made: FakeSocket[] = [];
  static readonly OPEN = 1;
  readyState = 1;
  sent: string[] = [];
  onmessage: ((e: MessageEvent<string>) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.made.push(this);
  }
  send(text: string): void {
    this.sent.push(text);
  }
  close(): void {}
  frame(frame: Record<string, unknown>): void {
    this.onmessage!({ data: JSON.stringify(frame) } as MessageEvent<string>);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeSocket.made = [];
});

describe("a KOS's line, read in order", () => {
  it("applies the face and theme KOS sends right after its welcome, while the welcome is still being verified", async () => {
    vi.stubGlobal("WebSocket", FakeSocket);
    const faces: FaceDrawing[] = [];
    const themes: ThemeMode[] = [];
    const link = new Link({ url: "http://127.0.0.1:4317", device: "dev_a", onUpdate: () => undefined, hostKey: "k", keys: {} as CryptoKeyPair, hello: () => ({}) as Hello, onCall: async () => ({}), onState: () => undefined, onFace: (f) => void faces.push(f), onTheme: (m) => void themes.push(m.mode) });
    link.start();
    const ws = FakeSocket.made[0]!;
    const face = drawingOf(lookOf(KOS_SEED));
    ws.frame({ t: "challenge", protocol: PROTOCOL, nonce: "theirs" });
    ws.frame({ t: "welcome", name: "KOS", signature: "s" });
    ws.frame({ t: "face", face });
    ws.frame({ t: "theme", mode: "light" });
    await vi.waitFor(() => expect(ws.sent.length).toBe(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(link.online).toBe(false);
    settle(true);
    await vi.waitFor(() => expect(themes).toEqual(["light"]));
    expect(faces).toEqual([face]);
    expect(link.online).toBe(true);
    link.stop();
  });

  it("reads the frames after one that failed", async () => {
    vi.stubGlobal("WebSocket", FakeSocket);
    const themes: ThemeMode[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let first = true;
    const link = new Link({ url: "http://127.0.0.1:4317", device: "dev_a", onUpdate: () => undefined, hostKey: "k", keys: {} as CryptoKeyPair, hello: () => ({}) as Hello, onCall: async () => ({}), onState: () => undefined, onFace: () => undefined, onTheme: (m) => {
      if (first) {
        first = false;
        throw new Error("drawing failed");
      }
      themes.push(m.mode);
    } });
    link.start();
    const ws = FakeSocket.made[0]!;
    ws.frame({ t: "challenge", protocol: PROTOCOL, nonce: "theirs" });
    ws.frame({ t: "welcome", name: "KOS", signature: "s" });
    await vi.waitFor(() => expect(ws.sent.length).toBe(1));
    await new Promise((r) => setTimeout(r, 0));
    settle(true);
    ws.frame({ t: "theme", mode: "light" });
    ws.frame({ t: "theme", mode: "dark" });
    await vi.waitFor(() => expect(themes).toEqual(["dark"]));
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    link.stop();
  });

  it("answers calls side by side, so a long one does not hold the frames after it", async () => {
    vi.stubGlobal("WebSocket", FakeSocket);
    const themes: ThemeMode[] = [];
    let finish: () => void = () => undefined;
    const link = new Link({ url: "http://127.0.0.1:4317", device: "dev_a", onUpdate: () => undefined, hostKey: "k", keys: {} as CryptoKeyPair, hello: () => ({}) as Hello, onCall: (method) => (method === "slow" ? new Promise((r) => (finish = () => r({ done: true }))) : Promise.resolve({ quick: true })), onState: () => undefined, onFace: () => undefined, onTheme: (m) => void themes.push(m.mode) });
    link.start();
    const ws = FakeSocket.made[0]!;
    ws.frame({ t: "challenge", protocol: PROTOCOL, nonce: "theirs" });
    ws.frame({ t: "welcome", name: "KOS", signature: "s" });
    await vi.waitFor(() => expect(ws.sent.length).toBe(1));
    await new Promise((r) => setTimeout(r, 0));
    settle(true);
    ws.frame({ t: "call", id: 1, method: "slow", params: {} });
    ws.frame({ t: "call", id: 2, method: "quick", params: {} });
    ws.frame({ t: "theme", mode: "dark" });
    await vi.waitFor(() => expect(themes).toEqual(["dark"]));
    await vi.waitFor(() => expect(ws.sent.some((f) => JSON.parse(f).id === 2)).toBe(true));
    finish();
    await vi.waitFor(() => expect(ws.sent.some((f) => JSON.parse(f).id === 1)).toBe(true));
    link.stop();
  });

  /** A link through its handshake on a fake socket, its states kept. */
  async function welcomed(verified = true): Promise<{ link: Link; ws: FakeSocket; states: string[] }> {
    vi.stubGlobal("WebSocket", FakeSocket);
    const states: string[] = [];
    const link = new Link({ url: "http://127.0.0.1:4317", device: "dev_a", onUpdate: () => undefined, hostKey: "k", keys: {} as CryptoKeyPair, hello: () => ({}) as Hello, onCall: async () => ({}), onState: (s) => void states.push(s), onFace: () => undefined, onTheme: () => undefined });
    link.start();
    const ws = FakeSocket.made[0]!;
    ws.frame({ t: "challenge", protocol: PROTOCOL, nonce: "theirs" });
    ws.frame({ t: "welcome", name: "KOS", signature: "s" });
    await vi.waitFor(() => expect(ws.sent.length).toBe(1));
    await new Promise((r) => setTimeout(r, 0));
    settle(verified);
    await vi.waitFor(() => expect(states.at(-1)).toBe(verified ? "online" : "not-kos"));
    return { link, ws, states };
  }

  it("gives up on a line KOS has gone silent on, though its socket says open, and dials again", async () => {
    // The clock and the pings the test's; the wait to dial again Node's own.
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const { link, ws, states } = await welcomed();
    try {
      // Pongs keep it up.
      for (let i = 0; i < 3; i++) {
        vi.advanceTimersByTime(20_000);
        ws.frame({ t: "pong" });
        await new Promise((r) => setTimeout(r, 0));
      }
      expect(link.online).toBe(true);
      // Then nothing: offline within two pings and a little, and dialled again.
      vi.advanceTimersByTime(60_000);
      expect(link.online).toBe(false);
      expect(states.at(-1)).toBe("offline");
      await vi.waitFor(() => expect(FakeSocket.made.length).toBe(2), { timeout: 3_000 });
    } finally {
      vi.useRealTimers();
      link.stop();
    }
  });

  /** A link where a page nobody may read answers while `up`, its states and the times it was told of kept; `tried` is the next try, failed. */
  function elsewhere(strange?: Strange): { link: Link; states: string[]; told: (Strange | undefined)[]; at: { up: boolean }; tried: () => Promise<void> } {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubGlobal("WebSocket", FakeSocket);
    const at = { up: true };
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      if (!at.up || init.mode !== "no-cors") throw new TypeError("Failed to fetch");
      return Response.error();
    });
    const states: string[] = [];
    const told: (Strange | undefined)[] = [];
    const link = new Link({ url: "https://kos.example", device: "dev_a", onUpdate: () => undefined, hostKey: "k", keys: {} as CryptoKeyPair, hello: () => ({}) as Hello, onCall: async () => ({}), onState: (s) => void states.push(s), onFace: () => undefined, onTheme: () => undefined, onStrange: (t) => void told.push(t), ...(strange ? { strange } : {}) });
    const tried = async (): Promise<void> => {
      link.start();
      FakeSocket.made.at(-1)!.onclose!({ code: 1006, reason: "" });
      await new Promise((r) => setTimeout(r, 10));
    };
    return { link, states, told, at, tried };
  }

  it("says something else answers where KOS was only after a minute and several tries of it, and until KOS does", async () => {
    const { link, states, told, at, tried } = elsewhere();
    try {
      const since = Date.now();
      await tried();
      vi.setSystemTime(since + 40_000);
      for (let i = 0; i < 4; i++) await tried();
      // A KOS restarting behind a proxy reads the same for as long as that takes.
      expect(new Set(states)).toEqual(new Set(["connecting", "offline"]));
      expect(told.at(-1)).toEqual({ since, tries: 5 });
      vi.setSystemTime(since + 61_000);
      await tried();
      expect(states.at(-1)).toBe("not-there");
      const said = states.length;
      await tried();
      expect(states).toHaveLength(said);
      at.up = false;
      await tried();
      expect(states.at(-1)).toBe("offline");
      expect(told.at(-1)).toBeUndefined();
      // From the start again.
      at.up = true;
      await tried();
      expect(states.at(-1)).toBe("offline");
    } finally {
      vi.useRealTimers();
      link.stop();
    }
  });

  it("goes on from what the last link to the address knew, and takes no sleep for a minute of tries", async () => {
    for (const [tries, said] of [[5, "not-there"], [1, "offline"]] as const) {
      const { link, states, tried } = elsewhere({ since: Date.now() - 8 * 3_600_000, tries });
      try {
        await tried();
        expect(states.at(-1), String(tries)).toBe(said);
      } finally {
        vi.useRealTimers();
        link.stop();
      }
    }
  });

  it("takes KOS's word that it removed this Chrome on a line it proved, and nobody's on one it did not", async () => {
    for (const proved of [true, false]) {
      vi.stubGlobal("WebSocket", FakeSocket);
      FakeSocket.made = [];
      const heard: string[] = [];
      const link = new Link({ url: "http://127.0.0.1:4317", device: "dev_a", onUpdate: () => undefined, hostKey: "k", keys: {} as CryptoKeyPair, hello: () => ({}) as Hello, onCall: async () => ({}), onState: (s) => void heard.push(s), onFace: () => undefined, onTheme: () => undefined, onRemoved: () => void heard.push("removed") });
      link.start();
      const ws = FakeSocket.made[0]!;
      ws.frame({ t: "challenge", protocol: PROTOCOL, nonce: "theirs" });
      await vi.waitFor(() => expect(ws.sent.length).toBe(1));
      if (proved) {
        ws.frame({ t: "welcome", name: "KOS", signature: "s" });
        await new Promise((r) => setTimeout(r, 0));
        settle(true);
        await vi.waitFor(() => expect(heard.at(-1)).toBe("online"));
      }
      ws.onclose!({ code: 4003, reason: "unknown device: pair again" });
      expect(heard).toEqual(proved ? ["connecting", "online", "removed", "unpaired"] : ["connecting", "unpaired"]);
      link.stop();
    }
  });

  /** A link as far as its hello, on a socket of its own. */
  async function greeted(more: Partial<ConstructorParameters<typeof Link>[0]> = {}): Promise<{ link: Link; ws: FakeSocket; states: string[] }> {
    vi.stubGlobal("WebSocket", FakeSocket);
    const states: string[] = [];
    const link = new Link({ url: "http://127.0.0.1:4317", device: "dev_a", onUpdate: () => undefined, hostKey: "k", keys: {} as CryptoKeyPair, hello: () => ({}) as Hello, onCall: async () => ({}), onState: (s) => void states.push(s), onFace: () => undefined, onTheme: () => undefined, ...more });
    link.start();
    const ws = FakeSocket.made[0]!;
    ws.frame({ t: "challenge", protocol: PROTOCOL, nonce: "theirs" });
    await new Promise((r) => setTimeout(r, 0));
    return { link, ws, states };
  }

  it("got as far as KOS once its hello went, unless KOS turned that away", async () => {
    for (const [code, reached] of [[4001, false], [4003, false], [4010, false], [4009, true], [1006, true]] as const) {
      FakeSocket.made = [];
      const { link, ws } = await greeted();
      expect(ws.sent).toHaveLength(1);
      expect(link.reached).toBe(true);
      ws.onclose!({ code, reason: "" });
      expect(link.reached, String(code)).toBe(reached);
      link.stop();
    }
  });

  it("says nothing to a KOS it may not greet, which so leaves the device's other line be", async () => {
    const { link, ws } = await greeted({ mayGreet: () => false });
    expect(ws.sent).toEqual([]);
    expect(link.reached).toBe(false);
    link.stop();
  });

  it("reads nothing on for a socket that is no longer its line", async () => {
    vi.stubGlobal("WebSocket", FakeSocket);
    const { link, states } = await greeted();
    // Stopped, and dialled anew, while the welcome is still being verified.
    FakeSocket.made[0]!.frame({ t: "welcome", name: "KOS", signature: "s" });
    await new Promise((r) => setTimeout(r, 0));
    link.stop();
    link.start();
    settle(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(link.online).toBe(false);
    expect(states).not.toContain("online");
    // And while a challenge is being signed: its hello is not the new socket's.
    FakeSocket.made[1]!.frame({ t: "challenge", protocol: PROTOCOL, nonce: "theirs" });
    link.stop();
    link.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(FakeSocket.made[2]!.sent).toEqual([]);
    link.stop();
  });

  it("dials once more when put out by a trial's late hello, and no further", async () => {
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")));
    const { link, states } = await greeted();
    vi.useFakeTimers();
    try {
      link.backOn();
      const last = () => FakeSocket.made.at(-1)!;
      last().onclose!({ code: 4009, reason: "replaced" });
      expect(states.at(-1)).toBe("offline");
      const dials = FakeSocket.made.length;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(FakeSocket.made).toHaveLength(dials + 1);
      last().onclose!({ code: 4009, reason: "replaced" });
      expect(states.at(-1)).toBe("replaced");
      // Nor one put out once that is long past.
      link.backOn();
      await vi.advanceTimersByTimeAsync(30_000);
      last().onclose!({ code: 4009, reason: "replaced" });
      expect(states.at(-1)).toBe("replaced");
      link.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes one welcome: a second starts no second ping", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const { link, ws, states } = await welcomed();
      ws.frame({ t: "welcome", name: "KOS", signature: "s" });
      await new Promise((r) => setTimeout(r, 0));
      settle(true);
      await new Promise((r) => setTimeout(r, 0));
      expect(vi.getTimerCount()).toBe(1);
      expect(states.filter((s) => s === "online")).toHaveLength(1);
      link.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("pings no more once it is stopped", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const { link } = await welcomed();
      expect(vi.getTimerCount()).toBe(1);
      link.stop();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a host that could not prove it is KOS refused, and out of the minute's round", async () => {
    const { link, ws, states } = await welcomed(false);
    ws.onclose!({ code: 1008, reason: "not KOS" });
    expect(states.at(-1)).toBe("not-kos");
    expect(link.distrusted).toBe(true);
    link.stop();
  });
});
