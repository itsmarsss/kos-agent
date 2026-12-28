import type { Server } from "node:http";
import { createServer as createNetServer, type AddressInfo, type Server as NetServer } from "node:net";

import { loopbacksUnder } from "./bind.js";
import { PortTakenError, portTakenMessage } from "./porttaken.js";

/**
 * Listen, then do what only the host holding the port may (keep its write
 * key): a port already in use refuses with what to do, and `then` never runs.
 * Answers with what lets go of the loopback addresses held beside the server's
 * own, for a stop to call first.
 */
export function listenThen(server: Server, port: number, host: string, then: () => void, token?: string): Promise<() => void> {
  return new Promise<() => void>((resolveListen, reject) => {
    server.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code !== "EADDRINUSE") return reject(err);
      void portTakenMessage(host, port, token).then((message) => reject(new PortTakenError(message)));
    });
    server.listen(port, host, () => {
      holdLoopback(server).then(
        (letGo) => {
          try {
            then();
            resolveListen(letGo);
          } catch (err) {
            letGo();
            server.close();
            reject(err);
          }
        },
        (err: unknown) => {
          server.close();
          reject(err);
        },
      );
    });
  });
}

/**
 * A server on every address of the machine holds loopback by itself as well:
 * but on Linux, where no other can then have it, another program may listen
 * there and be dialled in KOS's place. Refused when one already does.
 */
async function holdLoopback(server: Server): Promise<() => void> {
  if (process.platform === "linux") return () => undefined;
  const { address: every, port } = server.address() as AddressInfo;
  const holds: NetServer[] = [];
  const letGo = (): void => holds.forEach((h) => h.close());
  for (const address of loopbacksUnder(every)) {
    const hold = createNetServer({ allowHalfOpen: true, noDelay: true }, (socket) => server.emit("connection", socket));
    try {
      await new Promise<void>((resolve, reject) => hold.once("error", reject).listen(port, address, resolve));
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      // One the machine has not, or a port under 1024 that macOS gives an ordinary account on every address and not on one: no other such account has it either.
      if (code === "EADDRNOTAVAIL" || code === "EACCES") continue;
      letGo();
      if (code !== "EADDRINUSE") throw err;
      throw new PortTakenError(`another program holds ${address} at port ${port}, where KOS on ${every} would be dialled; stop it or pick --port`);
    }
    holds.push(hold);
  }
  return letGo;
}
