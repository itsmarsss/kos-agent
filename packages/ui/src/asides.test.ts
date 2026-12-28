import { describe, expect, it } from "vitest";

import type { PendingMessage } from "./api.js";
import { answeredAside, retireAsides, waitingAsides, waitingRows, type Aside } from "./asides.js";
import type { Live } from "./progress.js";

const aside = (mid: string, text: string): Aside => ({ mid, conversationId: "c1", text, attachments: [] });
const row = (id: number, text: string, mid?: string): PendingMessage => ({ id, text, attachments: [], ...(mid ? { mid } : {}) });
const live = (more: Partial<Live>): Live => ({ steps: [], text: "", since: 50, ...more });

describe("a message sent mid-turn, until the server has it", () => {
  it("becomes its row once a fetch has the row, whatever the row says by then, and not another's of the same words", () => {
    const sent = [aside("m1", "yes"), aside("m2", "yes")];
    expect(retireAsides(sent, "c1", [row(3, "yes"), row(7, "yes, both", "m2")])).toEqual([sent[0]]);
    expect(retireAsides(sent, "c2", [row(9, "yes", "m1")])).toEqual(sent);
    // Photos with no words are as much themselves.
    const photos = [aside("p1", ""), aside("p2", "")];
    expect(retireAsides(photos, "c1", [row(4, "", "p1")])).toEqual([photos[1]]);
  });

  it("leaves the queue once the turn hears it, or one of its own starts with it, ended or not", () => {
    const sent = [aside("m1", "yes"), aside("m2", "yes")];
    expect(waitingAsides(sent, "c1", live({ steps: [{ kind: "said", text: "yes", mid: "m2" }] }))).toEqual([sent[0]]);
    expect(waitingAsides(sent, "c1", live({ said: "yes", mid: "m1" }))).toEqual([sent[1]]);
    expect(waitingAsides(sent, "c1", live({ said: "yes", mid: "m1", ended: true }))).toEqual([sent[1]]);
    expect(waitingAsides(sent, "c1", live({ said: "yes", steps: [{ kind: "said", text: "yes" }] }))).toEqual(sent);
    expect(waitingAsides(sent, "c1", undefined)).toEqual(sent);
    expect(waitingAsides(sent, "c2", undefined)).toEqual([]);
  });
});

describe("the waiting rows shown under a turn", () => {
  it("leaves out a row the turn heard, by its id, and keeps another with the same words", () => {
    const rows = [row(7, "yes"), row(8, "yes")];
    expect(waitingRows(rows, live({ steps: [{ kind: "said", text: "yes", pendingId: 7 }] }))).toEqual([rows[1]]);
  });

  it("leaves out the row the turn runs, by its id, ended or not", () => {
    const rows = [row(7, "yes"), row(8, "yes")];
    expect(waitingRows(rows, live({ said: "yes", pendingId: 8 }))).toEqual([rows[0]]);
    expect(waitingRows(rows, live({ said: "yes", pendingId: 8, ended: true }))).toEqual([rows[0]]);
    expect(waitingRows(rows, undefined)).toEqual(rows);
  });

  it("keeps a row with the same words as a turn that waited as no row", () => {
    // The turn started with "ok" typed while idle; "ok" sent again mid-turn is really waiting.
    const rows = [row(7, "ok")];
    expect(waitingRows(rows, live({ said: "ok" }))).toEqual(rows);
  });
});

describe("the server's answer to a message sent mid-turn", () => {
  it("lets the aside go at once when it ran as a turn of its own or was dropped, and not when the turn heard it", () => {
    const sent = [aside("m1", "and the red one"), aside("m2", "yes")];
    expect(answeredAside(sent, sent[0]!, { steered: false })).toEqual([sent[1]]);
    expect(answeredAside(sent, sent[0]!, {})).toEqual([sent[1]]);
    expect(answeredAside(sent, sent[0]!, { steered: true })).toEqual(sent);
  });
});
