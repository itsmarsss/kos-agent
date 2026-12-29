// Records how long each slow test file took, for the split in sequencer.ts:
//   gh run download <run> --pattern 'shard-*' --dir /tmp/reports && node scripts/ci/times.mjs /tmp/reports
// Worth running when the check job's summary shows uneven shards.
import { writeFileSync } from "node:fs";
import { readReports } from "./reports.mjs";

const times = readReports(process.argv[2])
  .flatMap(({ files }) => files)
  .filter(({ seconds }) => seconds >= 1)
  .sort((a, b) => (a.path < b.path ? -1 : 1))
  .map(({ path, seconds }) => [path, Math.round(seconds * 10) / 10]);
writeFileSync(new URL("./times.json", import.meta.url), `${JSON.stringify(Object.fromEntries(times), null, 2)}\n`);
