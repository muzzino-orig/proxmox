#!/usr/bin/env bash
set -euo pipefail

VMID="${1:-}"
PHASE="${2:-}"
CONF="/etc/pve/qemu-server/${VMID}.conf"

[ -f "$CONF" ] || exit 0

case "$PHASE" in
  pre-start)
    CORES="$(awk -F': ' '/^\[/{exit} /^cores:/ {print $2; exit}' "$CONF" | tr -d '[:space:]')"
    SOCKETS="$(awk -F': ' '/^\[/{exit} /^sockets:/ {print $2; exit}' "$CONF" | tr -d '[:space:]')"
    CORES="${CORES:-1}"
    SOCKETS="${SOCKETS:-1}"
    TOTAL=$((CORES * SOCKETS))

    ARGS="$(awk '/^\[/{exit} /^args:[[:space:]]*/ {sub(/^args:[[:space:]]*/, ""); print; exit}' "$CONF")"
    if [[ "$ARGS" =~ -smp[[:space:]]+([0-9]+) ]]; then
      SMP_N="${BASH_REMATCH[1]}"
      if [ "$SMP_N" -ne "$TOTAL" ]; then
        echo "[ERR-SMT] VM ${VMID}: cores*sockets=${TOTAL} ma args contiene '-smp ${SMP_N}'." >&2
        echo "[ERR-SMT] Rimedio: riesegui un apply del profilo dal boot menu (vm-boot-menu.sh), oppure ripara '-smp' manualmente su VM ${VMID}." >&2
        logger -t vm-cpu-pin "ERRORE VM ${VMID}: mismatch cores=${TOTAL} vs -smp ${SMP_N}"
        exit 1
      fi
    fi
    exit 0
    ;;

  post-start)
    PIDFILE="/run/qemu-server/${VMID}.pid"
    [ -f "$PIDFILE" ] || exit 0
    PID="$(cat "$PIDFILE")"

    AFFINITY="$(awk -F': ' '/^\[/{exit} /^affinity:/ {print $2; exit}' "$CONF" | tr -d '[:space:]')"
    if [ -z "$AFFINITY" ]; then
      logger -t vm-cpu-pin "WARN VM ${VMID}: nessuna affinity configurata, pinning 1:1 saltato"
      exit 0
    fi

    declare -A ALLOWED=()
    IFS=',' read -ra PARTS <<< "$AFFINITY"
    for part in "${PARTS[@]}"; do
      if [[ "$part" == *-* ]]; then
        s="${part%-*}"; e="${part#*-}"
        for ((c=s; c<=e; c++)); do ALLOWED["$c"]=1; done
      else
        ALLOWED["$part"]=1
      fi
    done

    declare -A SEEN=()
    ORDERED_CPUS=()
    while read -r cpu; do
      [ -n "${SEEN[$cpu]:-}" ] && continue
      sib_file="/sys/devices/system/cpu/cpu${cpu}/topology/thread_siblings_list"
      [ -f "$sib_file" ] || continue

      pair=()
      IFS=',' read -ra sparts <<< "$(cat "$sib_file")"
      for sp in "${sparts[@]}"; do
        if [[ "$sp" == *-* ]]; then
          s="${sp%-*}"; e="${sp#*-}"
          for ((k=s; k<=e; k++)); do pair+=("$k"); done
        else
          pair+=("$sp")
        fi
      done

      for k in "${pair[@]}"; do
        if [ -n "${ALLOWED[$k]:-}" ] && [ -z "${SEEN[$k]:-}" ]; then
          ORDERED_CPUS+=("$k")
          SEEN["$k"]=1
        fi
      done
    done < <(printf '%s\n' "${!ALLOWED[@]}" | sort -n)

    EXPECTED="${#ORDERED_CPUS[@]}"
    [ "$EXPECTED" -gt 0 ] || exit 0

    for _ in $(seq 1 50); do
      FOUND=0
      for comm in "/proc/${PID}"/task/*/comm; do
        [ -f "$comm" ] || continue
        grep -qE '^CPU [0-9]+/KVM$' "$comm" 2>/dev/null && FOUND=$((FOUND + 1))
      done
      [ "$FOUND" -ge "$EXPECTED" ] && break
      sleep 0.1
    done

    PINNED=0
    for comm in "/proc/${PID}"/task/*/comm; do
      [ -f "$comm" ] || continue
      name="$(cat "$comm" 2>/dev/null || true)"
      if [[ "$name" =~ ^CPU\ ([0-9]+)/KVM$ ]]; then
        vcpu="${BASH_REMATCH[1]}"
        tid="$(basename "$(dirname "$comm")")"
        target="${ORDERED_CPUS[$vcpu]:-}"
        if [ -n "$target" ]; then
          taskset -pc "$target" "$tid" >/dev/null || true
          PINNED=$((PINNED + 1))
        fi
      fi
    done

    logger -t vm-cpu-pin "VM ${VMID}: pinning 1:1 completato (${PINNED}/${EXPECTED} vCPU, mappa: ${ORDERED_CPUS[*]})"
    ;;
esac
