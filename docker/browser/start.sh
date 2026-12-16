#!/bin/bash
# KOS's cloud browser, as uid 10002: the display, the viewer, the forward to
# KOS and Chromium. If the display, the viewer or the forward stops, the
# container stops and Docker starts it again; Chromium closed from the viewer
# is opened again.
set -euo pipefail

size="${KOS_BROWSER_SIZE:-1440x900}"
if ! [[ "$size" =~ ^[0-9]{3,4}x[0-9]{3,4}$ ]]; then
  echo "kos-browser: KOS_BROWSER_SIZE is WIDTHxHEIGHT, e.g. 1440x900" >&2
  exit 1
fi

run=/tmp/kos-browser
mkdir -p -m 0700 "$run"
rm -f "$run/vnc.sock" "$run/viewer.pass" /tmp/.X1-lock /tmp/.X11-unix/X1

# The viewer's password, from the file init.sh opened as fd 3, into a file only this uid reads; never an argument or the environment.
(umask 0377 && cat <&3 >"$run/viewer.pass")
exec 3<&-
# Counted as viewerauth.py reads it: the file's text with the whitespace around it stripped.
chars="$(python3 -c 'import sys; print(len(open(sys.argv[1], encoding="utf-8").read().strip()))' "$run/viewer.pass")"
if [ "$chars" -lt 16 ]; then
  echo "kos-browser: the viewer password must be 16 characters or more" >&2
  exit 1
fi

# The display, served over VNC on a socket only this uid can open: no VNC port at all.
Xvnc :1 -geometry "$size" -depth 24 -rfbport -1 -rfbunixpath "$run/vnc.sock" -rfbunixmode 0600 \
  -SecurityTypes None -nolisten tcp -AlwaysShared -desktop "KOS cloud browser" &
display=$!

# KOS on this container's loopback, where KOS for Chrome may reach it over plain http (packages/browser-extension/src/cloud.ts).
socat TCP-LISTEN:4317,bind=127.0.0.1,fork,reuseaddr TCP:kos:4317 &
forward=$!

# noVNC, behind the viewer's password for the page and the socket both (viewerauth.py reads the file).
PYTHONPATH=/opt/kos websockify --web /usr/share/novnc --web-auth --auth-plugin viewerauth.ViewerAuth --auth-source "$run/viewer.pass" \
  --unix-target "$run/vnc.sock" 0.0.0.0:6080 >/dev/null 2>"$run/websockify.log" &
viewer=$!

for _ in $(seq 1 50); do
  [ -S /tmp/.X11-unix/X1 ] && break
  sleep 0.2
done
export DISPLAY=:1

# --no-sandbox: Chromium's sandbox needs user namespaces, which Docker's
# seccomp profile and Ubuntu's AppArmor refuse an unprivileged container. The
# container is the boundary instead (docs/security.md, The cloud browser).
width="${size%x*}"
height="${size#*x}"
browse() {
  while true; do
    chromium \
      --no-sandbox \
      --user-data-dir="$HOME/profile" \
      --load-extension=/opt/kos/extension \
      --no-first-run \
      --no-default-browser-check \
      --password-store=basic \
      --window-position=0,0 \
      --window-size="$width,$height" \
      --start-maximized \
      >/dev/null 2>>"$run/chromium.log" || true
    sleep 2
  done
}
browse &
chrome=$!

wait -n "$display" "$forward" "$viewer" "$chrome"
echo "kos-browser: a part stopped; stopping the container for Docker to start it again" >&2
exit 1
