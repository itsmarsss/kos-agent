const INFO = "process-info-pidinfo process-info-pidfdinfo process-info-pidfileportinfo";

/**
 * macOS sandbox rules that keep a program from looking into processes
 * outside its own run, KOS's engine with its model sign-in among them: their
 * arguments and environment (`sysctl kern.procargs2`, as `ps eww` reads
 * them), their open files and folders, launchd's account of a job, and their
 * memory (a debugger). The kernel answers `procargs` unless the sysctl and
 * the process query are both refused. A run's own processes stay open to it:
 * each run is a sandbox of its own, its children in it. Which processes
 * there are, by id and name, stays readable, as killall needs. pgrep and
 * pkill ask a system daemon (sysmond) that these rules do not reach: it
 * tells a run with mach lookups other processes' arguments, never their
 * environment.
 */
export const OWN_PROCESSES_ONLY = [
  '(deny sysctl-read (sysctl-name-prefix "kern.procargs"))',
  `(deny ${INFO})`,
  `(allow ${INFO} (target same-sandbox))`,
  "(deny mach-priv-task-port)",
  "(allow mach-priv-task-port (target same-sandbox))",
];
