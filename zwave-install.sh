zui_offer() {
  local ip n choice stick trigger
  local sticks=()
  for stick in /dev/serial/by-id/*; do
    [[ $stick != "$(setting ENOCEAN_DEVICE .env)" ]] || continue
    case "${stick,,}" in *enocean*|*usb300*|*usb310*) continue;; esac
    [[ -c $stick && $stick =~ ^/dev/serial/by-id/[A-Za-z0-9._:+-]+$ ]] && sticks+=("$stick")
  done
  if (( ! ${#sticks[@]} )); then
    echo "Kein serieller USB-Stick erkannt. Für Z-Wave JS UI später den Stick anschließen und bash install.sh --zwave ausführen."
    return 0
  fi
  if ! command -v ss >/dev/null; then
    confirm_change "Für die Z-Wave-Portprüfung wird iproute2 benötigt."
    as_root apt-get update
    apt_add iproute2
  fi
  zui_check || return 0
  ip=$(ip -4 route get 1.1.1.1 | awk '{for(i=1;i<NF;i++)if($i=="src"){print $(i+1);exit}}')
  if [[ ! $ip =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)[0-9.]+$ ]]; then
    echo "Keine private LAN-IP des Pi erkannt. Z-Wave-Installation übersprungen."; return 0
  fi
  echo "Z-Wave JS UI fehlt. Nur einen freien Z-Wave-Stick auswählen. UI und WS werden auf $ip (8091/3000) im Heimnetz veröffentlicht."
  printf '  %s\n' "${sticks[@]}" | nl -ba
  read -r -p "Nummer des Z-Wave-Sticks (Enter überspringt): " n || return 0
  [[ -n $n ]] || return 0
  [[ $n =~ ^[1-9][0-9]?$ ]] && (( n <= ${#sticks[@]} )) || fail "Auswahl ungültig."
  stick=${sticks[n-1]}
  read -r -p "Jetzt installieren [j], später per Panel mit systemd-Helfer [p], überspringen [Enter]: " choice || return 0
  case $choice in
    j|J|ja) zui_install "$stick" "$ip" || fail "Z-Wave-Installation fehlgeschlagen. Manager bleibt unverändert."; echo "$ip" > data/zwave-address ;;
    p|P)
      [[ -d /run/systemd/system && -x /usr/bin/docker && $PWD =~ ^/[a-zA-Z0-9_./-]+$ ]] || fail "Panel-Helfer benötigt systemd, /usr/bin/docker und einen einfachen Installationspfad."
      trigger=$PWD/data/zwave-request
      if [[ ! -e $trigger ]]; then (set -C; : > "$trigger"); fi
      [[ -f $trigger && ! -L $trigger ]] || fail "Anforderungsdatei prüfen."
      echo "Der root-eigene Helfer darf ausschließlich Z-Wave JS UI für $stick auf $ip installieren. Keine Docker-Rechte für das Panel."
      confirm_change "Systemweiten systemd-Pfadwächter für diesen Manager einrichten?"
      as_root install -D -m 755 zwave-host.sh /usr/local/libexec/vhih-zwave
      as_root tee /etc/systemd/system/vhih-zwave.service >/dev/null <<UNIT
[Unit]
Description=vHiH Z-Wave JS UI installieren
After=docker.service
[Service]
Type=oneshot
WorkingDirectory=/
ExecStart=/usr/local/libexec/vhih-zwave $stick $ip
UNIT
      as_root tee /etc/systemd/system/vhih-zwave.path >/dev/null <<UNIT
[Unit]
Description=vHiH Installationsanforderung
[Path]
PathChanged=$trigger
[Install]
WantedBy=multi-user.target
UNIT
      as_root systemctl daemon-reload
      as_root systemctl enable vhih-zwave.path
      as_root systemctl restart vhih-zwave.path
      echo "$ip" > data/zwave-address
      echo "$stick" > data/zwave-prepared
      echo "Im Manager unter Z-Wave JS UI → Geräte anlegen die Installation starten." ;;
  esac
}
