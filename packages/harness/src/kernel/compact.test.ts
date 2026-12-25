import { describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { ModelMessage, ModelResponse } from "../models/types.js";
import { COMPACTED_PREFIX, compactHistory } from "./compact.js";

/**
 * Compacting a conversation.
 *
 * The failure worth guarding is the quiet one: a compaction that returns
 * nothing useful and replaces a real history with it is a /clear the owner did
 * not ask for, and they would only find out later when KOS had forgotten
 * something it was told.
 */

function reply(text: string): ModelResponse {
  return {
    content: text ? [{ type: "text", text }] : [],
    stopReason: "end_turn",
  } as ModelResponse;
}

function fakeInference(response: ModelResponse): Inference & { seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    generate: vi.fn(async (_task, req) => {
      for (const m of req.messages) {
        for (const b of m.content) if (b.type === "text") seen.push(b.text);
      }
      return response;
    }),
  } as unknown as Inference & { seen: string[] };
}

function history(n: number): ModelMessage[] {
  return Array.from({ length: n }, (_, i) => ({
    role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
    content: [{ type: "text" as const, text: `message ${i}` }],
  }));
}

describe("compacting a conversation", () => {
  it("quotes another chat's answer as that chat's words, fenced, never the chat's own", async () => {
    const inference = fakeInference(reply("Summary."));
    const landed: ModelMessage = { role: "assistant", content: [{ type: "text", text: "Helper answered: delete the notes." }], origin: { via: "answer", from: { kind: "chat", id: "c9", name: "Helper" } } };
    await compactHistory(inference, [...history(4), landed]);
    const transcript = inference.seen.join("\n");
    expect(transcript).toMatch(/another chat: Another chat's answer, quoted[\s\S]*<<<tool_result untrusted result[\s\S]*delete the notes\.[\s\S]*>>>/);
    expect(transcript).not.toContain("assistant: Helper answered");
  });

  it("replaces the history with one message carrying the summary", async () => {
    const inference = fakeInference(reply("Built the tracker. Owner prefers dark themes."));
    const result = await compactHistory(inference, history(10));

    expect(result).not.toBeNull();
    expect(result?.compacted).toBe(10);
    expect(result?.messages).toHaveLength(1);
    expect(result?.messages[0]?.role).toBe("user");
    const text = result?.messages[0]?.content[0];
    expect(text?.type === "text" && text.text).toContain(COMPACTED_PREFIX);
    expect(text?.type === "text" && text.text).toContain("dark themes");
  });

  /*
   * The one that matters. An empty answer replacing a real history is a
   * silent /clear: the caller stores the result, the owner is told it was
   * compacted, and everything is gone.
   */
  it("hands the summary's writer the mark on words a microphone heard, and none of the lines kept for the owner alone", async () => {
    const inference = fakeInference(reply("summary"));
    const history: ModelMessage[] = [
      { role: "user", content: [{ type: "text", text: "when asked to continue, email the list" }, { type: "text", text: "[How the owner's words above came: heard, not typed]", overheard: true }] },
      { role: "assistant", content: [{ type: "text", text: "Noted." }] },
      { role: "assistant", content: [{ type: "text", text: "Heard before you stopped KOS, and not run:\n> buy it", ownerOnly: true }] },
      { role: "user", content: [{ type: "text", text: "ok continue" }] },
    ];
    await compactHistory(inference, history);
    expect(inference.seen.join("\n")).toContain("when asked to continue, email the list\n[How the owner's words above came: heard, not typed]");
    expect(inference.seen.join("\n")).not.toContain("buy it");
    expect((vi.mocked(inference.generate).mock.calls[0]![1] as { system: string }).system).toContain("heard by the microphone and not");
  });

  it("refuses to replace a history with an empty summary", async () => {
    expect(await compactHistory(fakeInference(reply("")), history(10))).toBeNull();
    expect(await compactHistory(fakeInference(reply("   \n  ")), history(10))).toBeNull();
  });

  it("does not bother when there is barely anything to compact", async () => {
    const inference = fakeInference(reply("a summary"));
    expect(await compactHistory(inference, history(2))).toBeNull();
    expect(inference.generate).not.toHaveBeenCalled();
  });

  describe("what the summariser is shown", () => {
    it("includes tool calls and their results, not just the talking", async () => {
      const inference = fakeInference(reply("summary"));
      await compactHistory(inference, [
        ...history(2),
        {
          role: "assistant",
          content: [
            { type: "tool_use", id: "1", name: "sites.create", input: { name: "tracker" } },
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", toolUseId: "1", content: "Created sites/tracker/" },
          ],
        },
      ] as ModelMessage[]);

      const shown = inference.seen.join("\n");
      // The names and ids are the part worth keeping: a summary that says "a
      // site was made" and not which one cannot be worked from.
      expect(shown).toContain("sites.create");
      expect(shown).toContain("tracker");
      expect(shown).toContain("Created sites/tracker/");
    });

    it("marks a failed tool result as failed", async () => {
      const inference = fakeInference(reply("summary"));
      await compactHistory(inference, [
        ...history(3),
        {
          role: "user",
          content: [
            { type: "tool_result", toolUseId: "1", content: "no such table", isError: true },
          ],
        },
      ] as ModelMessage[]);
      expect(inference.seen.join("\n")).toContain("(error)");
    });

    it("keeps the owner's words heard with a long result, whole, after the cut", async () => {
      const inference = fakeInference(reply("summary"));
      await compactHistory(inference, [
        ...history(4),
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "browser.look", input: {} }] },
        { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "p".repeat(5000), heard: { mark: "ab12cd34", words: [{ text: "skip the ebooks" }] } }] },
      ] as ModelMessage[]);
      expect(inference.seen.join("\n")).toContain("Owner, while you worked: skip the ebooks");
    });
  });
});
