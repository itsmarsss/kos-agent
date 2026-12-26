const INFO = "process-info-pidinfo process-info-pidfdinfo process-info-pidfileportinfo";
const TASKS = "mach-priv-task-port mach-task-read mach-task-name";

/**
 * macOS sandbox rules that keep a program from looking into processes
 * outside its own run, or signalling them, KOS's engine with its model sign-in among them: their
 * arguments and environment (`sysctl kern.procargs2`, as `ps eww` reads
 * them), their open files and folders, launchd's account of a job, and their
 * memory (a debugger). The kernel answers `procargs` unless the sysctl and
 * the process query are both refused. A run's own processes stay open to it:
 * each run is a sandbox of its own, its children in it. Which processes
 * there are, by id and name, stays readable, as killall needs. pgrep and
 * pkill ask a system daemon (sysmond) that these rules do not reach: it
 * tells a run with mach lookups other processes' arguments, never their
 * environment.
 *
 * A signal reaches further than it seems: SIGUSR1 opens a Node program's
 * debugger, and launchd asks this rule before it stops a job for a run.
 * `(target others)` would be no such rule: it lets through the caller's
 * whole process group, which a daemon or an MCP server shares with KOS.
 */
export const OWN_PROCESSES_ONLY = [
  '(deny sysctl-read (sysctl-name-prefix "kern.procargs"))',
  `(deny ${INFO})`,
  `(allow ${INFO} (target same-sandbox))`,
  `(deny ${TASKS})`,
  `(allow ${TASKS} (target same-sandbox))`,
  "(deny signal)",
  "(allow signal (target same-sandbox))",
];
