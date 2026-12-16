#!/bin/sh
# Healthy when Chromium runs and the viewer answers, asking for its password.
set -eu
pgrep -u 10002 -x chromium >/dev/null
python3 - <<'EOF'
import sys, urllib.error, urllib.request
try:
    urllib.request.urlopen("http://127.0.0.1:6080/", timeout=5)
except urllib.error.HTTPError as e:
    sys.exit(0 if e.code == 401 else 1)
sys.exit(1)
EOF
