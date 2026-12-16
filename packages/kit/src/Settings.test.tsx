// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { DangerZone, ScopePill, SettingRow, SettingsCard, StatusStrip } from "./Settings.js";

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
});
