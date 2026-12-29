import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { Attachment } from "./attachments.js";
import type { SdkChatOptions, SdkChatResult } from "../chat/sdkchat.js";

/** The SDK played by the test: what each turn was sent, and what it did. */
const sdk = vi.hoisted(() => ({ turns: [] as SdkChatOptions[], play: undefined as ((o: SdkChatOptions) => Promise<void>) | undefined }));

vi.mock("../chat/sdkchat.js", async (actual) => ({
  ...(await actual<typeof import("../chat/sdkchat.js")>()),
  runSdkChat: async (o: SdkChatOptions): Promise<SdkChatResult> => {
    sdk.turns.push(o);
    const nth = sdk.turns.length;
    await sdk.play?.(o);
    return { text: `Answer ${nth}.`, calls: [], usage: { inputTokens: 0, outputTokens: 0 }, models: [], costUSD: 0, stopped: false };
  },
}));

const { Kernel } = await import("./kernel.js");
const { SecretsRegistry } = await import("../secrets/secrets.js");
const { BEHAVIOUR_KEY } = await import("./behaviour.js");

/** What the loop was last asked with. */
let asked = "";
/** What /compact asks, its summary, and the loop's model. */
const summarizer: Inference = {
  generate: async (_task, req) => { asked = JSON.stringify(req.messages); return { content: [{ type: "text", text: "They counted the jars." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" }; },
};
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("what a turn on the SDK engine sends", () => {
  let root: string;
  let kernel: InstanceType<typeof Kernel>;
  let chat: string;

  const boot = async (): Promise<void> => {
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry({}), inference: summarizer, chrome: { exists: () => false } });
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "sdk" });
  };
  const turn = (text: string, attachments?: Attachment[]) => kernel.handleChannelTurn({ text, userId: kernel.profile.ownerId, channel: "dashboard", conversationId: chat, ...(attachments ? { attachments } : {}) });
  const last = (): string => sdk.turns.at(-1)!.prompt;
  const times = (words: string, within = last()): number => within.split(words).length - 1;
  /** Each of these once, and in this order. */
  const once = (...words: string[]): void => {
    expect(words.map((w) => [w, times(w)])).toEqual(words.map((w) => [w, 1]));
    const at = words.map((w) => last().indexOf(w));
    expect(at).toEqual([...at].sort((a, b) => a - b));
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-once-"));
    sdk.turns = [];
    sdk.play = undefined;
    await boot();
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Pantry" }).id;
  });
  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("is the message once, on a new chat and each turn after, with what came before in order", async () => {
    await turn("Count the jars.");
    once("Count the jars.");
    expect(last()).not.toContain("<<<history");
    await turn("Now the lids.");
    once("Owner: Count the jars.", "You: Answer 1.", "history>>>", "Now the lids.");
    await turn("And the tins?");
    once("Count the jars.", "You: Answer 1.", "Owner: Now the lids.", "You: Answer 2.", "history>>>", "And the tins?");
  });

  it("is the same words twice when the owner said them twice", async () => {
    await turn("Count the jars.");
    await turn("Count the jars.");
    expect(times("Count the jars.")).toBe(2);
    once("Owner: Count the jars.", "You: Answer 1.", "The owner now says:");
  });

  it("is each message once on a chat picked up after a restart", async () => {
    await turn("Count the jars.");
    kernel.close();
    await boot();
    await turn("Now the lids.");
    once("Count the jars.", "You: Answer 1.", "Now the lids.");
  });

  it("is an attached file's text once, and a picture by its name once", async () => {
    await turn("What is on these?", [
      { name: "shelf.txt", mediaType: "text/plain", data: Buffer.from("lentils on two").toString("base64") },
      { name: "jar.png", mediaType: "image/png", data: PNG },
    ]);
    once("What is on these?", "[shelf.txt]\nlentils on two", "[a picture: jar.png]");
    expect(sdk.turns[0]!.attachments).toHaveLength(1);
    await turn("Thanks.");
    once("What is on these?", "lentils on two", "Thanks.");
    expect(sdk.turns[1]!.attachments).toEqual([]);
  });

  it("goes on through an approval without being sent again, and stands once in the next turn", async () => {
    sdk.play = async (o) => void (await o.tools.execute("files.rm", { path: "notes.md" }));
    expect((await turn("Tidy the notes.")).suspended).toBe(true);
    sdk.play = undefined;
    // Asked while the first still waits: each still once.
    await turn("Now the lids.");
    once("Owner: Tidy the notes.", "Now the lids.");
    const ask = kernel.approvals.pending().find((a) => a.conversationId === chat)!;
    await kernel.deny(ask.id, "owner", { surface: "dashboard" });
    await vi.waitFor(() => expect(JSON.stringify(kernel.sessions.get(chat))).toContain("Answer 1."));
    expect(sdk.turns).toHaveLength(2);
    await turn("And the tins?");
    expect([times("Tidy the notes."), times("Now the lids."), times("And the tins?")]).toEqual([1, 1, 1]);
  });

  it("holds words said while it worked once, with the step that heard them", async () => {
    let heard = "";
    let steer: Promise<unknown> | undefined;
    sdk.play = async (o) => {
      steer = turn("Skip the lids.");
      await vi.waitFor(() => expect(kernel.pending.forConversation(chat)).toHaveLength(1));
      const { heard: words } = await o.tools.execute("memory.tags", {});
      heard = JSON.stringify(words);
    };
    await turn("Count the jars.");
    await steer;
    expect(heard).toContain("Skip the lids.");
    expect(sdk.turns).toHaveLength(1);
    once("Count the jars.");
    sdk.play = undefined;
    await turn("And the tins?");
    once("Count the jars.", "Skip the lids.", "And the tins?");
  });

  it("is the summary once after a compaction, then the message", async () => {
    for (const n of [1, 2, 3, 4, 5, 6]) await turn(`Shelf ${n}, please.`);
    await turn("/compact");
    await turn("And the tins?");
    once("They counted the jars.", "And the tins?");
    // Folded away, its words may be recalled: once, as any others from before.
    expect(times("Shelf 1, please.")).toBeLessThanOrEqual(1);
  });

  it.each(["sdk", "api"])("recalls what this turn's own trim lets go, so it is in front of the model once (%s)", async (engine) => {
    await turn("The violet jar holds saffron.");
    await turn(`Lids. ${"tin ".repeat(400)}`);
    kernel.sessions.configure({ maxChars: 1_900 });
    kernel.settings.set(BEHAVIOUR_KEY, { engine });
    asked = "";
    await turn(`Which violet jar holds saffron? ${"cup ".repeat(60)}`);
    // The loop is sent the chat as it was before the trim, so there it is still in the history.
    expect(times("The violet jar holds saffron.", engine === "sdk" ? last() : asked)).toBe(1);
  });

  it.each(["sdk", "api"])("recalls nothing its words take the place of, and what came before once (%s)", async (engine) => {
    kernel.settings.set(BEHAVIOUR_KEY, { engine });
    const sent = (): string => (engine === "sdk" ? last() : asked);
    await turn("The violet shelf holds cumin.");
    await turn("The violet jar holds saffron.");
    await turn("The violet tin holds sumac.");
    await kernel.rewind(chat, 1, { owner: true, text: "The violet jar holds paprika." });
    expect(["cumin", "paprika", "saffron", "sumac"].map((w) => times(w, sent()))).toEqual([1, 1, 0, 0]);
    await kernel.rewind(chat, 1, { owner: true, retry: true });
    expect(["cumin", "paprika"].map((w) => times(w, sent()))).toEqual([1, 1]);
  });

  it("recalls an exchange that is gone though its words are in a later answer", async () => {
    await turn("Violet.");
    kernel.sessions.set(chat, [{ role: "user", content: [{ type: "text", text: "And now?" }] }, { role: "assistant", content: [{ type: "text", text: "Still Violet." }] }]);
    await turn("Is violet right?");
    const recalled = last().split("history>>>")[1]!;
    expect(times("Violet.", recalled)).toBe(1);
    await turn("Is violet right, then?");
    expect(times("Is violet right?")).toBe(1);
  });

  it("sends a memory job on a blob its brief alone, whatever the blob's chat holds", async () => {
    kernel.roles.write({ name: "noter", description: "Notes", brief: "Work.", memory: "own" });
    const made = kernel.crons.list().find((j) => j.name === "kos.observe")!;
    const job = kernel.crons.create({ name: "kos.observe", schedule: "15 * * * *", type: "self_prompt", prompt: made.prompt!, task: "cheap", enabled: false, agent: "noter" });
    await kernel.fireCron(job.id);
    await kernel.fireCron(job.id);
    expect(sdk.turns).toHaveLength(2);
    expect(last()).not.toContain("<<<history");
    expect(times("keeping long conversations readable")).toBe(1);
  });

  it("opens every turn with the same system prompt and the same tools", async () => {
    for (const words of ["Count the jars.", "Now the lids.", "And the tins?"]) await turn(words);
    const front = sdk.turns.map((t) => JSON.stringify([t.system, t.tools.defs()]));
    expect(new Set(front).size).toBe(1);
  });
});
