#!/bin/bash
# Each way out opened alone: the test must go red, and name that one and no other. $1 of $2.
python3 .github/tmp/open.py
f=packages/ui/src/widgets/artifact.chrome.test.ts
names=${NAMES:-$(node -e 'const s=require("fs").readFileSync(process.argv[1],"utf8");const b=s.slice(s.indexOf("  return {",s.indexOf("function attempts")),s.indexOf("const XHTML ="));console.log([...b.matchAll(/^    (\w+): /gm)].map(m=>m[1]).join("\n"))' $f)}
echo "$(echo "$names" | wc -l) ways out"
i=0
for n in $names; do
  i=$((i+1)); [ $((i % $2)) -eq $1 ] || continue
  for wide in ${WIDES:-0 1 2}; do
    OPEN=$n WIDE=${wide#0} pnpm exec vitest run $f -t "lets no way out" --reporter=json --outputFile=/tmp/o.json >/tmp/o.log 2>&1
    node -e 'const j=JSON.parse(require("fs").readFileSync("/tmp/o.json"));const t=j.testResults[0].assertionResults.find(a=>a.fullName.includes("lets no way out"));const m=(t.failureMessages[0]||"").replace(/\u001b\[[0-9;]*m/g,"").split("\n")[0].slice(0,260);console.log(`OPEN ${process.argv[1]}${["", " (sandbox widened)", " (no sandbox, popups let)"][Number(process.argv[2]||0)]}: ${t.status} ${m}`);process.exit(t.status==="failed"?1:0)' $n "$wide" || break
  done
done
