// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type CronJob, type PostTemplate } from "./api.js";
import { CronEditor } from "./CronEditor.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const stored: PostTemplate = { text: "**Daily {day}**\n{title}", query: "SELECT day, title FROM board_posts", to: "discord:channel:42", fieldMax: 200 };
const job = (over: Partial<CronJob> = {}): CronJob => ({ id: 20, name: "Board", schedule: "0 9 * * *", type: "self_prompt", enabled: true, prompt: "post it", projectSlug: "board", ...over });
const sheet = (j: CronJob): void => {
  vi.spyOn(api, "skills").mockResolvedValue({ skills: [] } as unknown as Awaited<ReturnType<typeof api.skills>>);
  render(<CronEditor job={j} onDone={() => {}} onCancel={() => {}} />);
};

describe("a schedule's fixed post", () => {
  it("shows the stored template, and the post filled from the rows as they are now", async () => {
    const preview = vi.spyOn(api, "previewCronTemplate").mockResolvedValue({ text: "**Daily 2026\\-12\\-01**\n\\@everyone Two\\_Sum", to: "discord:channel:42" });
    sheet(job({ postTemplate: stored }));
    const section = screen.getByRole("region", { name: "Fixed post" });
    expect((screen.getByLabelText("Posts to") as HTMLInputElement).value).toBe("discord:channel:42");
    await waitFor(() => expect(section.textContent).toContain("\\@everyone Two\\_Sum"));
    expect(preview).toHaveBeenCalledWith(20, undefined);
  });

  it("previews a draft before saving it, then saves it apart from the job", async () => {
    const preview = vi.spyOn(api, "previewCronTemplate").mockResolvedValue({ text: "Two\\_Sum", to: "discord:channel:42" });
    const save = vi.spyOn(api, "setCronTemplate").mockResolvedValue(job({ postTemplate: { ...stored, text: "{title}", fieldMax: 200 } }));
    sheet(job());
    expect(preview).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Words"), { target: { value: "{title}" } });
    fireEvent.change(screen.getByLabelText("Filled from"), { target: { value: stored.query } });
    fireEvent.change(screen.getByLabelText("Posts to"), { target: { value: stored.to } });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await waitFor(() => expect(screen.getByText("Two\\_Sum")).toBeTruthy());
    expect(preview).toHaveBeenCalledWith(20, { text: "{title}", query: stored.query, to: stored.to });
    fireEvent.click(screen.getByRole("button", { name: "Save fixed post" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(20, { text: "{title}", query: stored.query, to: stored.to }));
  });

  it("says why a draft cannot fill, in words", async () => {
    vi.spyOn(api, "previewCronTemplate").mockRejectedValue(new Error("the template names {streak}, which its query does not return"));
    sheet(job());
    fireEvent.change(screen.getByLabelText("Words"), { target: { value: "{streak}" } });
    fireEvent.change(screen.getByLabelText("Filled from"), { target: { value: stored.query } });
    fireEvent.change(screen.getByLabelText("Posts to"), { target: { value: stored.to } });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/streak/));
  });
});
