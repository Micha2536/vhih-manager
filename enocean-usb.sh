# Only pass through a single stable USB identity. Never probe generic UARTs.
enocean_usb() {
  local chosen=${ENOCEAN_DEVICE:-$(setting ENOCEAN_DEVICE .env)} path real
  local -a matches=()
  sed -i -E '/^ENOCEAN_(PORT|GID|DEVICE)=/d;s/:compose\.enocean\.yaml$//;/^COMPOSE_FILE=compose\.yaml$/d' "$candidate"
  if [[ $chosen == off ]]; then
    echo ENOCEAN_DEVICE=off >> "$candidate"
    return
  fi
  if [[ -z $chosen || $chosen == auto ]]; then
    for path in /dev/serial/by-id/*; do
      [[ -c $path ]] || continue
      case "${path,,}" in
        *enocean*|*usb300*|*usb310*) matches+=("$path");;
      esac
    done
    if (( ${#matches[@]} != 1 )); then
      echo 'EnOcean nicht eindeutig erkannt. Bei Bedarf ENOCEAN_DEVICE=/dev/serial/by-id/... bash install.sh verwenden.'
      return
    fi
    chosen=${matches[0]}
  fi
  [[ $chosen =~ ^/dev/serial/by-id/[A-Za-z0-9._+-]+$ ]] || fail 'EnOcean benötigt einen stabilen Pfad unter /dev/serial/by-id/.'
  echo "ENOCEAN_DEVICE=$chosen" >> "$candidate"
  if [[ ! -c $chosen ]]; then
    echo "EnOcean fehlt. Nach dem Anstecken bash install.sh wiederholen ($chosen)."
    return
  fi
  if [[ -f data/zwave-prepared && $(cat data/zwave-prepared) == "$chosen" ]]; then
    fail 'Dieser Port ist für Z-Wave reserviert.'
  fi
  real=$(readlink -f "$chosen")
  [[ $real =~ ^/dev/tty(USB|ACM)[0-9]+$ ]] || fail 'EnOcean benötigt einen seriellen USB-Adapter.'
  case "${chosen,,}" in *zwave*|*z-wave*|*zigbee*) fail 'Dieser Port gehört zu einem anderen Funkstandard.';; esac
  if command -v fuser >/dev/null && fuser -s "$real" && [[ $(setting ENOCEAN_DEVICE .env) != "$chosen" ]]; then
    fail "USB-Port $real ist bereits in Benutzung."
  fi
  sed -i '/^COMPOSE_FILE=/d' "$candidate"
  printf 'COMPOSE_FILE=%s:compose.enocean.yaml\nENOCEAN_PORT=%s\nENOCEAN_GID=%s\n' "$file" "$chosen" "$(stat -Lc %g "$chosen")" >> "$candidate"
  next+=(-f compose.enocean.yaml)
  echo "EnOcean · $chosen → /dev/enocean · ESP3-Prüfung beim Start"
}
