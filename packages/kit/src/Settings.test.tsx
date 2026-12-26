// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { domMax, LazyMotion } from "motion/react";
import { afterEach, describe, expect, it } from "vitest";

import { DangerZone, HowTo, ScopePill, SettingRow, SettingsCard, SettingsLoading, StatusStrip } from "./Settings.js";

afterEach(cleanup);

describe("the settings pieces", () => {
  it("draws a row's words, pills and control, findable by its label", () => {
    render(
      <SettingsCard title="Appearance" sub="How KOS looks">
        <SettingRow label="Density" pills={<ScopePill kind="this-browser" />} description="Larger type for a phone." wide>
          <button type="button">Standard</button>
        </SettingRow>
      </SettingsCard>,
    );
    expect(screen.getByRole("heading", { name: "Appearance" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Appearance" })).toBeTruthy();
    const row = document.querySelector('[data-field="Density"]')!;
    expect(row.className).toContain("setting-row--wide");
    expect(row.textContent).toContain("This browser");
    expect(row.querySelector(".setting-ctl button")?.textContent).toBe("Standard");
  });

  it("draws explanation nowhere until its info mark is pressed, at any width", () => {
    const { container } = render(<SettingRow label="Catch up" description="0 never runs a missed one." about="Weekly ones always run when KOS is back." />);
    // The fact to act by shows; how it works does not.
    expect(screen.getByText("0 never runs a missed one.")).toBeTruthy();
    expect(screen.queryByText(/Weekly ones/)).toBeNull();
    const about = screen.getByRole("button", { name: "About Catch up" });
    expect(about.previousElementSibling?.className).toBe("setting-name");
    expect(about.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(about);
    const told = container.querySelector(".setting-desc--about")!;
    expect(told.textContent).toBe("Weekly ones always run when KOS is back.");
    expect(about.getAttribute("aria-expanded")).toBe("true");
    expect(about.getAttribute("aria-controls")).toBe(told.id);
    fireEvent.click(about);
    expect(container.querySelector(".setting-desc--about")).toBeNull();
    expect(screen.getByText("0 never runs a missed one.")).toBeTruthy();
  });

  it("opens a How to from its button and shuts it again, its steps drawn only while it is open", () => {
    render(<HowTo label="How to pair"><p>Open KOS for Mac.</p></HowTo>);
    const head = screen.getByRole("button", { name: "How to pair" });
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Open KOS for Mac.")).toBeNull();
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(head.getAttribute("aria-controls")!)!.textContent).toBe("Open KOS for Mac.");
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Open KOS for Mac.")).toBeNull();
  });

  it("draws no info mark and no line for a row that has neither", () => {
    const { container } = render(<SettingRow label="Name" />);
    expect(container.querySelector(".setting-about")).toBeNull();
    expect(container.querySelector(".setting-desc")).toBeNull();
  });

  it("keeps a card's fact under its title and its explanation behind the mark beside it", () => {
    const { container } = render(<SettingsCard title="Sites" sub="Sending anything to a site always asks." about="Always on a site's ask adds it here." />);
    expect([...container.querySelectorAll(".settings-card-sub")].map((p) => p.textContent)).toEqual(["Sending anything to a site always asks."]);
    const about = screen.getByRole("button", { name: "About Sites" });
    // The mark sits beside the heading, not in it: the card is still named "Sites".
    expect(screen.getByRole("region", { name: "Sites" })).toBeTruthy();
    fireEvent.click(about);
    expect(document.getElementById(about.getAttribute("aria-controls")!)!.textContent).toBe("Always on a site's ask adds it here.");
    expect(container.querySelectorAll(".settings-card-sub")).toHaveLength(2);
  });

  it("marks the facts that wait on the owner, which a phone keeps, but not one a card under it lists", () => {
    const { container } = render(
      <StatusStrip
        facts={[
          { label: "Token", value: "Not set", detail: "Anyone on this computer can open KOS", tone: "warn" },
          { label: "Vault", value: "Open", tone: "ok" },
          { label: "Browsers", value: "None remembered" },
          { label: "Needs you", value: "1 thing", tone: "warn", listed: true },
          { label: "Disk", value: "Full", tone: "danger" },
        ]}
      />,
    );
    expect([...container.querySelectorAll(".status-tile--waits")].map((t) => t.querySelector("dt")!.textContent)).toEqual(["Token", "Disk"]);
  });

  it("on a phone, draws what waits at once with the page, and opens it from nothing when it takes a skeleton's place or a later read brings it", () => {
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /max-width: 640px/.test(q), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    const waits = [{ label: "Token", value: "Not set", detail: "Anyone on this computer can open KOS", tone: "warn" as const }];
    const fine = [{ label: "Token", value: "Set", tone: "ok" as const }];
    const kept = (): HTMLElement | null => document.querySelector(".status-kept");
    try {
      // With the page (what it kept of its last read): there, whole, in the first frame.
      const first = render(<LazyMotion features={domMax}><StatusStrip facts={waits} /></LazyMotion>);
      expect(kept()).not.toBeNull();
      expect(kept()!.style.height).not.toBe("0px");
      expect(kept()!.textContent).toContain("Anyone on this computer can open KOS");
      first.unmount();
      // Nothing waits: no strip at all, and none of its room.
      const none = render(<LazyMotion features={domMax}><StatusStrip facts={fine} /></LazyMotion>);
      expect(kept()).toBeNull();
      // A later read brings one: it starts at no height, and travels.
      none.rerender(<LazyMotion features={domMax}><StatusStrip facts={waits} /></LazyMotion>);
      expect(kept()!.style.height).toBe("0px");
      expect(kept()!.style.overflow).toBe("hidden");
      none.unmount();
      // In a skeleton's place: the same, since the cards under the skeleton have somewhere to move from.
      const read = render(<LazyMotion features={domMax}><SettingsLoading strip={3} cards={[2]} /></LazyMotion>);
      read.rerender(<LazyMotion features={domMax}><StatusStrip facts={waits} /></LazyMotion>);
      expect(kept()!.style.height).toBe("0px");
    } finally {
      window.matchMedia = was;
    }
  });

  it("greys a row KOS cannot act on here and leads an item with its mark", () => {
    render(
      <>
        <SettingRow label="iMessage" off pills={<ScopePill kind="mac-host" />} />
        <SettingRow label="Personal" mark="G" />
      </>,
    );
    expect(document.querySelector('[data-field="iMessage"]')!.className).toContain("setting-row--off");
    expect(screen.getByText("Mac host only")).toBeTruthy();
    expect(document.querySelector('[data-field="Personal"]')!.className).toContain("setting-row--item");
  });

  it("says a tab's facts as a list, and marks the danger zone", () => {
    render(
      <>
        <StatusStrip facts={[{ label: "Vault", value: "Locked", detail: "3 secrets wait", tone: "warn" }]} />
        <DangerZone>
          <SettingRow label="Halt KOS" />
        </DangerZone>
      </>,
    );
    expect(screen.getByText("Locked").tagName).toBe("DD");
    expect(document.querySelector(".status-tile-dot--warn")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Danger zone" }).closest(".settings-card--danger")).toBeTruthy();
  });

  it("holds a tab's place while it is read: the strip's tiles and each card's frame, its rows a row each, said once", () => {
    const { container } = render(<SettingsLoading strip={3} cards={[4, 2]} />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status", { name: "Loading" }).className).toBe("status-strip");
    expect(container.querySelectorAll(".status-strip > .status-tile")).toHaveLength(3);
    const cards = [...container.querySelectorAll(".settings-card")];
    expect(cards.map((c) => c.querySelectorAll(".setting-row").length)).toEqual([4, 2]);
    expect(cards.every((c) => c.querySelector(".settings-card-head") && c.getAttribute("aria-hidden") === "true")).toBe(true);
  });

  it("with no strip (a part of a tab, under the tab's own) says it is loading on its first card", () => {
    const { container } = render(<SettingsLoading strip={0} cards={[1]} />);
    expect(container.querySelector(".status-strip")).toBeNull();
    expect(screen.getByRole("status", { name: "Loading" }).className).toBe("settings-card");
    // No empty heading is left in the tree for a reader to land on.
    expect(screen.queryAllByRole("heading")).toHaveLength(0);
  });
});
