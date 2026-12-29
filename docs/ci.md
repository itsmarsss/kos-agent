# CI

One workflow decides, `.github/workflows/ci.yml`. Its last job, `check`, means one
thing: **this tree passed**. GitHub's rules for `main` and the VM's updater
([vm.md](vm.md), Updates) read it by that name.

GitHub's protection of `main` asks for jobs by name, a list only the owner
changes (the repository's Settings, Branches): `check`, `check-macos`,
`device-ios`, `device-macos`, `docker` and `linux-jail`. A job on it that is renamed or joined into another never reports,
and no pull request can merge: the owner takes its name off the list first.
`check` alone would do. It waits for every job, runs whatever became of them,
and fails unless each did as planned; the others named add nothing to it.

## The plan

The first job, `plan` (`scripts/ci/plan.mjs`), decides what runs:

- It compares the tested tree with the last commit of `main` behind it whose
  run passed, and runs the jobs the changed files can matter to. The list is
  `scripts/ci/jobs.mjs`; `scripts/ci/jobs.test.mjs` fails when a job reads a
  file its row leaves it out of. A file no row names runs every job.
- A push to `main` whose tree passed on its pull request runs nothing again:
  `check` passes at once and the summary links the run.
- A run by hand (Actions, CI, Run workflow) of a branch is planned as its pull
  request would be, from where the branch last met `main`. It proves nothing
  for `main`.
- Every job runs each night (06:17 UTC), by hand on `main`, and whenever `.github/` or `scripts/ci/` changed, no commit of `main` is
  known to have passed, or GitHub does not answer. The badge in the README
  is the nightly run's, and GitHub mails whoever last set its schedule when
  it fails.
- When the newest full run of `main` (nightly or by hand) did not succeed,
  every job runs, on `main` and on pull requests, and nothing is taken by
  reference, until a full run passes: the next one, that one run again, or
  a push to `main` that ran every job. The VM takes no commit it failed on,
  nor one that left a job out while it stands ([vm.md](vm.md), Updates).
  A push that ran every job clears it for CI alone: the VM takes that commit,
  but one after it that leaves a job out waits for the next full run.
  While a failed run is run again, the full run before it speaks for `main`:
  until it ends, a push can leave jobs out.

`check` takes a skipped job only when the plan left it out. A job skipped
because one before it failed fails it, as does a cancelled one, a plan that
failed, or a test file that ran in no shard or in two.

A Swift suite passes by its last line, not by its exit code alone
(`scripts/ci/swiftsuite.mjs`): a test that ends the program early ends it with
0, so a log without `Test run with N tests passed`, or with no tests, fails.
KOS for Mac's runs in two programs at once on one Mac, split by one pattern
that one half takes and the other leaves out. GitHub runs five Macs at once
for the whole account, so short jobs share one: each would wait longer for a
Mac than its setup costs.

## Some tests by hand

While building, run only the tests you name, on your branch
(`.github/workflows/some.yml`), instead of a workflow made for the day:

```
gh workflow run some.yml --ref my-branch -f tests='packages/ui/src/copy.test.ts packages/shared/src' -f swift='device-macos:ComposerTests'
```

Commit on the branch first: the VM's updater judges every check run of `main`'s
newest commit, and a run on that same commit can hold an update back until
`main` moves. The run is red when a file you gave skipped half its tests or more
(those for macOS alone, say) or no test has the Swift name, and says what else
was skipped.

Beside the tests one job checks the types of every package, as the full run
does, so a wrong type in a test is told here; not when only Swift is named.

`-f phone=alignment,lostText` writes those phone checks' baselines as the
runner finds them and keeps the folder as the run's `phone-baseline` file
([phone-checks.md](phone-checks.md)).

It proves nothing for a merge: it refuses `main`, and has
no job called `check`, which is what GitHub's rules, the plan and the VM's
updater read (`scripts/ci/some.test.mjs`).

## What an earlier run must prove

A push to `main` takes a run's word only when GitHub's API says all of:

- it is a `pull_request` run of this workflow file in this repository (not a
  fork's), of the merged head, and it passed;
- the last step of its `check` is `Tree <hash> passed` with the hash of
  `main`'s own tree. That is the tree of the merge that was tested, not of
  the branch: a pull request tested on an older `main` proves nothing;
- in its latest attempt, every job `main`'s own plan asks for succeeded, each
  shard by its name;
- `.github/` and `scripts/ci/` are as on the last commit of `main` that passed.

The last commit of `main` that passed is looked for only behind the tested
one, and only among this repository's own runs on `main`. What such a run
left out was unchanged since one before it that passed, back to a full run;
the nightly run starts that chain afresh.

**How it could still be fooled.** By someone who can push a branch to this
repository, which today is the owner alone; a fork cannot. A pull request
stacked on a branch with another workflow can name its jobs as it likes and
say `Tree T passed`, and code under test shares its runner with the steps
after it. This gains them something they did not have: before, `main`'s own
workflow ran everything again after the merge, and its red stopped the VM.
Now `main`'s `check` passes on the forged word with nothing run, and nothing
in the change is held for a hand update. GitHub's record of a run does not
say which workflow text ran, so the plan cannot tell. What is left against
it: the VM holds no credential that can push, and the nightly run tests
everything with `main`'s own workflow, hours later.

A wrong row in the list can skip a job that mattered. The nightly run finds
it, and from then on every job runs until one full run passes.

## What a skipped job could miss

| Change | Left out | Could miss | Caught by |
|---|---|---|---|
| Words (`docs/*.md`, the root's and the apps' README) | everything | a test that begins to read them | `jobs.test.mjs`, nightly |
| UI, extension, kit, client, cli, computer | the Mac jobs, both jails | a jail suite that begins to use them through a path built at run time | `jobs.test.mjs` (imports and paths in strings), nightly |
| Harness, browser, shared | the Swift jobs | nothing in Swift reads them but the vectors and the wire, which run every job | nightly |
| Swift | types, lint, Chrome suites, jails, image; the Mac's jobs for iPhone code and the other way round | the image copies the sources, and could fail on a file's name or mode | nightly |
| Anything | | a runner image, a Chrome or an Xcode that changed since the last full run | nightly, which is sooner than the next change to that code |
