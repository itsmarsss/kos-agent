// Runs a Swift suite and takes its word only once it is finished: a test that ends the program early ends it with
// code 0 and no last line, which is no pass.
//   node scripts/ci/swiftsuite.mjs swift test --skip-build
import { spawn } from "node:child_process";
import { constants } from "node:os";

const [command, ...args] = process.argv.slice(2);
const suite = spawn(command, args, { stdio: ["inherit", "pipe", "pipe"] });

const said = [suite.stdout, suite.stderr].map((from, i) => {
  const log = { text: "" };
  from.pipe(i === 0 ? process.stdout : process.stderr, { end: false });
  from.setEncoding("utf8").on("data", (piece) => (log.text += piece));
  return log;
});

suite.on("close", (code, signal) => {
  if (signal) process.exitCode = 128 + constants.signals[signal];
  else if (code !== 0) process.exitCode = code;
  else if (!said.some(({ text }) => finished(text))) {
    process.stdout.write("\n::error::The suite ended with no last line that says its tests passed: it quit early, or ran none.\n");
    process.exitCode = 1;
  }
});

/** Whether the last run in the log ended, with at least one test, all passed. */
function finished(log) {
  const last = log.slice(log.lastIndexOf("Test run started."));
  return /Test run with [1-9]\d* tests?(?: in \d+ suites?)? passed after /.test(last);
}
