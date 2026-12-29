// What the phone checks still accept, by check, here and on main, and the pages that show less than main records:
// a table in the run's summary (docs/phone-checks.md).
//   node scripts/ci/phonecounts.mjs [the commit to set it against]
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FOLDER = "packages/ui/src/phonechecks/baseline";
const STATIC = "packages/ui/src/phonechecks/phonestatic.baseline.json";
/** In the folder, and no list of violations: how much each page shows, and the Chrome the lists were made by. */
const SHOWN = "shown.json";
const NOT_LISTS = [SHOWN, "chrome.json"];

/**
 * Each check's violations, to how many times it is found, from a reader of files by their path from the root.
 * @returns {Record<string, Record<string, number>>}
 */
export function violations(names, read) {
  const out = {};
  for (const name of names) {
    if (NOT_LISTS.includes(name)) continue;
    const lines = (out[name.replace(/\.json$/, "")] = {});
    for (const [page, list] of Object.entries(read(`${FOLDER}/${name}`) ?? {})) for (const line of list) lines[`${page} | ${line}`] = (lines[`${page} | ${line}`] ?? 0) + 1;
  }
  return { ...out, ...read(STATIC) };
}

const total = (lines) => Object.values(lines).reduce((n, times) => n + times, 0);
/** How many of these the others do not have, or have fewer times. */
const beyond = (lines, others) => Object.entries(lines).reduce((n, [line, times]) => n + Math.max(0, times - (others[line] ?? 0)), 0);

/** Added and removed apart: a page that lost its rows takes lines out as a mended one does, and a sum would hide what is new. */
export function table(here, main) {
  const rows = [...new Set([...Object.keys(main), ...Object.keys(here)])].map((check) => {
    const was = main[check] ?? {}, is = here[check] ?? {};
    const added = beyond(is, was), removed = beyond(was, is);
    return `| ${check} | ${total(was)} | ${total(is)} | ${added ? `+${added}` : ""} | ${removed ? `-${removed}` : ""} |`;
  });
  return ["| Phone check | main | here | added | removed |", "|---|---:|---:|---:|---:|", ...rows, ""].join("\n");
}

/** Each page recorded with fewer rows or words than main has, or no longer recorded: what the scan then lets it lose. */
export function lowered(here, main) {
  const said = ({ rows, words }) => `${rows} rows, ${words} words`;
  return Object.entries(main).flatMap(([page, was]) => {
    const is = here[page];
    if (is && is.rows >= was.rows && is.words >= was.words) return [];
    return [`- \`${page}\`: ${said(was)} on main, ${is ? `${said(is)} here` : "not recorded here"}`];
  });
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
  const read = (path) => (existsSync(root + path) ? JSON.parse(readFileSync(root + path, "utf8")) : undefined);
  const readMain = (path) => JSON.parse(git("show", `${ref}:${path}`) || "null") ?? undefined;
  const names = git("ls-tree", "--name-only", ref, `${FOLDER}/`).split("\n").filter(Boolean).map((path) => path.split("/").at(-1));
  const less = lowered(read(`${FOLDER}/${SHOWN}`) ?? {}, readMain(`${FOLDER}/${SHOWN}`) ?? {});
  const said = [
    table(violations(readdirSync(root + FOLDER), read), violations(names, readMain)),
    ...(less.length > 0 ? ["Pages recorded with less on them than on main:", "", ...less, ""] : []),
  ].join("\n");
  console.log(said);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${said}\n`);
}
