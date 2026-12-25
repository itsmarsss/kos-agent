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
    r $B new-artifactcheck 1 $S/systems/artifactcheck.chrome.test.ts $S/systems/artifactcheckscripts.chrome.test.ts $S/systems/artifactcheckruntimes.chrome.test.ts
    r $B new-uiartifact 1 $U/widgets/artifact.chrome.test.ts
    r $B new-extension 1 $X/extension.chrome.test.ts $X/extensionpanel.chrome.test.ts
    r $B new-export 1 $S/systems/artifactexport.chrome.test.ts $S/systems/artifactexportslow.chrome.test.ts ;;
  parity)
    cp .github/tmp/artifactcheckparity.chrome.test.ts $S/systems/
    r pnpm exec vitest run $S/systems/artifactcheckparity.chrome.test.ts ;;
  open-*) bash .github/tmp/open.sh ${1#open-} 3 ;;
esac
exit $rc
