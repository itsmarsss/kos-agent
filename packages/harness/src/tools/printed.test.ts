import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

import { SecretsRegistry } from "../secrets/secrets.js";
import { HeldServer } from "./heldserver.js";
import { createMcpModule } from "./mcp.js";
import { Printed } from "./printed.js";

const last = (text: string, scrub = (t: string): string => t): string | undefined => {
  const printed = new Printed();
  for (let at = 0; at < text.length; at += 5_000) printed.hear(text.slice(at, at + 5_000));
  return printed.last(scrub);
};

it("keeps the last lines as plain text, with the secrets out", () => {
  expect(last("")).toBeUndefined();
  expect(last("\u001b[31mred\u001b[0m\n\n a\u202eb\u0007\r\n")).toBe("red\n ab");
  // One that would not be known with a character nobody sees in it.
  expect(last("key made\u200b-up", (t) => t.replaceAll("made-up", "[secret]"))).toBe("key [secret]");
  expect(last(Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n"))!.split("\n")).toEqual(Array.from({ length: 20 }, (_, i) => `line ${i + 30}`));
  expect(last("x".repeat(10_000))).toHaveLength(4_000);
  // The line a cut goes through may begin in the middle of a secret.
  expect(last(`${"s".repeat(20_000)}\nlast`)).toBe("last");
  expect(last("s".repeat(20_000))).toBeUndefined();
});

it("is there for one let outside the sandbox too, its keys hidden, and in no error or report", async () => {
  const root = mkdtempSync(join(tmpdir(), "kos-printed-"));
  const said: string[] = [];
  const code = `console.error("no database at /made/up, key " + process.env.API_KEY); process.exit(1)`;
  const mcp = createMcpModule({ workspaceRoot: root, secrets: new SecretsRegistry(), config: () => ({ servers: { a: { command: process.execPath, args: ["-e", code], env: { API_KEY: "madeup-value" }, own: true, outside: true } } }), report: (m) => said.push(m) });
  await mcp.activate({ registerTool: () => undefined, unregisterTool: () => undefined } as never);
  await mcp.ready();
  expect(mcp.printed("a")).toBe("no database at /made/up, key [hidden]");
  expect(JSON.stringify([mcp.status(), said])).not.toContain("database");
  expect(mcp.printed("b")).toBeUndefined();
  await mcp.deactivate?.();
  for (const path of [root, join(homedir(), ".kos", "server-folders")]) rmSync(path, { recursive: true, force: true });
});

it("says why its sandbox could not be set up in KOS's words, and what else it ended for in none of its own", async () => {
  const ends = async (line: string, code: number): Promise<{ message: string; notRun: string | undefined }> => {
    const server = new HeldServer({ command: "/bin/sh", args: ["-c", `read -r asked; echo "${line}" >&2; exit ${code}`] }, undefined, "it stopped, and the sandbox may be why");
    const answer = new Promise<{ error: { message: string } }>((done) => (server.onmessage = (message) => done(message as never)));
    await server.start();
    await server.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    return { message: (await answer).error.message, notRun: server.notRun };
  };
  const why = "not run, as its sandbox could not be set up: made up";
  expect(await ends(`KOS: ${why}`, 126)).toEqual({ message: why, notRun: why });
  expect(await ends("/x: Permission denied", 1)).toEqual({ message: "it stopped, and the sandbox may be why", notRun: undefined });
});
