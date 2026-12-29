import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const MAIN = fileURLToPath(new URL("../dist/main.js", import.meta.url));

/** What a program says on being sent SIGUSR1, once it answers its input. */
async function signalled(args: string[], input: string): Promise<{ said: string; ended: boolean }> {
  const home = mkdtempSync(join(tmpdir(), "kos-debugger-"));
  const child = spawn(process.execPath, ["--inspect-port=0", ...args], { cwd: home, env: { PATH: process.env.PATH, HOME: home }, stdio: "pipe" });
  try {
    let said = "";
    child.stderr.on("data", (c: Buffer) => (said += c.toString()));
    child.stdin.write(input);
    await once(child.stdout, "data");
    child.kill("SIGUSR1");
    await new Promise((r) => setTimeout(r, 1000));
    return { said, ended: child.exitCode !== null || child.signalCode !== null };
  } finally {
    child.kill("SIGKILL");
    rmSync(home, { recursive: true, force: true });
  }
}

it("opens no debugger when it is sent SIGUSR1, as a plain Node program does", async () => {
  expect((await signalled(["-e", "process.stdin.once('data', () => console.log('up'))"], "x")).said).toContain("Debugger listening");
  // memory-mcp answers its input without a host, by the same main.js a host runs.
  const hello = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
  const kos = await signalled([MAIN, "memory-mcp", "--token", "kosc_made_up", "--url", "http://127.0.0.1:9"], `${hello}\n`);
  expect(kos).toEqual({ said: "", ended: false });
}, 30_000);
