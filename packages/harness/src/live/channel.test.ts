import { describe, expect, it } from "vitest";

import { Channel } from "./channel.js";

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("Channel", () => {
  it("hands items over in the order they were pushed", async () => {
    const ch = new Channel<number>(4);
    await ch.push(1);
    await ch.push(2);
    ch.close();
    const got: number[] = [];
    for await (const n of ch) got.push(n);
    expect(got).toEqual([1, 2]);
  });

  it("holds a producer back once it is full, until the reader takes one", async () => {
    const ch = new Channel<number>(2);
    await ch.push(1);
    await ch.push(2);
    let third = false;
    void ch.push(3).then(() => (third = true));
    await tick();
    expect(third).toBe(false);
    const reader = ch[Symbol.asyncIterator]();
    expect((await reader.next()).value).toBe(1);
    await tick();
    expect(third).toBe(true);
  });

  it("ends the reader after what is buffered, and throws a failure then", async () => {
    const ch = new Channel<number>(2);
    await ch.push(1);
    ch.close(new Error("cut off"));
    const reader = ch[Symbol.asyncIterator]();
    expect((await reader.next()).value).toBe(1);
    await expect(reader.next()).rejects.toThrow("cut off");
  });

  it("lets a waiting producer go when it is closed, and keeps nothing pushed after", async () => {
    const ch = new Channel<number>(1);
    await ch.push(1);
    const waiting = ch.push(2);
    ch.close();
    await waiting;
    await ch.push(3);
    const got: number[] = [];
    for await (const n of ch) got.push(n);
    expect(got).toEqual([1]);
  });
});
