// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { domMax, LazyMotion } from "motion/react";
import { useState, type ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { QuickCreate, type QuickDraft } from "./QuickCreate.js";

afterEach(cleanup);

const DRAFT: QuickDraft = { times: { allDay: false, startDay: "2026-01-05", startMin: 540, endDay: "2026-01-05", endMin: 600 }, at: { left: 10, top: 10, right: 90, bottom: 50 } };

function Page({ onSave, onMore }: { onSave: () => void; onMore: () => void }): ReactElement {
  const [draft, setDraft] = useState<QuickDraft | null>(DRAFT);
  return (
    <LazyMotion features={domMax}>
      <QuickCreate draft={draft} zone="UTC" busy={false} error={null} onSave={onSave} onMore={onMore} onCancel={() => setDraft(null)} />
    </LazyMotion>
  );
}

it("saves nothing once Escape has dropped it, though its field is still drawn", () => {
  const save = vi.fn();
  const more = vi.fn();
  render(<Page onSave={save} onMore={more} />);
  const title = screen.getByLabelText("Title");
  fireEvent.change(title, { target: { value: "Dentist" } });
  fireEvent.keyDown(title, { key: "Escape" });
  expect(title.isConnected).toBe(true);
  fireEvent.keyDown(title, { key: "Enter" });
  fireEvent.click(screen.getByText("Save"));
  fireEvent.click(screen.getByText("More options"));
  expect(save).not.toHaveBeenCalled();
  expect(more).not.toHaveBeenCalled();
});
