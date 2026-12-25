import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { PLANTED, checkerOf, scripted } from "./artifactchecktest.js";
it("parity", async () => {
  const ids = (process.env.IDS?.split(",") ?? Object.keys(PLANTED)).filter((id) => !scripted(id));
  const pages = Object.fromEntries(ids.map((id) => [id, { id, title: id, html: PLANTED[id]!.html }]));
  const read = async (still: boolean) => {
    const { checker, done } = checkerOf(pages, { still });
    const out: Record<string, unknown> = {};
    const t = Date.now();
    for (const id of ids) {
      const r = await checker.check(id);
      out[id] = { f: r.findings, c: Object.values(r.captures).flatMap((c) => [readFileSync(c).toString("base64"), readFileSync(c.replace(".jpg", ".small.jpg")).toString("base64")]), th: ["light", "dark"].map((k) => readFileSync(r.captures["desktop-light"].replace("desktop-light", `thumb-${k}`)).toString("base64")) };
    }
    console.log(still, ids.length, Date.now() - t);
    await done();
    return out;
  };
  const names = ["dl", "dls", "dd", "dds", "pl", "pls", "pd", "pds", "tl", "td"];
  type Out = Record<string, { f: unknown; c: string[]; th: string[] }>;
  const real = (await read(false)) as Out, again = (await read(false)) as Out, still = (await read(true)) as Out, still2 = (await read(true)) as Out;
  const lines: string[] = [];
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const dir = "/tmp/bench/pics";
  mkdirSync(dir, { recursive: true });
  for (const [what, a, b] of [["real/real", real, again], ["real/still", real, still], ["again/still2", again, still2]] as const)
    for (const id of ids) {
      if (JSON.stringify(a[id]!.f) !== JSON.stringify(b[id]!.f)) lines.push(`${what} ${id}: FINDINGS differ`);
      const pa = [...a[id]!.c, ...a[id]!.th], pb = [...b[id]!.c, ...b[id]!.th];
      pa.forEach((x, i) => {
        if (x === pb[i]) return;
        lines.push(`${what} ${id}: ${names[i]} differs (${x.length}/${pb[i]!.length})`);
        writeFileSync(`${dir}/${what.replace("/", "-")}-${id}-${names[i]}-a.jpg`, Buffer.from(x, "base64"));
        writeFileSync(`${dir}/${what.replace("/", "-")}-${id}-${names[i]}-b.jpg`, Buffer.from(pb[i]!, "base64"));
      });
    }
  console.log("PARITY\n" + lines.join("\n") + `\n${ids.length} pages compared`);
  writeFileSync(`${dir}/lines.txt`, lines.join("\n") + `\n${ids.length} pages compared\n`);
}, 900_000);
