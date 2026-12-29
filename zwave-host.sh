#!/usr/bin/env bash
# Also installed as a root-owned, fixed systemd action when deferred setup is selected.
set -euo pipefail

zui_check() {
  local existing ports
  existing=$("${DOCKER[@]}" ps -a --format '{{.Names}} {{.Image}}') || return 1
  if grep -Eiq 'z-?wave[-_]?js|zwave2mqtt' <<<"$existing"; then
    echo "Z-Wave JS gefunden (auch gestoppte Container zählen). Keine zweite Installation."
    return 1
  fi
  if command -v systemctl >/dev/null && systemctl is-active --quiet zwave-js-ui.service; then
    echo "Z-Wave JS UI läuft bereits als Dienst."
    return 1
  fi
  command -v ss >/dev/null || { echo "Portprüfung erfordert iproute2."; return 1; }
  ports=$(ss -H -ltn '( sport = :8091 or sport = :3000 )') || return 1
  [[ -z $ports ]] || { echo "TCP 8091 oder 3000 ist belegt. Keine zweite Z-Wave-Instanz."; return 1; }
}

zui_install() {
  local stick=$1 ip=$2 real
  [[ $stick =~ ^/dev/serial/by-id/[A-Za-z0-9._:+-]+$ && $ip =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)[0-9.]+$ ]] || return 1
  real=$(readlink -f "$stick") || return 1
  [[ -c $real && $real =~ ^/dev/tty(USB|ACM)[0-9]+$ ]] || { echo "USB-Stick fehlt."; return 1; }
  zui_check || return 1
  if command -v fuser >/dev/null && fuser -s "$real"; then echo "USB-Stick ist in Benutzung."; return 1; fi
  "${DOCKER[@]}" run -d --name zwave-js-ui --restart unless-stopped \
    --security-opt no-new-privileges --device "$stick:/dev/zwave" \
    -v vhih-zwave-store:/usr/src/app/store -p "$ip:8091:8091" -p "$ip:3000:3000" \
    ghcr.io/zwave-js/zwave-js-ui:11.28.1 || return 1
  echo "Z-Wave JS UI: http://$ip:8091/ · Stick /dev/zwave auswählen, WS Server auf 3000 aktivieren."
}

# Only the preselected serial device and host address are accepted. No file
# from the web application is interpreted, executed or sourced by systemd.
if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  DOCKER=(/usr/bin/docker)
  zui_install "$1" "$2"
fi
