# breaks.py <group>: each break put in alone, the suite run, the break taken out. Every one must go red.
import json, re, subprocess, sys
H="packages/harness/src/"; B="packages/browser/src/"; X="packages/browser-extension/src/"; S="packages/shared/src/"; V="scripts/vm/"; U="packages/ui/src/"
AC=H+"systems/artifactcheck"; EX=H+"systems/artifactexport"
P=[B+"page.test.ts"]; VT=[H+"secrets/vault.test.ts"]; RT=[H+"secrets/routes.test.ts"]
G={
"again":[],
"redirect":[
 ("tools/browser: a redirect to KOS is read, the tool's own check alone gone",H+"tools/browser.ts",'if (!(await onKos(tab))) return seen;','return seen;',[H+"tools/browser.test.ts"]),
 ("tools/browser: a redirect to KOS is read, the hands' check gone",H+"tools/browser.ts",'offLimits: (url) => (reaches(url) ? KOS_PAGE_REFUSED : undefined),','offLimits: () => undefined,',[H+"tools/browser.test.ts"]),
],
"fast":[
 ("page: no longer wait while a request the action started is open",B+"page.ts",'if (at >= since) return "started";','if (at >= since) return false;',P),
 ("page: busy limit 2500 to 800",B+"page.ts",'SETTLE_BUSY_MS = 2_500','SETTLE_BUSY_MS = 800',P),
 ("page: a wait ignores a Stop",B+"page.ts",'await this.waitForOwner(signal);','void signal;',P),
 ("vault: index MAC not checked",H+"secrets/vault.ts",'if (given.length !== 32 || !timingSafeEqual(given, unb64(mac)))','if (given.length > 1e9)',VT),
 ("vault: scrypt at half the cost",H+"secrets/vault.ts",'N: 131_072','N: 65_536',VT),
 ("routes: scrypt at half the cost",H+"secrets/vault.ts",'N: 131_072','N: 65_536',RT),
 ("tools/browser: a tab on KOS is worked",H+"tools/browser.ts",'if (await onKos(tab)) throw new Error(KOS_PAGE_REFUSED);','',[H+"tools/browser.test.ts"]),
 ("tools/browser: a redirect to KOS is read",H+"tools/browser.ts",'if (!(await onKos(tab))) return seen;','return seen;',[H+"tools/browser.test.ts"]),
 ("setup: a new image that does not start is taken for one that does",V+"setup.sh",'3) BOOT=fails','3) BOOT=starts',[V+"setup.test.mjs"]),
 ("setup: the updater's boot settle gone",V+"update.sh",'KOS_UPDATE_BOOT_SETTLE:-5','KOS_UPDATE_BOOT_SETTLE:-0',[V+"setup.test.mjs"]),
 ("update: the boot settle gone",V+"update.sh",'KOS_UPDATE_BOOT_SETTLE:-5','KOS_UPDATE_BOOT_SETTLE:-0',[V+"updateimages.test.mjs"]),
 ("update: a rollback to an image KOS did not run",V+"update.sh",'[[ -n "$prev" && -n "$1" ]] || return 1','return 0',[V+"updateimages.test.mjs"]),
 ("update: a Compose file no longer held",V+"update.sh","(^|/)[^/]*compose[^/]*\\.ya?ml$|","",[V+"update.test.mjs"]),
],
"check":[
 ("still pages: contrast never reported",AC+".ts",'const need = e.large ? 3 : 4.5;','const need = 0;',[AC+".chrome.test.ts"]),
 ("still pages: overlaps not reported",AC+".ts",'for (const o of p.overlaps)','for (const o of p.overlaps.slice(0, 0))',[AC+".chrome.test.ts"]),
 ("scripts: a page that navigates away is not reported",AC+".ts",'if (r.left) add(','if (false) add(',[AC+"scripts.chrome.test.ts"]),
 ("scripts: a failed kos call is not reported",AC+".ts",'for (const b of r.bridge) add(','for (const b of r.bridge.slice(0, 0)) add(',[AC+"scripts.chrome.test.ts"]),
 ("scripts: a job's ceiling is not kept",AC+".ts",'this.options.jobMs ?? JOB_MS','JOB_MS',[AC+"scripts.chrome.test.ts"]),
 ("runtimes: a runtime script that throws","packages/ui/dist/page-lib/kos-deck.js",None,'setTimeout(()=>{throw new Error("broken deck")},200);',[AC+"runtimes.chrome.test.ts"]),
],
"export":[
 ("export: a print of a page that left its frame",EX+".ts",'if (left) throw new ExportRefusal("the artifact tried to leave its frame','if (false) throw new ExportRefusal("the artifact tried to leave its frame',[EX+".chrome.test.ts"]),
 ("export: reads not frozen in",EX+".ts",'return { answers };','return { answers: {} };',[EX+".chrome.test.ts"]),
 ("export slow: frozen with a read still out",EX+".ts",'if (quiet && state !== undefined && state.pending <= heard() && unanswered() === 0) break;','if (loadedAt !== undefined) break;',[EX+"slow.chrome.test.ts"]),
 ("extension: a hidden site is open to KOS",X+"worker.ts",'return isHidden(url, settings.hiddenSites) || isKosPage(','return isKosPage(',[X+"extension.chrome.test.ts"]),
 ("extension: KOS's own pages are open to it",X+"worker.ts",' || isKosPage(url, pairings.map((p) => p.url));',';',[X+"extension.chrome.test.ts"]),
 ("handed tab: a batch goes on once the owner took the tab",X+"worker.ts",'if (err instanceof CallError && WHOLE_BATCH.has(err.code)) throw err;','',[X+"extensionhanded.chrome.test.ts"]),
 ("extension panel: KOS is not told of an unpairing",X+"worker.ts",'if (say) link?.unpair();\n  else link?.stop();','link?.stop();',[X+"extensionpanel.chrome.test.ts"]),
 ("ui artifact: a page's own ground gets no mark",S+"artifactdoc.ts",'var now=own?"own":near','var now=near',[U+"widgets/artifact.chrome.test.ts"]),
]}
G["again"]=[b for g in G.values() for b in g if "unpairing" in b[0]] + G["redirect"]
def sh(c): return subprocess.run(c,shell=True,capture_output=True,text=True)
bad=0
for name,f,old,new,tests in G[sys.argv[1]]:
    src=open(f).read()
    if old is not None and src.count(old)<1: print("NOT APPLIED",name); bad+=1; continue
    open(f,"w").write(new+src if old is None else src.replace(old,new,1))
    if f.startswith("packages/") and "/dist/" not in f:
        b=sh("pnpm exec tsc -b")
        if f.startswith(X): b=sh("pnpm -C packages/browser-extension build")
        if b.returncode: print("  build says:",(b.stdout+b.stderr)[-400:])
    sh("rm -f /tmp/o.json"); r=sh("pnpm exec vitest run --no-file-parallelism --reporter=json --outputFile=/tmp/o.json "+" ".join(tests))
    try:
        j=json.load(open("/tmp/o.json"))
        fails=[(t["fullName"],re.sub(r"\x1b\[[0-9;]*m","",(t["failureMessages"] or [""])[0]).split("\n")[0][:170]) for x in j["testResults"] for t in x["assertionResults"] if t["status"]=="failed"]
        print(("RED " if fails else "STILL GREEN ")+name,f"{len(fails)} failed, {j['numPassedTests']} passed",flush=True)
        for a,m in fails[:4]: print("    ",a[:150],"\n        ",m,flush=True)
        bad+=not fails
    except Exception as e: print("NO RESULT",name,(r.stdout+r.stderr)[-500:]); bad+=1
    open(f,"w").write(src)
sys.exit(1 if bad else 0)
