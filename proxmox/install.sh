#!/usr/bin/env bash
set -euo pipefail

# =========================================================
# Proxmox Host Plane Installer (C1)
#
# Idempotent installer for the dual-plane boot orchestrator on the
# physical Proxmox VE host. Deploys:
#   - vm-boot-menu.sh             -> /usr/local/bin/vm-boot-menu.sh
#   - vm-boot-menu.json           -> /usr/local/bin/vm-boot-menu.json (only if absent)
#   - vm-boot-menu.service        -> /etc/systemd/system/  (boot menu trigger, C2)
#   - vm-boot-sync.service/.timer -> /etc/systemd/system/  (catalog Push-Sync, A4)
#   - pin-smt-1to1.sh             -> snippet storage       (SMT QEMU hookscript)
#
# Safe to re-run. `--uninstall` reverses it and preserves the JSON config
# unless `--purge-config` is given. No secrets are read or written here.
# =========================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# --- Source assets (repo reference layout) -----------------
BOOT_SCRIPT_SRC="${SCRIPT_DIR}/vm-boot-menu.sh"
BOOT_CONFIG_SRC="${SCRIPT_DIR}/vm-boot-menu.json.example"
HOOKSCRIPT_SRC="${SCRIPT_DIR}/pin-smt-1to1.sh"
MENU_SERVICE_SRC="${SCRIPT_DIR}/vm-boot-menu.service"
SYNC_SERVICE_SRC="${SCRIPT_DIR}/vm-boot-sync.service"
SYNC_TIMER_SRC="${SCRIPT_DIR}/vm-boot-sync.timer"

# --- Target paths (single source of truth) -----------------
BIN_DIR="/usr/local/bin"
SYSTEMD_DIR="/etc/systemd/system"
BOOT_SCRIPT="${BIN_DIR}/vm-boot-menu.sh"
BOOT_CONFIG="${BIN_DIR}/vm-boot-menu.json"
MENU_SERVICE="${SYSTEMD_DIR}/vm-boot-menu.service"
SYNC_SERVICE="${SYSTEMD_DIR}/vm-boot-sync.service"
SYNC_TIMER="${SYSTEMD_DIR}/vm-boot-sync.timer"
STORAGE_CFG="/etc/pve/storage.cfg"
HOOKSCRIPT_DST=""

# --- Flags -------------------------------------------------
DRY_RUN=0
NO_SYNC=0
NO_SMT=0
UNINSTALL=0
PURGE_CONFIG=0
ENABLE_MENU=0
CONFIG_SRC=""
SNIPPETS_DIR=""

err() { printf '[install] ERRORE: %s\n' "$1" >&2; }
warn() { printf '[install] AVVISO: %s\n' "$1"; }
info() { printf '[install] %s\n' "$1"; }

usage() {
    cat <<USAGE
Uso: $(basename "$0") [opzioni]

Installer idempotente del piano host Proxmox (boot orchestrator + unit systemd + hookscript SMT).

Opzioni:
  --dry-run          Mostra il piano senza eseguire alcuna mutazione.
  --config <file>    Sorgente JSON alternativa (default: vm-boot-menu.json.example).
  --snippets-dir <p> Directory snippet dove installare pin-smt-1to1.sh
                     (default: rilevata dal settings.hookscript della config).
  --no-smt           Non installare il hookscript QEMU pin-smt-1to1.sh.
  --no-sync          Non eseguire il Push-Sync iniziale (--sync) dopo l'installazione.
  --enable-menu      Abilita vm-boot-menu.service al boot (ATTENZIONE: conflitto con getty@tty1).
  --uninstall        Rimuove unit systemd e script installati.
  --purge-config     Con --uninstall: rimuove anche /usr/local/bin/vm-boot-menu.json.
  -h, --help         Mostra questo aiuto.
USAGE
}

# --- Argument parsing --------------------------------------
while [ $# -gt 0 ]; do
    case "$1" in
        --dry-run)       DRY_RUN=1; shift ;;
        --no-sync)       NO_SYNC=1; shift ;;
        --no-smt)        NO_SMT=1; shift ;;
        --uninstall)     UNINSTALL=1; shift ;;
        --purge-config)  PURGE_CONFIG=1; shift ;;
        --enable-menu)   ENABLE_MENU=1; shift ;;
        --config)
            if [ $# -lt 2 ] || [ -z "${2:-}" ]; then err "Percorso file mancante dopo --config."; exit 1; fi
            CONFIG_SRC="$2"; shift 2 ;;
        --snippets-dir)
            if [ $# -lt 2 ] || [ -z "${2:-}" ]; then err "Percorso mancante dopo --snippets-dir."; exit 1; fi
            SNIPPETS_DIR="$2"; shift 2 ;;
        -h|--help)       usage; exit 0 ;;
        *)               err "Opzione sconosciuta: '$1'."; usage >&2; exit 1 ;;
    esac
done

# run_cmd honours --dry-run: every mutating command flows through it.
run_cmd() {
    if [ "$DRY_RUN" -eq 1 ]; then
        info "[DRY-RUN] $*"
    else
        "$@"
    fi
}

# install_file <src> <dst> <mode> — idempotent copy with parent-dir creation.
install_file() {
    local src="$1" dst="$2" mode="$3"
    if [ ! -f "$src" ]; then
        err "Sorgente mancante: $src"
        return 1
    fi
    run_cmd install -D -m "$mode" "$src" "$dst"
    info "Installato ${dst} (${mode})"
}

# install_config — copies the JSON template only when the target is absent,
# so a real production config is never overwritten on re-runs.
install_config() {
    if [ -f "$BOOT_CONFIG" ]; then
        warn "Config già presente, non sovrascritta: ${BOOT_CONFIG}"
        return 0
    fi
    local src="${CONFIG_SRC:-$BOOT_CONFIG_SRC}"
    if [ ! -f "$src" ]; then
        err "Sorgente config mancante: $src"
        return 1
    fi
    run_cmd install -D -m 0640 "$src" "$BOOT_CONFIG"
    warn "Config creata da template in ${BOOT_CONFIG} — inserisci i valori reali (webapp_host, sync token, hookscript)."
}

# install_units — deploys the three systemd units and reloads the daemon.
# The boot menu trigger is enabled only with --enable-menu (getty conflict).
install_units() {
    install_file "$MENU_SERVICE_SRC" "$MENU_SERVICE" 0644
    install_file "$SYNC_SERVICE_SRC" "$SYNC_SERVICE" 0644
    install_file "$SYNC_TIMER_SRC" "$SYNC_TIMER" 0644
    run_cmd systemctl daemon-reload
    if [ "$ENABLE_MENU" -eq 1 ]; then
        warn "vm-boot-menu.service abilitato: confligge con getty@tty1 (prompt di login). Maskla getty se serve."
        run_cmd systemctl enable --now vm-boot-menu.service
    fi
    run_cmd systemctl enable --now vm-boot-sync.timer
}

# resolve_snippets_dir — prints the snippet directory for the SMT hookscript.
# Priority: explicit --snippets-dir, else derive the storage path from the
# settings.hookscript value ("<storage>:snippets/<file>") via storage.cfg.
# Returns 1 when it cannot be determined.
resolve_snippets_dir() {
    if [ -n "$SNIPPETS_DIR" ]; then
        printf '%s' "$SNIPPETS_DIR"
        return 0
    fi
    local cfg="$BOOT_CONFIG"
    [ -f "$cfg" ] || cfg="${CONFIG_SRC:-$BOOT_CONFIG_SRC}"
    local hook storage spath
    hook="$(jq -r '.settings.hookscript // ""' "$cfg" 2>/dev/null || echo "")"
    if [[ "$hook" == *":snippets/"* ]]; then
        storage="${hook%%:*}"
        # storage.cfg lines are "<type>: <id>" with indented options; match the
        # storage id on either side of the colon so the parser stays robust.
        spath="$(awk -v s="$storage" '
            /^[A-Za-z0-9_-]+:/ {
                before=$0; sub(/:.*$/, "", before);
                after=$0;  sub(/^[A-Za-z0-9_-]+:[ \t]*/, "", after);
                found = (before == s || after == s) ? 1 : 0
            }
            found && /^[[:space:]]+path[[:space:]]/ {
                sub(/^[[:space:]]*path[[:space:]]*/, ""); print; exit
            }
        ' "$STORAGE_CFG" 2>/dev/null || echo "")"
        if [ -n "$spath" ]; then
            printf '%s' "${spath%/}/snippets"
            return 0
        fi
    fi
    return 1
}

# install_hookscript — places pin-smt-1to1.sh in the snippet storage so the
# settings.hookscript reference resolves. Skipped with --no-smt or when the
# snippet directory cannot be determined (non-fatal).
install_hookscript() {
    if [ "$NO_SMT" -eq 1 ]; then
        info "Hookscript SMT saltato (--no-smt)."
        return 0
    fi
    local dir
    if ! dir="$(resolve_snippets_dir)"; then
        warn "Directory snippet non determinata: hookscript SMT non installato. Usa --snippets-dir <path> per forzare."
        return 0
    fi
    HOOKSCRIPT_DST="${dir%/}/$(basename "$HOOKSCRIPT_SRC")"
    install_file "$HOOKSCRIPT_SRC" "$HOOKSCRIPT_DST" 0755
}

# do_install — full installation sequence.
do_install() {
    if [ "$(id -u)" -ne 0 ] && [ "$DRY_RUN" -eq 0 ]; then
        err "Richiedi root per installare in ${BIN_DIR} e ${SYSTEMD_DIR}."
        return 1
    fi
    info "=== Installazione piano host Proxmox ==="
    install_file "$BOOT_SCRIPT_SRC" "$BOOT_SCRIPT" 0755
    install_config
    install_units
    install_hookscript
    if [ "$NO_SYNC" -eq 0 ] && [ -x "$BOOT_SCRIPT" ]; then
        info "Push-Sync iniziale del catalogo..."
        run_cmd "$BOOT_SCRIPT" --sync || warn "Push-Sync iniziale non riuscito (la Web App potrebbe non essere raggiungibile)."
    fi
    info "=== Installazione completata ==="
}

# do_uninstall — reverses the installation. The JSON config is preserved
# unless --purge-config is given (it holds user data).
do_uninstall() {
    if [ "$(id -u)" -ne 0 ] && [ "$DRY_RUN" -eq 0 ]; then
        err "Richiedi root per rimuovere unit e script di sistema."
        return 1
    fi
    info "=== Disinstallazione piano host Proxmox ==="
    run_cmd systemctl disable --now vm-boot-sync.timer 2>/dev/null || true
    run_cmd systemctl disable --now vm-boot-menu.service 2>/dev/null || true
    local u
    for u in "$MENU_SERVICE" "$SYNC_SERVICE" "$SYNC_TIMER"; do
        if [ -f "$u" ]; then run_cmd rm -f "$u"; info "Rimossa ${u}"; fi
    done
    run_cmd systemctl daemon-reload
    if [ -f "$BOOT_SCRIPT" ]; then run_cmd rm -f "$BOOT_SCRIPT"; info "Rimosso ${BOOT_SCRIPT}"; fi
    if [ -n "$HOOKSCRIPT_DST" ] && [ -f "$HOOKSCRIPT_DST" ]; then
        run_cmd rm -f "$HOOKSCRIPT_DST"; info "Rimosso ${HOOKSCRIPT_DST}"
    fi
    if [ "$PURGE_CONFIG" -eq 1 ]; then
        if [ -f "$BOOT_CONFIG" ]; then run_cmd rm -f "$BOOT_CONFIG"; info "Rimossa config ${BOOT_CONFIG}"; fi
    else
        warn "Config preservata: ${BOOT_CONFIG} (usa --purge-config per rimuoverla)."
    fi
    info "=== Disinstallazione completata ==="
}

# --- Main dispatch -----------------------------------------
if [ "$UNINSTALL" -eq 1 ]; then
    do_uninstall
else
    do_install
fi