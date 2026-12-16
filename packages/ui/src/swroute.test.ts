import { describe, expect, it } from "vitest";

import { dashboardRoute, swRoute } from "./swroute.js";

const ORIGIN = "https://kos.example.ts.net";
const get = (path: string, mode = "cors") => ({ method: "GET", url: `${ORIGIN}${path}`, mode });

describe("what the service worker keeps", () => {
  it("never touches KOS's API, the live socket, or any change", () => {
    for (const path of ["/api", "/api/health", "/api/chats/abc", "/api/socket?ticket=x", "/api/files/raw?path=a.png", "/api/pages/x/html", "/api/artifacts/a/export"]) {
      expect(swRoute(get(path), ORIGIN)).toBe("pass");
      expect(swRoute(get(path, "navigate"), ORIGIN)).toBe("pass");
    }
    expect(swRoute({ method: "POST", url: `${ORIGIN}/assets/index-abc.js`, mode: "cors" }, ORIGIN)).toBe("pass");
  });

  it("keeps the built files, and nothing of another origin", () => {
    expect(swRoute(get("/assets/index-abc.js"), ORIGIN)).toBe("shell");
    expect(swRoute(get("/icons/icon-192.png"), ORIGIN)).toBe("shell");
    expect(swRoute(get("/offline.html"), ORIGIN)).toBe("shell");
    expect(swRoute({ method: "GET", url: "https://cdn.example/assets/x.js", mode: "cors" }, ORIGIN)).toBe("pass");
    // A site KOS serves is on its own port, another origin.
    expect(swRoute({ method: "GET", url: "https://kos.example.ts.net:8443/assets/x.js", mode: "cors" }, ORIGIN)).toBe("pass");
  });

  it("sends the page to KOS each time, never from a cache, and leaves the rest alone", () => {
    expect(swRoute(get("/", "navigate"), ORIGIN)).toBe("navigate");
    expect(swRoute(get("/index.html"), ORIGIN)).toBe("pass");
    expect(swRoute(get("/manifest.webmanifest"), ORIGIN)).toBe("pass");
    expect(swRoute(get("/sw.js"), ORIGIN)).toBe("pass");
    expect(swRoute(get("/page-lib/kos-doc.js"), ORIGIN)).toBe("pass");
  });

  it("opens a notification on a dashboard route only", () => {
    expect(dashboardRoute("/#/inbox/41")).toBe("/#/inbox/41");
    expect(dashboardRoute("/#/chats/c%3A1")).toBe("/#/chats/c%3A1");
    for (const bad of ["https://evil.test/", "javascript:alert(1)", "//evil.test", "/#/x?<script>", 7, undefined]) expect(dashboardRoute(bad)).toBe("/");
  });
});
