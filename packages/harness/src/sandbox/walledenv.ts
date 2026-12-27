/**
 * The environment of a program behind a wall, on its way there.
 *
 * What puts a wall up is a program too (Python, Node, bwrap, sandbox-exec),
 * started with the environment it is given, and the system's own libraries
 * act on names in it before the first line of it runs: LD_PRELOAD loads a
 * library into it, with no wall yet. So it is started with an environment
 * of KOS's own, and the program's names cross as the values of KOS_ENV_0,
 * KOS_ENV_1 and so on, `NAME=value` each, KOS_ENV saying how many. They are
 * set only behind the wall (landlock.ts, jailrun.ts, `SET_AND_RUN` here),
 * and never in the arguments, which any program may read. One started
 * without KOS_ENV does not run.
 */

const NAME = /^(?!KOS_ENV(_\d+|_AT)?$)[A-Za-z_][A-Za-z0-9_]*$/;

/** What starts a walled program (`walled` of JailedCommand), given the environment the program is to have. */
export function walledEnv(env: Record<string, string>): Record<string, string> {
  const given = Object.entries(env);
  const out: Record<string, string> = { PATH: "/usr/sbin:/usr/bin:/sbin:/bin", KOS_ENV: String(given.length) };
  given.forEach(([name, value], i) => {
    if (!NAME.test(name)) throw new Error(`${name} cannot be a name in a program's environment: letters, digits and _`);
    out[`KOS_ENV_${i}`] = `${name}=${value}`;
  });
  return out;
}

/** Sets those names and becomes the program, in macOS's /bin/dash: inside the sandbox, after sandbox-exec. */
export const SET_AND_RUN = `
unset PWD
case "$KOS_ENV" in ''|*[!0-9]*) echo "KOS: not run, as it was given no environment" >&2; exit 126;; esac
KOS_ENV_AT=0
while [ "$KOS_ENV_AT" -lt "$KOS_ENV" ]; do
  eval "export \\"\\$KOS_ENV_$KOS_ENV_AT\\""
  unset "KOS_ENV_$KOS_ENV_AT"
  KOS_ENV_AT=$((KOS_ENV_AT + 1))
done
unset KOS_ENV KOS_ENV_AT
exec "$@"
`;
