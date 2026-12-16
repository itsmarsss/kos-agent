// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type ReviewItem } from "./api.js";
import { MemoryDecision } from "./memorydecide.js";

/**
 * A decision shows what each claim says, not only what it is called, and
 * Keep sits on the row it keeps.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function item(over: Partial<ReviewItem> = {}): ReviewItem {
  return {
    id: 7,
    kind: "contradiction",
    keys: ["global/city", "project:trip/city"],
    note: "Two cities.",
    createdAt: 1,
    resolvedAt: null,
    resolution: null,
    claims: [
      { qualified: "global/city", scope: "global", key: "city", value: "Montreal", kind: "fact", trust: "owner", useCount: 4, lastUsedAt: Date.now() - 60_000, createdAt: Date.now() - 86_400_000 },
      { qualified: "project:trip/city", scope: "project:trip", key: "city", value: "Lisbon", kind: "fact", trust: "agent", useCount: 0, lastUsedAt: null, createdAt: Date.now() - 3_600_000 },
    ],
    ...over,
  };
}

describe("a memory decision", () => {
  it("shows a long claim short, with the rest a press away", () => {
    const long = "This claim was written as a report. ".repeat(12).trim();
    render(<MemoryDecision item={item({ claims: [{ qualified: "global/city", scope: "global", key: "city", value: long }, { qualified: "project:trip/city", scope: "project:trip", key: "city", value: "Lisbon" }] })} onResolved={() => {}} />);
    expect(screen.queryByText(long)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "more" }));
    expect(screen.getByText(long)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "less" }));
    expect(screen.queryByText(long)).toBeNull();
  });

  it("shows each claim's value and use, and keeps the one whose button is pressed", async () => {
    const resolve = vi.spyOn(api, "resolveMemoryReview").mockResolvedValue({ item: item(), archived: [], promoted: [] });
    const onResolved = vi.fn();
    render(<MemoryDecision item={item()} onResolved={onResolved} />);
    expect(screen.getByText("These claims disagree")).toBeTruthy();
    expect(screen.getByText("Montreal")).toBeTruthy();
    expect(screen.getByText("Lisbon")).toBeTruthy();
    // How a claim is leaned on is a hover now, not a line to read.
    expect(screen.getByTitle(/used 4×, last 1m ago/)).toBeTruthy();
    expect(screen.getByTitle(/from KOS · never used/)).toBeTruthy();
    // No lean on an older item: the note stands alone.
    expect(screen.getByText("Two cities.")).toBeTruthy();
    expect(screen.queryByTitle("What KOS leans to")).toBeNull();

    const keeps = screen.getAllByText("Keep this");
    expect(keeps).toHaveLength(2);
    fireEvent.click(keeps[1]!);
    await waitFor(() => expect(onResolved).toHaveBeenCalled());
    expect(resolve).toHaveBeenCalledWith(7, "keep", "project:trip/city");
  });

  it("offers to leave every claim, and says when one is already gone", () => {
    render(
      <MemoryDecision
        item={item({ keys: ["global/a", "global/b", "global/c"], claims: [{ qualified: "global/a", scope: "global", key: "a", value: "x" }, { qualified: "global/b", scope: "global", key: "b" }, { qualified: "global/c", scope: "global", key: "c", value: "z" }] })}
        onResolved={() => {}}
      />,
    );
    expect(screen.getByText("No longer in memory.")).toBeTruthy();
    expect(screen.getAllByText("Keep this")).toHaveLength(2);
    expect(screen.getByText("All are right, leave them")).toBeTruthy();
  });

  it("names a leaned promotion by what it does, and offers the other answer beside it", () => {
    render(<MemoryDecision item={item({ kind: "promotion", lean: "promote", sure: 0.7, keys: ["project:site/editor"], claims: [{ qualified: "project:site/editor", scope: "project:site", key: "editor", value: "neovim" }] })} onResolved={() => {}} />);
    const row = document.querySelector(".mem-decision-acts")!;
    expect([...row.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Make it true everywhere", "No, keep it to the project"]);
  });

  it("asks the promotion question with yes and no", () => {
    const resolve = vi.spyOn(api, "resolveMemoryReview").mockResolvedValue({ item: item(), archived: [], promoted: [] });
    render(<MemoryDecision item={item({ kind: "promotion", keys: ["project:site/editor"], claims: [{ qualified: "project:site/editor", scope: "project:site", key: "editor", value: "neovim" }] })} onResolved={() => {}} />);
    expect(screen.queryByText("Keep this")).toBeNull();
    fireEvent.click(screen.getByText("Yes, make it true everywhere"));
    expect(resolve).toHaveBeenCalledWith(7, "promote", undefined);
  });

  it("leads with what KOS leans to, and a press that does it", async () => {
    const resolve = vi.spyOn(api, "resolveMemoryReview").mockResolvedValue({ item: item(), archived: [], promoted: [] });
    const onResolved = vi.fn();
    render(<MemoryDecision item={item({ lean: "keep project:trip/city", sure: 0.6 })} onResolved={onResolved} />);
    expect(screen.getByText(/KOS leans/).textContent).toBe("KOS leans keep the trip one, 60% sure: Two cities.");
    // The press says what it does, not "Do that".
    fireEvent.click(screen.getByRole("button", { name: "Keep the trip one" }));
    await waitFor(() => expect(onResolved).toHaveBeenCalled());
    expect(resolve).toHaveBeenCalledWith(7, "keep", "project:trip/city");
    cleanup();
    // A lean the buttons could not give is not offered as one.
    render(<MemoryDecision item={item({ lean: "merge them", sure: 0.9 })} onResolved={() => {}} />);
    expect(screen.queryByTitle("What KOS leans to")).toBeNull();
    expect(screen.getByText("Two cities.")).toBeTruthy();
  });

  it("still shows the keys when the claims were not looked up", () => {
    render(<MemoryDecision item={item({ claims: undefined })} onResolved={() => {}} />);
    expect(screen.getAllByText("city")).toHaveLength(2);
    expect(screen.getAllByText("No longer in memory.")).toHaveLength(2);
  });
});
