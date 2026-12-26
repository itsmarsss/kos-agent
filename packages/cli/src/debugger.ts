/**
 * Node opens its debugger on this machine's loopback when it is sent
 * SIGUSR1, and whoever connects runs code in KOS. Nothing asks KOS for one,
 * so the signal does nothing here. main.ts imports this before anything
 * else; the image also starts Node with --disable-sigusr1, which an older Node
 * does not know, as no jail there keeps a tool from signalling KOS.
 */
process.on("SIGUSR1", () => undefined);
