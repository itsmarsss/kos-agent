// What the phone checks still accept, by check, here and on main: a line each in the run's summary (docs/phone-checks.md).
//   node scripts/ci/phonecounts.mjs [the commit to set it against]
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FOLDER = "packages/ui/src/phonechecks/baseline";
const STATIC = "packages/ui/src/phonechecks/phonestatic.baseline.json";

/** Violations by check, from a reader of files by their path from the root. */
export function counts(names, read) {
  const out = {};
  for (const name of names) if (name !== "shown.json") out[name.replace(/\.json$/, "")] = Object.values(read(`${FOLDER}/${name}`) ?? {}).reduce((n, list) => n + list.length, 0);
  for (const [check, list] of Object.entries(read(STATIC) ?? {})) out[check] = Object.values(list).reduce((n, times) => n + times, 0);
  return out;
}

export function table(here, main) {
  const rows = [...new Set([...Object.keys(main), ...Object.keys(here)])].map((check) => {
    const was = main[check] ?? 0, is = here[check] ?? 0;
    return `| ${check} | ${was} | ${is} | ${is === was ? "" : `${is > was ? "+" : ""}${is - was}`} |`;
  });
  return ["| Phone check | main | here | |", "|---|---:|---:|---:|", ...rows, ""].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const ref = process.argv[2] ?? "origin/main";
  const git = (...args) => {
    try {
      return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return ""; // Not on main yet.
    }
  };
  const here = counts(readdirSync(root + FOLDER), (path) => (existsSync(root + path) ? JSON.parse(readFileSync(root + path, "utf8")) : undefined));
  const names = git("ls-tree", "--name-only", ref, `${FOLDER}/`).split("\n").filter(Boolean).map((path) => path.split("/").at(-1));
  const main = counts(names, (path) => JSON.parse(git("show", `${ref}:${path}`) || "null") ?? undefined);
  const said = table(here, main);
  console.log(said);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${said}\n`);
}
