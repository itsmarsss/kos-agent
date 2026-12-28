import { createServer } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";

import { listenThen } from "./listen.js";

describe("listenThen", () => {
  it("keeps the key only once the port is this host's, never after a failed start", async () => {
    const live = createServer();
    await new Promise<void>((r) => live.listen(0, "127.0.0.1", r));
    const port = (live.address() as AddressInfo).port;
    let kept = 0;
    const second = createServer();
    await expect(listenThen(second, port, "127.0.0.1", () => void kept++)).rejects.toThrow(/already in use/);
    expect(kept).toBe(0);
    await new Promise((r) => live.close(r));
    const first = createServer();
    await listenThen(first, port, "127.0.0.1", () => void kept++);
    expect(kept).toBe(1);
    await new Promise((r) => first.close(r));
  });

  const tried = (port: number, host: string): Promise<string> =>
    new Promise((resolve) => {
      const other = createTcpServer();
      other.once("error", (err: NodeJS.ErrnoException) => resolve(err.code ?? "error"));
      other.listen(port, host, () => other.close(() => resolve("held")));
    });

  it.each([
    ["0.0.0.0", ["127.0.0.1"]],
    ["::", ["127.0.0.1", "::1"]],
  ])("leaves loopback to no other program when KOS is on %s", async (every, loopbacks) => {
    const kos = createServer((req, res) => res.end(req.socket.localAddress));
    const letGo = await listenThen(kos, 0, every, () => undefined);
    const { port } = kos.address() as AddressInfo;
    for (const at of loopbacks) {
      expect(await tried(port, at)).toBe("EADDRINUSE");
      const said = await (await fetch(`http://${at.includes(":") ? `[${at}]` : at}:${port}`)).text();
      expect(said.replace("::ffff:", "")).toBe(at);
    }
    letGo();
    kos.closeAllConnections();
    await new Promise((r) => kos.close(r));
    for (const at of loopbacks) expect(await tried(port, at)).toBe("held");
  });

  it("does not start half held: another program on loopback refuses every address", async () => {
    const other = createServer();
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    const { port } = other.address() as AddressInfo;
    let kept = 0;
    await expect(listenThen(createServer(), port, "0.0.0.0", () => void kept++)).rejects.toThrow(/another program holds 127\.0\.0\.1|already in use/);
    expect(kept).toBe(0);
    await new Promise((r) => other.close(r));
    expect(await tried(port, "0.0.0.0")).toBe("held");
  });
});
