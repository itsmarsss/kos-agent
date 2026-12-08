import { describe, expect, it } from "vitest";

import { overlap, tipFallback, tipPlace, type Box, type TipSide, type TipSpot } from "./tipPlace.js";

const ROOM = { gap: 8, edge: 8, inset: 12 };
const BESIDE: TipSide[] = ["right", "left", "bottom", "top"];
const VIEW: Box = { left: 0, top: 0, right: 1200, bottom: 800 };
const CARD = { width: 300, height: 160 };
const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, right: left + width, bottom: top + height });
const cardBox = (s: TipSpot, c = CARD): Box => box(s.left, s.top, c.width, c.height);
const inside = (a: Box, b: Box, edge = ROOM.edge): boolean => a.left >= b.left + edge && a.top >= b.top + edge && a.right <= b.right - edge && a.bottom <= b.bottom - edge;

describe("tipPlace", () => {
  it("goes right of a month chip, clear of it, its arrow on the chip's middle", () => {
    const chip = box(400, 300, 150, 20);
    const s = tipPlace(chip, CARD, VIEW, BESIDE, ROOM)!;
    expect(s.side).toBe("right");
    expect(s.left).toBe(chip.right + 8);
    expect(s.top + s.arrow).toBe(310);
    expect(overlap(cardBox(s), chip)).toBeNull();
  });

  it("flips left in the right column, and below or above when neither side holds it", () => {
    const right = box(1030, 300, 150, 20);
    expect(tipPlace(right, CARD, VIEW, BESIDE, ROOM)?.side).toBe("left");
    const wide = box(100, 300, 1000, 40);
    expect(tipPlace(wide, CARD, VIEW, BESIDE, ROOM)?.side).toBe("bottom");
    const wideLow = box(100, 700, 1000, 40);
    expect(tipPlace(wideLow, CARD, VIEW, BESIDE, ROOM)?.side).toBe("top");
  });

  it("slides along its side to stay inside near the bottom, the arrow still on the chip", () => {
    const chip = box(20, 760, 150, 20);
    const s = tipPlace(chip, CARD, VIEW, BESIDE, ROOM)!;
    expect(s.side).toBe("right");
    expect(s.top).toBe(800 - 8 - 160);
    expect(s.top + s.arrow).toBe(770);
    expect(inside(cardBox(s), VIEW)).toBe(true);
  });

  it("gives up the edge's margin, never the window, so the arrow reaches a chip at the very edge", () => {
    const chip = box(20, 784, 150, 16);
    const s = tipPlace(chip, { width: 300, height: 60 }, VIEW, ["right"], ROOM)!;
    // Held 8px in, its arrow would stop above the chip; it goes to the window's edge instead.
    expect([s.top, s.arrow]).toEqual([740, 48]);
    expect(s.top + s.arrow).toBeGreaterThan(chip.top);
  });

  it("is above, else below, for a plain tip, slid inside side to side", () => {
    const chip = box(4, 10, 60, 20);
    const s = tipPlace(chip, { width: 200, height: 50 }, VIEW, ["top", "bottom"], ROOM)!;
    expect([s.side, s.left, s.top, s.arrow]).toEqual(["bottom", 8, 38, 26]);
    const mid = tipPlace(box(500, 300, 60, 20), { width: 200, height: 50 }, VIEW, ["top", "bottom"], ROOM)!;
    expect([mid.side, mid.left, mid.top, mid.arrow]).toEqual(["top", 430, 242, 100]);
  });

  it("points at the part of a block its scrolling box shows", () => {
    const hours: Box = { left: 0, top: 200, right: 1200, bottom: 700 };
    const block = box(300, 100, 120, 300);
    const s = tipPlace(block, CARD, hours, BESIDE, ROOM)!;
    expect(s.side).toBe("right");
    expect(s.top + s.arrow).toBe(300);
    expect(inside(cardBox(s), hours)).toBe(true);
  });

  it("never covers the element it points at, wherever it is in the window", () => {
    for (let x = 0; x <= 1050; x += 75) {
      for (let y = 0; y <= 780; y += 60) {
        const chip = box(x, y, 150, 20);
        const s = tipPlace(chip, CARD, VIEW, BESIDE, ROOM);
        expect(s, `${x},${y}`).not.toBeNull();
        expect(overlap(cardBox(s!), chip), `${x},${y}`).toBeNull();
        expect(inside(cardBox(s!), VIEW, 0), `${x},${y}`).toBe(true);
        expect(s!.arrow).toBeGreaterThanOrEqual(12);
        // The arrow lands on the chip.
        const aim = s!.side === "left" || s!.side === "right" ? [s!.top + s!.arrow, chip.top, chip.bottom] : [s!.left + s!.arrow, chip.left, chip.right];
        expect(aim[0]! > aim[1]! && aim[0]! < aim[2]!, `${x},${y}`).toBe(true);
      }
    }
  });

  it("clear of a band, goes under it, and beside it when it must, its arrow still on the element", () => {
    const bar = box(100, 240, 160, 20);
    const lane: Box = { ...bar, top: 230, bottom: 300 };
    const CLEAR: TipSide[] = ["bottom", "top", "right", "left"];
    const under = tipPlace(lane, CARD, VIEW, CLEAR, ROOM, bar)!;
    expect([under.side, under.top, under.left + under.arrow]).toEqual(["bottom", 308, 180]);
    // No room under or over the band: beside it, the arrow on the bar's middle, not the band's.
    const tall: Box = { ...bar, top: 100, bottom: 760 };
    const beside = tipPlace(tall, CARD, VIEW, CLEAR, ROOM, bar)!;
    expect(beside.side).toBe("right");
    expect(beside.top + beside.arrow).toBe(250);
    const fallback = tipFallback({ ...tall, top: 0, bottom: 800, right: 1150 }, CARD, VIEW, CLEAR, ROOM, bar);
    expect(fallback.top + fallback.arrow).toBe(250);
  });

  it("is null when no side holds it, and the fallback takes the side with most room", () => {
    const tall = box(50, 20, 1100, 760);
    expect(tipPlace(tall, CARD, VIEW, BESIDE, ROOM)).toBeNull();
    expect(tipFallback(tall, CARD, VIEW, BESIDE, ROOM).side).toBe("right");
  });
});
