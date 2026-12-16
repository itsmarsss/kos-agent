#!/bin/sh
# KOS's cloud browser, first as root: keep the browser off every private
# network but KOS's port, then become uid 10002 with no capabilities left,
# for good. NET_ADMIN, SETUID, SETGID and SETPCAP, the only capabilities the
# container is given, are used here and nowhere after.
set -eu

# The compose network this container is on: KOS is there, on 4317.
subnet="$(ip -4 route show dev eth0 scope link | awk 'NR == 1 { print $1 }')"
if [ -z "$subnet" ]; then
  echo "kos-browser: no network on eth0; refusing to start without the firewall" >&2
  exit 1
fi

iptables -F OUTPUT
iptables -A OUTPUT -o lo -j ACCEPT
iptables -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
# KOS's dashboard port alone: never its sites (4318) or anything else beside it.
iptables -A OUTPUT -p tcp -d "$subnet" --dport 4317 -j ACCEPT
# No private, shared, link-local (the cloud's metadata service), tailnet or
# multicast address: only the public internet and KOS's port above.
for net in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.168.0.0/16 198.18.0.0/15 224.0.0.0/4 240.0.0.0/4; do
  iptables -A OUTPUT -d "$net" -j REJECT
done
# IPv6 is off in this container (the compose file's sysctl); should it be on, none of it leaves.
if ip6tables -L OUTPUT >/dev/null 2>&1; then
  ip6tables -F OUTPUT
  ip6tables -A OUTPUT -o lo -j ACCEPT
  ip6tables -A OUTPUT -j REJECT
fi

exec setpriv --reuid=10002 --regid=10002 --clear-groups --inh-caps=-all --bounding-set=-all --no-new-privs \
  -- /usr/bin/tini -s -- /usr/local/bin/kos-browser-start
