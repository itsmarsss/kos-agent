import { describe, expect, it } from "vitest";

import { sentInClear } from "./mcptoken.js";
import { emptyUse } from "./secrets.js";
import { placeChangeWords, placesAdded } from "./secretstate.js";

describe("a server's token on the way", () => {
  it("is said to go unencrypted over http to anything but this computer", () => {
    for (const url of ["http://mail.example.com/mcp", "http://10.0.0.5:9000", "http://127.example.com/", "http://localhost.example.com/"]) expect(sentInClear(url), url).toBe(true);
    for (const url of ["https://mail.example.com/mcp", "http://localhost:3000/mcp", "http://127.0.0.1:9/mcp", "http://[::1]:9/mcp", "npx server", ""]) expect(sentInClear(url), url).toBe(false);
  });

  it("counts a server added to a key, or one at a new address, as letting it go further", () => {
    const at = (origin: string) => ({ ...emptyUse(), mcp: { servers: [{ name: "mail", at: origin }] } });
    expect(placesAdded(emptyUse(), at("https://mail.example.com"))).toEqual(["MCP mail at mail.example.com"]);
    expect(placeChangeWords(at("https://mail.example.com"), at("http://mail.example.com"))).toBe("may now be used on MCP mail at http://mail.example.com; no longer on MCP mail at mail.example.com");
  });
});
