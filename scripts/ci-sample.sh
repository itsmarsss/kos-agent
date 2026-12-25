#!/usr/bin/env bash
# Temporary: samples a job's memory once a second into $RUNNER_TEMP/mem.tsv (seconds, used MB, biggest process MB, its name, load).
while :; do
  if [[ -r /proc/meminfo ]]; then
    used=$(awk '/^MemTotal/{t=$2}/^MemAvailable/{a=$2}END{print int((t-a)/1024)}' /proc/meminfo)
  else
    used=$(vm_stat | awk '/page size of/{p=$8}/Pages active|Pages wired|occupied by compressor/{gsub(/\./,"");n+=$NF}END{print int(n*p/1048576)}')
  fi
  top=$(ps -axo rss=,comm= | sort -rn | head -1 | awk '{r=$1;$1="";n=split($0,a,"/");print int(r/1024)"\t"a[n]}')
  printf '%s\t%s\t%s\t%s\n' "$(date +%s)" "$used" "$top" "$(uptime | sed 's/.*averages*: //')" >>"$RUNNER_TEMP/mem.tsv"
  sleep 1
done
