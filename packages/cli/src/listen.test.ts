import { createServer } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";

import { hostNamesOf, listenThen } from "./host.js";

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

  it("leaves loopback to no other program when KOS is on every address", async () => {
    const kos = createServer((req, res) => res.end(req.socket.localAddress));
    await listenThen(kos, 0, "0.0.0.0", () => undefined);
    const { port } = kos.address() as AddressInfo;
    expect(await tried(port, "127.0.0.1")).toBe("EADDRINUSE");
    expect(await (await fetch(`http://127.0.0.1:${port}`)).text()).toBe("127.0.0.1");
    kos.closeAllConnections();
    await new Promise((r) => kos.close(r));
    expect(await tried(port, "127.0.0.1")).toBe("held");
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

describe("hostNamesOf", () => {
  it("takes the bound host, the public url's, the Wi-Fi host and every name in KOS_HOST_NAMES", () => {
    expect(hostNamesOf("127.0.0.1", { KOS_PUBLIC_URL: "https://kos.example.com:8443/x", KOS_DEVICE_LAN_HOST: "mac.local", KOS_HOST_NAMES: " my-mac.tail1234.ts.net, tunnel.example ," })).toEqual([
      "127.0.0.1",
      "mac.local",
      "kos.example.com",
      "my-mac.tail1234.ts.net",
      "tunnel.example",
    ]);
  });
});
