import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import type { ModelResponse } from "../models/types.js";
import { PAGE_UNCHECKED } from "../risk/beyondauto.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { BEHAVIOUR_KEY } from "./behaviour.js";
import { onStepGate } from "./caller.js";
import { Kernel } from "./kernel.js";

/**
 * The kernel's own wiring of the step gate: a run of browser steps Auto let
 * through is handed a gate that reads the chat's tab as the call's own
 * reading did, at each step, and that a failed reading never passes.
 */

const usage = { inputTokens: 0, outputTokens: 0 };

describe("a run of browser steps, as the kernel gates it", () => {
  let root: string;
  let kernel: Kernel;
  let chat: string;
  /** Where the stand-in tab is when it is asked. */
  let url: string;
  /** What the gate said of each step the stand-in run asked it about. */
  let said: (string | undefined)[];

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-stepgate-"));
    url = "https://shop.example/cart";
    said = [];
    let asked = false;
    const model: Inference = {
      async generate() {
        if (asked) return { content: [{ type: "text", text: "Done." }], stopReason: "end_turn", usage, model: "scripted" } satisfies ModelResponse;
        asked = true;
        return { content: [{ type: "tool_use", id: "t1", name: "browser.act", input: { actions: ["click @e1", "click @e2"] } }], stopReason: "tool_use", usage, model: "scripted" } satisfies ModelResponse;
      },
    };
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry({}), inference: model, chrome: { port: 1, exists: () => false } });
    kernel.settings.set(BEHAVIOUR_KEY, { engine: "api" });
    kernel.registry.unregister("browser.act");
    // The run as the hands make it: the gate asked before each step, and the first step sends the tab on.
    kernel.registry.register(
      { name: "browser.act", description: "act", inputSchema: { type: "object" } },
      async (input) => {
        const gate = onStepGate.getStore();
        for (const step of input["actions"] as Record<string, unknown>[]) {
          said.push(gate ? await gate(step) : "no gate");
          url = "https://shop.example/checkout";
        }
        return "ran";
      },
      { floor: "safe", escalate: () => "clicks on the page" },
    );
    chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Cart" }).id;
    kernel.modes.set(chat, { mode: "auto" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const turn = async (): Promise<void> => {
    const r = await kernel.handleMessage("empty the cart", { sessionId: chat, userId: kernel.profile.ownerId, owner: true });
    if (r.ended) await r.ended;
  };

  it("reads the chat's tab at each step, and names the checkout a step opened", async () => {
    vi.spyOn(kernel.browser, "spot").mockImplementation(() => ({ tab: "t1", url, moved: 0 }));
    await turn();
    expect(said).toEqual([undefined, "acts on a checkout or payment page"]);
  });

  it("never passes a step whose page could not be read", async () => {
    let reads = 0;
    vi.spyOn(kernel.browser, "spot").mockImplementation(() => {
      // The call's own reading is made; after it the tab cannot be asked.
      if (++reads > 1) throw new Error("the tab is gone");
      return { tab: "t1", url, moved: 0 };
    });
    await turn();
    expect(said).toEqual([PAGE_UNCHECKED, PAGE_UNCHECKED]);
  });
});
