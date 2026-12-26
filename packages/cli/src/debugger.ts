/**
 * Node opens its debugger on this machine's loopback when it is sent
 * SIGUSR1, and whoever connects runs code in KOS. Nothing asks KOS for one,
 * so the signal does nothing here: in the container, where no jail keeps a
 * tool from signalling KOS, this is all that stops it. main.ts imports this
 * before anything else.
 */
process.on("SIGUSR1", () => undefined);
