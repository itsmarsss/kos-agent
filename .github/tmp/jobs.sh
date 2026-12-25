#!/bin/bash
# What each temporary job runs.
S=packages/harness/src; U=packages/ui/src; X=packages/browser-extension/src; B="node .github/tmp/bench.mjs"
rc=0; r() { "$@" || rc=1; }
case $1 in
  new-fast)
    r $B new-setup 3 scripts/vm/setup.test.mjs
    r $B new-update 3 scripts/vm/update.test.mjs scripts/vm/updateimages.test.mjs
    r $B new-page 3 packages/browser/src/page.test.ts
    r $B new-vault 3 $S/secrets/vault.test.ts $S/secrets/routes.test.ts
    r $B new-toolsbrowser 3 $S/tools/browser.test.ts ;;
  new-chrome)
    r $B new-artifactcheck 3 $S/systems/artifactcheck.chrome.test.ts $S/systems/artifactcheckscripts.chrome.test.ts $S/systems/artifactcheckruntimes.chrome.test.ts
    r $B new-uiartifact 3 $U/widgets/artifact.chrome.test.ts
    r $B new-extension 3 $X/extension.chrome.test.ts $X/extensionhanded.chrome.test.ts $X/extensionpanel.chrome.test.ts
    r $B new-export 3 $S/systems/artifactexport.chrome.test.ts $S/systems/artifactexportslow.chrome.test.ts ;;
  base-check) r $B base-artifactcheck 3 $S/systems/artifactcheck.chrome.test.ts ;;
  base-ui)
    r $B base-uiartifact 3 $U/widgets/artifact.chrome.test.ts
    r $B base-setup 3 scripts/vm/setup.test.mjs ;;
  base-rest)
    r $B base-extension 3 $X/extension.chrome.test.ts
    r $B base-export 3 $S/systems/artifactexport.chrome.test.ts
    r $B base-update 3 scripts/vm/update.test.mjs
    r $B base-page 3 packages/browser/src/page.test.ts
    r $B base-vault 3 $S/secrets/vault.test.ts $S/secrets/routes.test.ts
    r $B base-toolsbrowser 3 $S/tools/browser.test.ts ;;
  base-iso)
    # main's own side panel tests, run without the forty seconds of tests before them
    for i in 1 2 3; do pnpm exec vitest run $X/extension.chrome.test.ts -t "carries a side panel|talks to KOS in the side panel|never waits forever" --reporter=json --outputFile=/tmp/o.json >/dev/null 2>&1
      node -e 'for (const t of JSON.parse(require("fs").readFileSync("/tmp/o.json")).testResults[0].assertionResults) if (t.status==="passed"||t.status==="failed") console.log("iso main panel tests only: "+t.status+" "+t.title.slice(0,60)+" "+(t.failureMessages[0]||"").split("\n")[0].slice(0,330))'; done
    SHUFFLE_ONLY=1 node .github/tmp/iso.mjs $X/extension.chrome.test.ts $S/systems/artifactcheck.chrome.test.ts $S/systems/artifactexport.chrome.test.ts
    NAMES="open anchorBlank top anchorTop parent history speculation" bash .github/tmp/open.sh 0 1 ;;
  open-rest) NAMES="open anchorBlank top anchorTop parent history speculation" bash .github/tmp/open.sh 0 1 ;;
  iso-check) r node .github/tmp/iso.mjs $S/systems/artifactcheck.chrome.test.ts $S/systems/artifactcheckscripts.chrome.test.ts $S/systems/artifactcheckruntimes.chrome.test.ts $S/systems/artifactexport.chrome.test.ts $S/systems/artifactexportslow.chrome.test.ts ;;
  iso-ext) r node .github/tmp/iso.mjs $X/extension.chrome.test.ts $X/extensionhanded.chrome.test.ts $X/extensionpanel.chrome.test.ts $U/widgets/artifact.chrome.test.ts ;;
  iso-fast) r node .github/tmp/iso.mjs packages/browser/src/page.test.ts $S/secrets/vault.test.ts $S/secrets/routes.test.ts $S/tools/browser.test.ts scripts/vm/setup.test.mjs scripts/vm/update.test.mjs scripts/vm/updateimages.test.mjs ;;
  breaks-*) r python3 .github/tmp/breaks.py ${1#breaks-} ;;
  base-uimem) r $B base-uiartifact-mem 3 $U/widgets/artifact.chrome.test.ts ;;
  new-uimem) for n in 3 4 6; do sed -i "s/^const LANES = [0-9]*/const LANES = $n/" $U/widgets/artifact.chrome.test.ts; r $B new-uiartifact-lanes$n 3 $U/widgets/artifact.chrome.test.ts; done ;;
  voice-*|base-voice*)
    # Other work on the machine, so what depends on timing shows.
    for i in 1 2 3; do node -e 'for (;;) { const t = Date.now(); while (Date.now() - t < 300); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.random() * 300); }' & done
    bash .github/tmp/voice.sh 40; kill $(jobs -p) ;;
  base-again)
    NAMES="history speculation" WIDES="0 2" bash .github/tmp/open.sh 0 1
    python3 .github/tmp/breaks.py redirect
    r $B base-setup 3 scripts/vm/setup.test.mjs
    r $B base-update 3 scripts/vm/update.test.mjs ;;
  new-again)
    r $B new-setup 3 scripts/vm/setup.test.mjs
    r $B new-update 3 scripts/vm/update.test.mjs scripts/vm/updateimages.test.mjs
    r $B new-page 3 packages/browser/src/page.test.ts
    r $B new-vault 3 $S/secrets/vault.test.ts $S/secrets/routes.test.ts
    r $B new-toolsbrowser 3 $S/tools/browser.test.ts ;;
  parity)
    cp .github/tmp/artifactcheckparity.chrome.test.ts $S/systems/
    r pnpm exec vitest run $S/systems/artifactcheckparity.chrome.test.ts ;;
  open-*) bash .github/tmp/open.sh ${1#open-} 3 ;;
esac
exit $rc
