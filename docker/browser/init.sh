#!/bin/sh
# KOS's cloud browser, first as root: keep the browser off every private
# address but KOS's own port, let only Docker's port publish reach the
# viewer, hand the viewer's password on, then become uid 10002 with no
# capabilities left, for good. NET_ADMIN, SETUID, SETGID and SETPCAP, the
# only capabilities the container is given, are used here and nowhere after.
set -eu

fail() {
  echo "kos-browser: $1" >&2
  exit 1
}

# KOS on the compose network, by its own address alone, looked up again at every start.
kos_ip="$(getent ahostsv4 kos | awk 'NR == 1 { print $1 }')"
[ -n "$kos_ip" ] || fail "cannot find kos on the compose network; is KOS up?"
# Docker's gateway on this network, where the port publish (docker-proxy) reaches the viewer from.
gateway="$(ip -4 route show default | awk 'NR == 1 { print $3 }')"
[ -n "$gateway" ] || fail "no default route; refusing to start without the firewall"

# Root's file on the host, mode 0400: read here as its owner and handed on as an open file, never in an argument or the environment.
password_file=/run/kos/viewer.pass
[ -r "$password_file" ] || fail "no viewer password at $password_file (KOS_BROWSER_PASSWORD_FILE on the host)"

iptables -F OUTPUT
iptables -A OUTPUT -o lo -j ACCEPT
iptables -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -A OUTPUT -p tcp -d "$kos_ip" --dport 4317 -j ACCEPT
# No private, shared, link-local (the cloud's metadata service), tailnet or
# multicast address: only the public internet and KOS's port above.
for net in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.168.0.0/16 198.18.0.0/15 224.0.0.0/4 240.0.0.0/4; do
  iptables -A OUTPUT -d "$net" -j REJECT
done

# The viewer from Docker's port publish alone, never from another container on the network.
iptables -F INPUT
iptables -A INPUT -i lo -j ACCEPT
iptables -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -A INPUT -p tcp -s "$gateway" --dport 6080 -j ACCEPT
iptables -A INPUT -j REJECT

# IPv6 is off in this container (the compose file's sysctl); should it be on, none of it goes anywhere.
if ip6tables -L OUTPUT >/dev/null 2>&1; then
  ip6tables -F OUTPUT
  ip6tables -A OUTPUT -o lo -j ACCEPT
  ip6tables -A OUTPUT -j REJECT
  ip6tables -F INPUT
  ip6tables -A INPUT -i lo -j ACCEPT
  ip6tables -A INPUT -j REJECT
fi

exec 3<"$password_file"
exec setpriv --reuid=10002 --regid=10002 --clear-groups --inh-caps=-all --bounding-set=-all --no-new-privs \
  -- /usr/bin/tini -s -- /usr/local/bin/kos-browser-start
