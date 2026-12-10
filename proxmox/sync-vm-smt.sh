#!/usr/bin/env bash
set -euo pipefail

HOOK="local-btrfs:snippets/pin-smt-1to1.sh"

sync_one() {
  local vmid="$1"
  local conf="/etc/pve/qemu-server/${vmid}.conf"
  [ -f "$conf" ] || { echo "[ERR] VM ${vmid} non trovata"; return 1; }

  local cores sockets total phys threads smp_arg cur_args clean_args new_args
  cores="$(awk -F': ' '/^\[/{exit} /^cores:/ {print $2; exit}' "$conf" | tr -d '[:space:]')"
  sockets="$(awk -F': ' '/^\[/{exit} /^sockets:/ {print $2; exit}' "$conf" | tr -d '[:space:]')"
  cores="${cores:-1}"
  sockets="${sockets:-1}"
  total=$((cores * sockets))

  if [ "$total" -ge 2 ] && [ $((total % 2)) -eq 0 ]; then
    phys=$((total / 2))
    threads=2
  else
    phys="$total"
    threads=1
  fi
  smp_arg="-smp ${total},sockets=1,cores=${phys},threads=${threads},maxcpus=${total}"

  cur_args="$(awk '/^\[/{exit} /^args:[[:space:]]*/{sub(/^args:[[:space:]]*/, ""); print; exit}' "$conf")"
  clean_args="$(printf '%s' "$cur_args" | sed -E 's/(^|[[:space:]])-smp[[:space:]]+[^[:space:]]+//g; s/^[[:space:]]+//; s/[[:space:]]+$//')"
  new_args="${clean_args:+${clean_args} }${smp_arg}"

  qm set "$vmid" --args "$new_args" --hookscript "$HOOK" >/dev/null
  echo "[OK] VM ${vmid}: ${phys}C/${threads}T (${total} vCPU) | args=${new_args}"
}

if [ "${1:-}" = "--all" ]; then
  for id in $(qm list | awk 'NR>1 {print $1}'); do
    sync_one "$id"
  done
elif [ -n "${1:-}" ]; then
  for id in "$@"; do
    sync_one "$id"
  done
else
  echo "Uso: $(basename "$0") <VMID...> | --all"
  exit 1
fi
