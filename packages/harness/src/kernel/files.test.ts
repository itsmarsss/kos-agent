import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { writeZip } from "../files/zip.js";
import { trashEntry } from "./filetrash.js";
import { copyEntry, dispositionOf, foldName, isImage, isReserved, listDirectory, makeDir, readFile, readForText, readForView, readImage, readBytes, readPdf, renameEntry, uniqueName } from "./files.js";

describe("workspace file browsing", () => {
  let root: string;
  let ws: Workspace;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-files-"));
    ws = Workspace.open(root);
    mkdirSync(join(ws.root, "projects", "budget"), { recursive: true });
    writeFileSync(join(ws.root, "notes.md"), "# Notes\n\nhello");
    writeFileSync(join(ws.root, "projects", "budget", "spec.json"), '{"a":1}');
    writeFileSync(join(ws.root, "photo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("lists directories before files, each by name", () => {
    const entries = listDirectory(ws, ".");
    const kinds = entries.map((e) => e.kind);
    expect(kinds.indexOf("dir")).toBeLessThan(kinds.lastIndexOf("file"));
    expect(entries.some((e) => e.name === "notes.md" && e.kind === "file")).toBe(true);
    expect(entries.some((e) => e.name === "projects" && e.kind === "dir")).toBe(true);
  });

  it("marks the workspace's own files at the root, and nothing deeper", () => {
    mkdirSync(join(ws.root, "projects", "budget", "nested"), { recursive: true });
    writeFileSync(join(ws.root, "projects", "budget", "profile.json"), "{}");
    const root = listDirectory(ws, ".");
    expect(root.find((e) => e.name === "kos.sqlite")?.reserved).toBe(true);
    expect(root.find((e) => e.name === "notes.md")?.reserved).toBeUndefined();
    expect(listDirectory(ws, "projects/budget").find((e) => e.name === "profile.json")?.reserved).toBeUndefined();
  });

  it("descends with a workspace-relative path", () => {
    const entries = listDirectory(ws, "projects/budget");
    expect(entries.map((e) => e.path)).toContain("projects/budget/spec.json");
  });

  it("treats an empty or root path as the workspace root", () => {
    expect(listDirectory(ws, "").length).toBeGreaterThan(0);
    expect(listDirectory(ws, "/").length).toBeGreaterThan(0);
  });

  it("reads a file as words, and nothing out of an image", async () => {
    expect(await readForText(ws, "notes.md")).toEqual({ path: "notes.md", text: "# Notes\n\nhello" });
    await expect(readForText(ws, "photo.png")).rejects.toThrow(/nothing to read/);
  });

  it("reads a document's text for the page, and serves a PDF as itself", () => {
    writeFileSync(
      join(ws.root, "projects", "budget", "spend.xlsx"),
      writeZip({
        "xl/workbook.xml": '<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
        "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Kettle</t></is></c><c r="B1"><v>42</v></c></row></sheetData></worksheet>',
      }),
    );
    writeFileSync(join(ws.root, "paper.pdf"), Buffer.from("%PDF-1.4 not really"));
    // An Office file comes back as its words, and says so; anything else as readFile has it.
    const sheet = readForView(ws, "projects/budget/spend.xlsx");
    expect(sheet).toMatchObject({ path: "projects/budget/spend.xlsx", text: "Kettle | 42", extracted: "xlsx, 1 row" });
    expect(sheet.omitted).toBeUndefined();
    expect(readForView(ws, "photo.png")).toMatchObject({ omitted: "binary" });
    expect(readForView(ws, "notes.md")).toMatchObject({ text: "# Notes\n\nhello" });
    // The PDF stays binary on the page, since the viewer shows it; its bytes are served as a PDF and nothing else is.
    expect(readForView(ws, "paper.pdf")).toMatchObject({ omitted: "binary" });
    expect(readPdf(ws, "paper.pdf")).toMatchObject({ contentType: "application/pdf", name: "paper.pdf" });
    expect(() => readPdf(ws, "photo.png")).toThrow(/not a PDF/);
  });

  it("reads a text file with its language", () => {
    const file = readFile(ws, "notes.md");
    expect(file.text).toContain("# Notes");
    expect(file.language).toBe("markdown");
  });

  it("omits a binary file rather than returning mojibake", () => {
    const file = readFile(ws, "photo.png");
    expect(file.text).toBeUndefined();
    expect(file.omitted).toBe("binary");
  });

  it("refuses to escape the workspace", () => {
    // The jail is the guard; browsing must not become a way around it.
    expect(() => listDirectory(ws, "../..")).toThrow();
    expect(() => readFile(ws, "../../etc/passwd")).toThrow();
    expect(() => readFile(ws, "/etc/passwd")).toThrow();
  });

  it("refuses a symlink even when it points somewhere real", () => {
    const outside = mkdtempSync(join(tmpdir(), "kos-outside-"));
    writeFileSync(join(outside, "secret.txt"), "nope");
    try {
      symlinkSync(outside, join(ws.root, "escape"));
      expect(() => listDirectory(ws, "escape")).toThrow();
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("rejects reading a directory as a file", () => {
    expect(() => readFile(ws, "projects")).toThrow(/not a file/);
  });

  describe("previewing images", () => {
    it("returns the bytes and the type it is served as", () => {
      const raw = readImage(ws, "photo.png");
      expect(raw.contentType).toBe("image/png");
      expect([...raw.bytes]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    });

    /*
     * The dashboard runs with full agent authority on its own origin, so a
     * workspace file served as something the browser executes is a way in for
     * anything ever written into the workspace. SVG is the one that looks
     * harmless: it is an image by name and a scriptable document in fact.
     */
    it("refuses svg, which is markup that runs", () => {
      writeFileSync(
        join(ws.root, "logo.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      );
      expect(() => readImage(ws, "logo.svg")).toThrow(/not a previewable image/);
      expect(isImage("logo.svg")).toBe(false);
    });

    it("refuses anything not on the allow-list", () => {
      writeFileSync(join(ws.root, "page.html"), "<h1>hi</h1>");
      expect(() => readImage(ws, "page.html")).toThrow(/not a previewable image/);
      expect(() => readImage(ws, "notes.md")).toThrow(/not a previewable image/);
    });

    it("will not serve a file named as an image from outside the workspace", () => {
      expect(() => readImage(ws, "../outside.png")).toThrow();
    });

    it("refuses a directory that happens to be named like an image", () => {
      mkdirSync(join(ws.root, "shots.png"));
      expect(() => readImage(ws, "shots.png")).toThrow(/not a file/);
    });
  });
});

describe("managing files by hand", () => {
  let root: string;
  let ws: Workspace;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-files-manage-"));
    ws = Workspace.open(root);
    mkdirSync(join(ws.root, "projects", "budget", "notes"), { recursive: true });
    writeFileSync(join(ws.root, "projects", "budget", "spec.json"), '{"a":1}');
    writeFileSync(join(ws.root, "projects", "budget", "notes", "a.md"), "a");
    writeFileSync(join(ws.root, "mcp.json"), "{}");
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("renames and moves, never over something that exists", () => {
    expect(renameEntry(ws, "projects/budget/spec.json", "projects/budget/plan.json")).toEqual({ path: "projects/budget/plan.json" });
    expect(renameEntry(ws, "projects/budget/plan.json", "projects/budget/notes/plan.json").path).toBe("projects/budget/notes/plan.json");
    expect(() => renameEntry(ws, "projects/budget/notes/a.md", "projects/budget/notes/plan.json")).toThrow(/already exists/);
    expect(() => renameEntry(ws, "projects/budget/notes", "projects/budget/notes/inner")).toThrow(/into itself/);
    expect(() => renameEntry(ws, "projects/budget/nope.txt", "projects/budget/x.txt")).toThrow(/no such file/);
  });

  it("duplicates beside the original with a name nothing has", () => {
    expect(uniqueName(ws, "projects/budget", "spec.json")).toBe("spec copy.json");
    expect(copyEntry(ws, "projects/budget/spec.json")).toEqual({ path: "projects/budget/spec copy.json" });
    expect(copyEntry(ws, "projects/budget/spec.json").path).toBe("projects/budget/spec copy 2.json");
    expect(copyEntry(ws, "projects/budget/notes", "projects/budget/notes-2").path).toBe("projects/budget/notes-2");
    expect(readFile(ws, "projects/budget/notes-2/a.md").text).toBe("a");
    expect(() => copyEntry(ws, "projects/budget/notes", "projects/budget/notes/again")).toThrow(/into itself/);
  });

  it("trashes a file or a whole folder, and makes folders", () => {
    // Nor made at the top, where a program KOS starts reads its settings.
    expect(() => renameEntry(ws, "projects/budget/notes/a.md", ".npmrc")).toThrow(/workspace's top/);
    expect(() => copyEntry(ws, "projects/budget/notes/a.md", "node_modules/a.js")).toThrow(/workspace's top/);
    expect(() => makeDir(ws, ".config/uv")).toThrow(/workspace's top/);
    expect(makeDir(ws, "projects/budget/out")).toEqual({ path: "projects/budget/out" });
    expect(() => makeDir(ws, "projects/budget/out")).toThrow(/already exists/);
    expect(trashEntry(ws, "projects/budget/notes")).toMatchObject({ path: "projects/budget/notes" });
    expect(listDirectory(ws, "projects/budget").map((e) => e.name)).toEqual(["out", "spec.json"]);
  });

  it("leaves the workspace's own files and the root alone, and stays in the jail", () => {
    expect(() => trashEntry(ws, ".")).toThrow(/workspace itself/);
    expect(() => trashEntry(ws, "mcp.json")).toThrow(/KOS keeps its own records/);
    expect(() => trashEntry(ws, "projects")).toThrow(/layout/);
    expect(() => renameEntry(ws, "projects", "stuff")).toThrow(/layout/);
    expect(() => renameEntry(ws, "projects/budget/spec.json", "kos.sqlite")).toThrow(/KOS keeps its own records/);
    expect(() => renameEntry(ws, "projects/budget/spec.json", "../outside.json")).toThrow();
  });

  it("tests a path as the jail resolves it, however it is written", () => {
    writeFileSync(join(ws.root, "kos.sqlite-wal"), "");
    mkdirSync(join(ws.root, ".kos", "trash"), { recursive: true });
    for (const path of ["./kos.sqlite", "./KOS.sqlite-wal", "kos.sqlite/", ".//kos.sqlite", "./.kos/evil", ".kos/x", "./.kos/trash/", "./mcp.json"]) {
      expect(() => trashEntry(ws, path), path).toThrow(/KOS keeps its own records/);
      expect(() => renameEntry(ws, path, "projects/budget/x"), path).toThrow(/KOS keeps its own records/);
      expect(() => renameEntry(ws, "projects/budget/spec.json", path), path).toThrow(/KOS keeps its own records/);
      expect(() => copyEntry(ws, path), path).toThrow(/KOS keeps its own records/);
      expect(() => copyEntry(ws, "projects/budget/spec.json", path), path).toThrow(/KOS keeps its own records/);
      expect(() => makeDir(ws, `${path}/sub`), path).toThrow(/KOS keeps its own records/);
    }
    for (const path of ["./projects", "projects/", "./projects/", "projects/./", "./notes.md"]) {
      expect(() => trashEntry(ws, path), path).toThrow(/layout/);
      expect(() => renameEntry(ws, path, "projects/budget/moved"), path).toThrow(/layout/);
    }
    for (const path of [".", "./", "", "/"]) expect(() => trashEntry(ws, path), path).toThrow(/workspace itself/);
    expect(existsSync(join(ws.root, "kos.sqlite"))).toBe(true);
    // A doubled slash names the same file, and is recorded as it is.
    expect(trashEntry(ws, "projects//budget/spec.json").path).toBe("projects/budget/spec.json");
  });

  it("hands a file's bytes over for saving, with its name and a type", () => {
    const raw = readBytes(ws, "projects/budget/spec.json");
    expect(raw.name).toBe("spec.json");
    expect(raw.contentType).toBe("application/octet-stream");
    expect(raw.bytes.toString("utf8")).toBe('{"a":1}');
    expect(() => readBytes(ws, "projects/budget")).toThrow(/not a file/);
  });

  it("refuses the workspace's own files however they are spelled, as APFS folds them", () => {
    writeFileSync(join(ws.root, "kos.sqlite-wal"), "");
    writeFileSync(join(ws.root, "profile.json"), "{}");
    mkdirSync(join(ws.root, "locks"), { recursive: true });
    mkdirSync(join(ws.root, ".kos"), { recursive: true });
    for (const path of [".ko\u017f/x", "kos.\u017fqlite-wal", "pro\ufb01le.json", "lock\u017f", "KOS.SQLITE", "Pro\uFB01le.JSON", ".\uFF4Bos/x"]) {
      expect(foldName(path.split("/")[0]!), path).toMatch(/^(\.kos|kos\.sqlite(-wal)?|profile\.json|locks)$/);
      expect(isReserved(ws.root, path), path).toBe(true);
      expect(() => trashEntry(ws, path), path).toThrow(/KOS keeps its own records/);
      expect(() => renameEntry(ws, "projects/budget/spec.json", path), path).toThrow(/KOS keeps its own records/);
      expect(() => makeDir(ws, `${path}/sub`), path).toThrow(/KOS keeps its own records/);
    }
    expect(isReserved(ws.root, "projects/kos.sqlite")).toBe(false);
  });

  it("names a file in its Content-Disposition, plainly and in full", () => {
    expect(dispositionOf("inline", "site survey.pdf")).toBe(`inline; filename="site survey.pdf"; filename*=UTF-8''site%20survey.pdf`);
    expect(dispositionOf("inline", "Résumé ✓.pdf")).toBe(`inline; filename="R_sum_ _.pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%E2%9C%93.pdf`);
    expect(dispositionOf("inline", 'a "quoted" \\ name\r\nx.pdf')).toBe(`inline; filename="a _quoted_ _ name__x.pdf"; filename*=UTF-8''a%20%22quoted%22%20%5C%20name%0D%0Ax.pdf`);
    expect(dispositionOf("attachment", "it's (1).pdf")).toBe(`attachment; filename="it's (1).pdf"; filename*=UTF-8''it%27s%20%281%29.pdf`);
  });
});
