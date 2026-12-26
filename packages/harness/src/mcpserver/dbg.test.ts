import { it } from "vitest";
import { MAIL, outsideWorld, WORK, CALL } from "./outside.fixture.js";
import { ownFolder } from "./ceiling.js";
it("dbg", async () => {
  const w = await outsideWorld();
  const reader = w.app("clerk", { accounts: [WORK.id] });
  const mine = w.chat("Mail digest");
  await w.say(mine, CALL("connections.mail_search", { account: "Work", query: "invoice" }));
  await w.decided(w.say(mine, CALL("files.write", { path: "workspace:notes/digest.md", content: MAIL })));
      console.log("X", JSON.stringify(w.kernel.workspace.db.prepare("select * from account_text").all()));
  w.next.calls = [
        { tool: "files.read", input: { path: "workspace:notes/digest.md" } },
        { tool: "files.write", input: { path: `workspace:${ownFolder(reader)}/d.md`, content: MAIL } },
        { tool: "connections.accounts", input: {} },
      ];
  const j = await w.job(reader, "go");
  console.log("X", w.words(j), JSON.stringify(w.kernel.workspace.db.prepare("select * from account_text").all()));
  await w.close();
});
