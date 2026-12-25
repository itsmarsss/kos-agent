#!/bin/bash
# The voice test again and again ($1 times), saying what the panel and the worker held when a wait for something shown fails.
f=$(ls packages/browser-extension/src/extensionpanel.chrome.test.ts 2>/dev/null || echo packages/browser-extension/src/extension.chrome.test.ts)
python3 - "$f" <<'P'
import sys
p=sys.argv[1]; s=open(p).read()
s=s.replace('targetInfos.find((t) => t.type === "service_worker")?.targetId','targetInfos.find((t) => t.type === "service_worker" && (t as unknown as { url: string }).url.endsWith("/worker.js"))?.targetId')
a='      expect(await devtools.evaluate(panel, `!!document.querySelector(${JSON.stringify(selector)})`)).toBe(there);\n'
assert a in s
s=s.replace(a,'''      if ((await devtools.evaluate(panel, `!!document.querySelector(${JSON.stringify(selector)})`)) !== there) console.log("DUMP " + JSON.stringify({ selector, there, events: events.filter((e) => e.name !== "cdp.event").slice(-10), text: await devtools.evaluate(panel, "document.body.innerText"), log: await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "log" })`), state: await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "state" })`) }).slice(0, 9000));
'''+a)
open(p,'w').write(s)
P
bad=0
for i in $(seq 1 $1); do
  pnpm exec vitest run $f -t "carries a side panel|talks to KOS in the side panel" --reporter=json --outputFile=/tmp/o.json >/tmp/o.log 2>&1
  node -e 'for (const t of JSON.parse(require("fs").readFileSync("/tmp/o.json")).testResults[0].assertionResults) if (t.status==="passed"||t.status==="failed") t.title.startsWith("talks")&&console.log("iso voice '$i' "+t.status+" "+t.title.slice(0,40)+" "+(t.failureMessages[0]||"").split("\n").filter((l,i)=>!i||/extension\w*\.chrome/.test(l)).join(" ").slice(0,300))'
  grep -a DUMP /tmp/o.log | sed 's/^/    /' | cut -c1-9000
done
