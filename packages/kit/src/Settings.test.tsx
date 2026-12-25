// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { domMax, LazyMotion } from "motion/react";
import { afterEach, describe, expect, it } from "vitest";

import { DangerZone, Explain, ScopePill, SettingRow, SettingsCard, SettingsLoading, StatusStrip } from "./Settings.js";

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

  it("keeps a long hint behind More", () => {
    render(<SettingRow label="Catch up" description="Runs a missed schedule late." more="Weekly ones always run when KOS is back." />);
    expect(screen.queryByText(/Weekly ones/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByText(/Weekly ones/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Less" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("marks what only explains, and keeps More outside the mark so a phone still reaches it", () => {
    const { container } = render(
      <>
        <SettingRow label="Name" description={<Explain>What KOS calls you.</Explain>} />
        <SettingRow label="Catch up" description={<Explain>Runs a missed schedule late.</Explain>} more="0 never runs a missed one." />
        <SettingRow label="Check in" description="0 is off." />
        <SettingsCard title="Sites" sub="Sending anything to a site always asks." />
      </>,
    );
    const descs = [...container.querySelectorAll(".setting-desc")];
    // The phone's rule (kit.css) hides a line whose only child is the mark: the first is one, the second also holds More.
    expect(descs[0]!.children).toHaveLength(1);
    expect(descs[0]!.firstElementChild!.className).toBe("kos-explain");
    expect(descs[1]!.querySelector(".kos-explain")!.textContent).toBe("Runs a missed schedule late.");
    expect(descs[1]!.querySelector(".kos-explain .setting-more")).toBeNull();
    expect(descs[1]!.querySelector(".setting-more")).not.toBeNull();
    expect(descs[2]!.querySelector(".kos-explain")).toBeNull();
    expect(container.querySelector(".settings-card-sub .kos-explain")).toBeNull();
  });

  it("on a phone, moves More up beside the name when the line it hung from only explains", () => {
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /max-width: 640px/.test(q), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    try {
      const { container } = render(
        <>
          <SettingRow label="Catch up" description={<Explain>Runs a missed schedule late.</Explain>} more="Usually 12." />
          <SettingRow label="Check in" description="0 is off." more="Usually 30." />
          <SettingRow label="Name" description={<Explain>What KOS calls you.</Explain>} />
          <SettingRow label="Owner id" description={<Explain door>Set at first run.</Explain>} />
        </>,
      );
      // A line marked as a door has one with no More behind it, and opens to its own words.
      fireEvent.click(screen.getByRole("button", { name: "About Owner id" }));
      expect(container.querySelector('[data-field="Owner id"] .setting-desc')!.textContent).toBe("Set at first run.");
      // No line is left holding a lone More; the one whose line says a thing keeps it there.
      expect(screen.getAllByRole("button", { name: "More" })).toHaveLength(1);
      expect(container.querySelector('[data-field="Catch up"] .setting-desc')).toBeNull();
      expect(container.querySelector('[data-field="Name"] .setting-about')).toBeNull();
      const about = screen.getByRole("button", { name: "About Catch up" });
      expect(about.previousElementSibling?.className).toBe("setting-name");
      expect(about.getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(about);
      // Opened, it says both, and the explanation is not hidden by its mark.
      const told = container.querySelector('[data-field="Catch up"] .setting-desc')!;
      expect(told.textContent).toBe("Runs a missed schedule late. Usually 12.");
      expect(told.querySelector(".kos-explain")).toBeNull();
      expect(about.getAttribute("aria-controls")).toBe(told.id);
      fireEvent.click(about);
      expect(container.querySelector('[data-field="Catch up"] .setting-desc')).toBeNull();
    } finally {
      window.matchMedia = was;
    }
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
