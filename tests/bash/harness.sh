#!/usr/bin/env bash
# Unit harness for bash functions extracted from proxmox/vm-boot-menu.sh.
#
# Each case runs in its own subprocess with stubbed curl/sleep/execute_profile
# so the boot-report dispatch (A3) and the State-Pull retry (A1) can be
# verified without a live Web App, root privileges or real hardware.
# Usage: bash harness.sh <case-name>   (exit 0 = PASS, non-zero = FAIL)
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$ROOT/proxmox/vm-boot-menu.sh"
CURL_LOG="$(mktemp)"
trap 'rm -f "$CURL_LOG"' EXIT

# Harness-level default so extracted functions that reference $CONFIG_FILE in
# warning messages stay safe under `set -u` (sanitized placeholder, never asserted).
CONFIG_FILE="vm-boot-menu.json"

CASE_NAME="${1:-}"

fail() {
    echo "FAIL [$CASE_NAME]: $1"
    exit 1
}

assert_contains() {
    grep -qF -- "$1" <<< "$2" || fail "output did not contain: $1"
}

# Extracts a top-level bash function (from its signature line to the first
# column-0 closing brace) from the reference script.
extract_fn() {
    awk -v fn="$1" '
        $0 == fn "() {" { found = 1 }
        found { print }
        found && $0 == "}" { exit }
    ' "$SCRIPT"
}

# --- Stubs ---------------------------------------------------------------
warn() { echo "WARN: $1 $2"; }
sleep() { return 0; }  # no-op backoff keeps retry tests instant
curl() {
    echo "CURL_CALL: $*" >> "$CURL_LOG"
    printf '%s\n%s\n' "${CURL_BODY-}" "${CURL_CODE:-200}"
    return "${CURL_RC:-0}"
}
execute_profile() { echo "EXECUTE: $1"; return "${EXEC_RC:-0}"; }
invia_boot_report() { echo "REPORT: $1 $2 $3"; return 0; }

case "$CASE_NAME" in
  report-no-host)
    WEBAPP_HOST=""
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    eval "$(extract_fn invia_boot_report)"
    invia_boot_report "3" "executed" "remote" "detail" || fail "must return 0"
    [ ! -s "$CURL_LOG" ] || fail "curl must not be called without webapp_host"
    ;;

  report-no-token)
    WEBAPP_HOST="192.0.2.10"
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN=""
    eval "$(extract_fn invia_boot_report)"
    invia_boot_report "3" "executed" "remote" "detail" || fail "must return 0"
    [ ! -s "$CURL_LOG" ] || fail "curl must not be called without sync token"
    ;;

  report-ok)
    WEBAPP_HOST="192.0.2.10"
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    eval "$(extract_fn invia_boot_report)"
    invia_boot_report "3" "executed" "remote" "remote state-pull profile" || fail "must return 0"
    [ -s "$CURL_LOG" ] || fail "curl must be called"
    call="$(cat "$CURL_LOG")"
    assert_contains "/api/proxmox/boot-report" "$call"
    assert_contains '"profileId":"3"' "$call"
    assert_contains '"outcome":"executed"' "$call"
    assert_contains '"source":"remote"' "$call"
    assert_contains "Bearer test-token" "$call"
    ;;

  report-sanitize)
    WEBAPP_HOST="192.0.2.10"
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    eval "$(extract_fn invia_boot_report)"
    invia_boot_report 'bad"id x' "executed" "cli" "detail" || fail "must return 0"
    call="$(cat "$CURL_LOG")"
    assert_contains '"profileId":"badidx"' "$call"
    ;;

  report-curl-fail)
    WEBAPP_HOST="192.0.2.10"
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    CURL_RC=1
    eval "$(extract_fn invia_boot_report)"
    out="$(invia_boot_report "3" "failed" "remote" "detail")" || fail "must never fail the boot flow"
    assert_contains "W-NET-01" "$out"
    ;;

  pull-no-host)
    WEBAPP_HOST=""
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    WEBAPP_ENDPOINT="/api/proxmox/boot-profile?consume=true"
    eval "$(extract_fn controlla_profilo_remoto)"
    out="$(controlla_profilo_remoto)" || fail "must return 0"
    assert_contains "Web App non configurata" "$out"
    ;;

  pull-empty-body)
    WEBAPP_HOST="192.0.2.10"
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    WEBAPP_ENDPOINT="/api/proxmox/boot-profile?consume=true"
    CURL_BODY=""
    CURL_CODE=200
    declare -A PROFILE_EXISTS
    PROFILE_EXISTS[3]=1
    eval "$(extract_fn controlla_profilo_remoto)"
    out="$(controlla_profilo_remoto)" || fail "must return 0"
    assert_contains "Nessun profilo remoto prenotato" "$out"
    ;;

  pull-retry-exhausted)
    WEBAPP_HOST="192.0.2.10"
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    WEBAPP_ENDPOINT="/api/proxmox/boot-profile?consume=true"
    CURL_RC=7  # curl: couldn't connect
    eval "$(extract_fn controlla_profilo_remoto)"
    out="$(controlla_profilo_remoto)" || fail "must return 0"
    assert_contains "tentativo 1/4" "$out"
    assert_contains "tentativo 4/4" "$out"
    assert_contains "non raggiungibile dopo 4 tentativi" "$out"
    ;;

  pull-remote-profile)
    WEBAPP_HOST="192.0.2.10"
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    WEBAPP_ENDPOINT="/api/proxmox/boot-profile?consume=true"
    CURL_BODY='{"profile":"3"}'
    CURL_CODE=200
    declare -A PROFILE_EXISTS
    PROFILE_EXISTS[3]=1
    eval "$(extract_fn controlla_profilo_remoto)"
    # The real function calls `exit 0` after a successful remote run, so the
    # harness exits here; the EXECUTE/REPORT markers prove the chain ran.
    controlla_profilo_remoto
    fail "should have exited after successful remote profile execution"
    ;;

  pull-invalid-json)
    WEBAPP_HOST="192.0.2.10"
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    WEBAPP_ENDPOINT="/api/proxmox/boot-profile?consume=true"
    CURL_BODY="not-json"
    CURL_CODE=200
    declare -A PROFILE_EXISTS
    PROFILE_EXISTS[3]=1
    eval "$(extract_fn controlla_profilo_remoto)"
    out="$(controlla_profilo_remoto)" || fail "must return 0"
    assert_contains "E-NET-02" "$out"
    ;;

  pull-profile-unknown)
    WEBAPP_HOST="192.0.2.10"
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    WEBAPP_ENDPOINT="/api/proxmox/boot-profile?consume=true"
    CURL_BODY='{"profile":"99"}'
    CURL_CODE=200
    declare -A PROFILE_EXISTS
    PROFILE_EXISTS[3]=1
    eval "$(extract_fn controlla_profilo_remoto)"
    out="$(controlla_profilo_remoto)" || fail "must return 0"
    assert_contains "E-NET-03" "$out"
    ;;

  pull-execute-fail)
    WEBAPP_HOST="192.0.2.10"
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    WEBAPP_ENDPOINT="/api/proxmox/boot-profile?consume=true"
    CURL_BODY='{"profile":"3"}'
    CURL_CODE=200
    EXEC_RC=1
    declare -A PROFILE_EXISTS
    PROFILE_EXISTS[3]=1
    eval "$(extract_fn controlla_profilo_remoto)"
    out="$(controlla_profilo_remoto)" || fail "must return 0"
    # Echo the captured output so the E-EXEC-01 / REPORT markers are visible
    # to the vitest wrapper (which asserts on the harness stdout).
    printf '%s\n' "$out"
    assert_contains "E-EXEC-01" "$out"
    assert_contains "REPORT: 3 failed remote" "$out"
    ;;

  pull-http-500-retry)
    WEBAPP_HOST="192.0.2.10"
    WEBAPP_PORT="3008"
    WEBAPP_SYNC_TOKEN="test-token"
    WEBAPP_ENDPOINT="/api/proxmox/boot-profile?consume=true"
    CURL_BODY=""
    CURL_CODE=500
    eval "$(extract_fn controlla_profilo_remoto)"
    out="$(controlla_profilo_remoto)" || fail "must return 0"
    assert_contains "HTTP 500" "$out"
    assert_contains "tentativo 4/4" "$out"
    assert_contains "non raggiungibile dopo 4 tentativi" "$out"
    ;;

  *)
    echo "Unknown case: $CASE_NAME"
    exit 2
    ;;
esac

echo "PASS: $CASE_NAME"