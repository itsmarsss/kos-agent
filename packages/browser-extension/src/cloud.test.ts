import { describe, expect, it } from "vitest";

import { readCloud } from "./cloud.js";

describe("the cloud browser's settings", () => {
  it("reads the loopback address KOS is forwarded to", () => {
    expect(readCloud({ kos: "http://127.0.0.1:4317" })).toEqual({ kos: "http://127.0.0.1:4317" });
    expect(readCloud({ kos: "127.0.0.1:4317/" })).toEqual({ kos: "http://127.0.0.1:4317" });
    expect(readCloud({ kos: "http://localhost:4317" })).toEqual({ kos: "http://localhost:4317" });
  });

  it("is the owner's own Chrome when the file is empty or not one", () => {
    expect(readCloud({})).toBeUndefined();
    expect(readCloud(null)).toBeUndefined();
    expect(readCloud([])).toBeUndefined();
    expect(readCloud({ kos: 4317 })).toBeUndefined();
    expect(readCloud({ kos: "not an address at all" })).toBeUndefined();
  });

  it("never names another machine, a tailnet one included", () => {
    expect(readCloud({ kos: "http://kos:4317" })).toBeUndefined();
    expect(readCloud({ kos: "https://kos.example.ts.net" })).toBeUndefined();
    expect(readCloud({ kos: "http://100.64.0.1:4317" })).toBeUndefined();
    expect(readCloud({ kos: "https://127.0.0.1.example.com" })).toBeUndefined();
  });
});
