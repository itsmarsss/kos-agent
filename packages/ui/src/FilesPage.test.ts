import { describe, expect, it } from "vitest";

import { stillOpened } from "./FilesPage.js";

const FILE = "notes/plan.md";
const opened = `#/files/${encodeURIComponent(FILE)}?open=1`;
const folder = "#/files/notes";

describe("the file view, by the address", () => {
  it("opens once the address that names the file opens it", () => {
    expect(stillOpened(null, FILE, opened)).toBe(FILE);
    expect(stillOpened(null, FILE, `#/files/${encodeURIComponent(FILE)}`)).toBeNull();
  });

  it("is not opened by a query the page's path has not caught up with", () => {
    expect(stillOpened(null, "notes", opened)).toBeNull();
  });

  it("stays open on Back while the page still holds the file, the query gone first, so Quick Look never comes up", () => {
    expect(stillOpened(FILE, FILE, folder)).toBe(FILE);
  });

  it("shuts on Back to the same file chosen, as a search opens it before Return opens it", () => {
    const chosen = `#/files/${encodeURIComponent(FILE)}`;
    expect(stillOpened(FILE, FILE, chosen)).toBeNull();
  });

  it("shuts once the page holds the folder, whichever of the two moved first", () => {
    expect(stillOpened(FILE, "notes", folder)).toBeNull();
    expect(stillOpened(FILE, "notes", opened)).toBeNull();
  });
});
