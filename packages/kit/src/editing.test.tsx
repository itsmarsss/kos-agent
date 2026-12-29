// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useEditing, type Editing } from "./editing.js";
import { EMPTY_DRAFT, useHeardBox, type HeardBox } from "./heardbox.js";

function boxOf(): { box: () => HeardBox; edit: () => Editing<string> } {
  const { result } = renderHook(() => {
    const box = useHeardBox("a");
    return { box, edit: useEditing<string>(box) };
  });
  return { box: () => result.current.box, edit: () => result.current.edit };
}

describe("a message edited in the box", () => {
  it("keeps the draft, mark and all, and gives it back", () => {
    const { box, edit } = boxOf();
    const mark = { duringSession: true, at: [5] };
    act(() => box().put({ ...EMPTY_DRAFT, text: "milk", mark }));
    act(() => edit().start("a", "m1", { ...EMPTY_DRAFT, text: "Plan" }));
    expect([box().draft.text, box().draft.mark, edit().now?.of]).toEqual(["Plan", undefined, "m1"]);
    act(() => box().setText("Plan it"));
    let was: ReturnType<Editing<string>["stop"]>;
    act(() => void (was = edit().stop()));
    expect([was!.of, was!.draft.text]).toEqual(["m1", "Plan it"]);
    expect([box().draft.text, box().draft.mark]).toEqual(["milk", mark]);
    expect(edit().now).toBeUndefined();
  });

  it("takes what comes back meanwhile under it, never into it", () => {
    const { box, edit } = boxOf();
    act(() => edit().start("a", "m1", { ...EMPTY_DRAFT, text: "Plan" }));
    act(() => edit().under.put({ ...EMPTY_DRAFT, text: "given back" }, "a"));
    expect([box().draft.text, edit().under.draft.text]).toEqual(["Plan", "given back"]);
    act(() => void edit().stop());
    expect(box().draft.text).toBe("given back");
  });

  it("refused, is an edit again, but not over a box touched since, nor with nothing in it", () => {
    const { box, edit } = boxOf();
    const send = (words: string): NonNullable<ReturnType<Editing<string>["stop"]>> => {
      let was: ReturnType<Editing<string>["stop"]>;
      act(() => edit().start("a", "m1", { ...EMPTY_DRAFT, text: words }));
      act(() => void (was = edit().stop()));
      return was!;
    };
    const again = (was: Parameters<Editing<string>["again"]>[1]): boolean => {
      let is = false;
      act(() => void (is = edit().again("a", was)));
      return is;
    };
    const was = send("Plan it");
    expect([again(was), box().draft.text, edit().now?.of]).toEqual([true, "Plan it", "m1"]);
    act(() => void edit().stop());
    act(() => box().setText("milk"));
    expect([again(was), box().draft.text]).toEqual([false, "milk"]);
    act(() => box().setText(""));
    expect([again(send(" ")), edit().now]).toEqual([false, undefined]);
  });
});
