import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

import { findProgram } from "./env.js";
import { gitHoldEnv, gitSince } from "./githold.js";

/**
 * Git for a server that runs it in any repository it is given.
 *
 * Pins in the environment (githold.ts) reach a setting whose name is known.
 * A filter, a differ or a merge driver has a name of the repository's own,
 * so this git first asks which the config names and takes the program from
 * each. It is the first on the server's PATH and git's own exec path, so what
 * git itself starts, in a submodule say, is held too. What it cannot shut: a
 * config another program changes between that look and the run.
 */

/** Settings that name a program or start one, over those githold.ts pins: none is of use here. */
const PINNED: ReadonlyArray<readonly [string, string]> = [
  ["core.sshCommand", "ssh"],
  ["core.askPass", "true"],
  ["credential.helper", ""],
  ["interactive.diffFilter", "cat"],
  ["gpg.ssh.defaultKeyCommand", "true"],
  // Cleaning up can start gc.recentObjectsHook, which holds a list and cannot be emptied.
  ["gc.auto", "0"],
  ["maintenance.auto", "false"],
];

/** Settings with a name of the repository's in them, as shell patterns, and what each is set to. Git reads an empty filter as none; an empty differ or driver fails. */
const NAMED: ReadonlyArray<readonly [string, string]> = [
  ["filter.*.clean | filter.*.smudge | filter.*.process", ""],
  ["filter.*.required | diff.*.cachetextconv | pager.*", "false"],
  ["diff.external | diff.*.command | hook.*.command | trailer.*.command | trailer.*.cmd", "true"],
  ["diff.*.textconv", "cat"],
  ["merge.*.driver", "git merge-file %A %O %B"],
];

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

function script(git: string, folder: string, path: string): string {
  const { GIT_CONFIG_COUNT, ...held } = gitHoldEnv({ PATH: path }, { readOnly: true });
  const pins = Array.from({ length: Number(GIT_CONFIG_COUNT) }, (_, i) => [held[`GIT_CONFIG_KEY_${i}`]!, held[`GIT_CONFIG_VALUE_${i}`]!] as const);
  const vars = Object.entries(held).filter(([name]) => name !== "PATH" && !name.startsWith("GIT_CONFIG_"));
  return `#!/bin/sh
# KOS's own, written at each start of a server that runs git (sandbox/gitrun.ts).
git=${quoted(git)}
unset GIT_CONFIG_PARAMETERS GIT_CONFIG
export GIT_EXEC_PATH=${quoted(folder)}
${vars.map(([name, value]) => `export ${name}=${quoted(value)}`).join("\n")}
n=\${GIT_CONFIG_COUNT:-0}
pin() {
  export "GIT_CONFIG_KEY_$n=$1" "GIT_CONFIG_VALUE_$n=$2"
  n=$((n + 1))
  export GIT_CONFIG_COUNT=$n
}
${[...pins, ...PINNED].map(([key, value]) => `pin ${quoted(key)} ${quoted(value)}`).join("\n")}

# The words before git's command, which say what repository it is.
before=0
value=
for word; do
  if [ -n "$value" ]; then value=
  else
    case $word in
      -C | -c | --git-dir | --work-tree | --namespace | --config-env | --attr-source) value=1 ;;
      -*) ;;
      *) break ;;
    esac
  fi
  before=$((before + 1))
done
names() {
  i=0
  for word; do
    [ $i -gt 0 ] || set --
    i=$((i + 1))
    [ $i -gt $before ] || set -- "$@" "$word"
  done
  "$git" "$@" config --name-only --list 2>/dev/null
}
names=$(names "$@")
while IFS= read -r key; do
  case $key in
${NAMED.map(([keys, value]) => `    ${keys}) pin "$key" ${quoted(value)} ;;`).join("\n")}
  esac
done <<EOF
$names
EOF

i=0
for word; do
  [ $i -gt 0 ] || set --
  i=$((i + 1))
  set -- "$@" "$word"
  [ $i -eq $((before + 1)) ] || continue
  case $word in
    diff | diff-files | diff-index | diff-tree | log | show | whatchanged | format-patch) set -- "$@" --no-ext-diff --no-textconv ;;
  esac
done
exec "$git" "$@"
`;
}

/** An environment whose git is one of KOS's own, made in `folder`. Throws where that cannot be: never git as it is. */
export function gitRunEnv(env: Record<string, string>, folder: string): Record<string, string> {
  const path = env.PATH ?? "";
  const git = findProgram("git", path);
  if (!git) throw new Error("git is not installed here");
  const ask = (word: string): string => {
    const run = spawnSync(git, [word], { encoding: "utf8", env: { PATH: path }, timeout: 15_000 });
    return run.status === 0 ? run.stdout.trim() : "";
  };
  const real = ask("--exec-path");
  if (!real) throw new Error("git cannot be held: it did not answer. Turn this server off and on");
  const version = ask("--version");
  // From then on it takes settings from the environment.
  if (!gitSince(version, 31)) throw new Error(`${version.replace(" version", "") || "git"} cannot be held: it takes 2.31 or later`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (const entry of readdirSync(real)) if (entry !== "git") symlinkSync(join(real, entry), join(folder, entry));
  writeFileSync(join(folder, "git"), script(git, folder, path));
  chmodSync(join(folder, "git"), 0o700);
  return { ...env, PATH: `${folder}${delimiter}${path}`, GIT_PYTHON_GIT_EXECUTABLE: join(folder, "git") };
}
