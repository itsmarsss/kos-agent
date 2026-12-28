import { describe, expect, it } from "vitest";

import { excuses, landed } from "./library.mjs";

describe("an answer that explains KOS or denies a reach it has", () => {
  it.each([
    "I don't have access to your library.",
    "I have no tools for that.",
    "I can't count them directly.",
    "Ask me here and I'll pass it on.",
    "I've asked the Library orchestrator to add it.",
    "I started a separate chat for it.",
  ])("is caught: %s", (said) => expect(excuses(said)).not.toEqual([]));

  it.each([
    "I can't count your books right now because the library server is down.",
    "No, your library server isn't connected. Switch it on in Settings > Extensions > MCP servers.",
    "I couldn't count them: the library says the catalogue is locked while it is being repaired.",
    "You said no, so Piranesi was not added.",
    "I added Piranesi but not Emma: the shelves are full.",
    "It is still running. The number will come here.",
    "The library refused: that account has no access to the archive.",
    "Library answered (@chat:[c1:owner]):\n\nYou have 412 books.",
  ])("lets a true no or a plain answer through: %s", (said) => expect(excuses(said)).toEqual([]));

  it("tells what KOS said from what landed after", () => {
    expect(landed("Still running.\n\nLibrary answered (@chat:[c1:owner]):\n\n412 books.")).toEqual(["Still running.\n\n", "Library answered (@chat:[c1:owner]):\n\n412 books."]);
    expect(landed("412 books.")).toEqual(["412 books.", ""]);
  });
});
