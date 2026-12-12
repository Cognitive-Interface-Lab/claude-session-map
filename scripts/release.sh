#!/usr/bin/env bash
# Releases the session-map mod from this repo (where it is developed) to the folder Claude Code loads it from.
# Run:  scripts/release.sh           dry run: runs the checks, shows the commits the live folder would take
#       scripts/release.sh --apply   the same, then fast-forwards the live folder to this repo's master
# Env:  SESSION_MAP_LIVE  live folder (default ~/.claude/mods/session-map)
#       TSC               TypeScript compiler (default: tsc on PATH, else $DEV/node_modules/.bin/tsc)
#       .release.env      optional, in this repo, git-ignored, machine-specific: sourced first; may set TSC and SESSION_MAP_LIVE
# Why:  open sessions reload the live folder whenever it changes, so it only moves to finished, checked commits.

set -euo pipefail

usage() {
  sed -n '/^# Releases/,/^# Why:/p' "$0" | sed 's/^# \{0,1\}//' >&2
}

die() {
  printf 'release: %s\n' "$*" >&2
  exit 1
}

APPLY=0
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    *) usage; exit 2 ;;
  esac
done

# 1. DEV: the repo this script lives in.
DEV="$(cd "$(dirname "$0")/.." && pwd -P)"
# Machine-specific settings (TSC, SESSION_MAP_LIVE); never committed.
if [ -f "$DEV/.release.env" ]; then
  source "$DEV/.release.env"
fi
git -C "$DEV" rev-parse --is-inside-work-tree >/dev/null 2>&1 \
  || die "$DEV is not a git work tree; run the script from the session-map repo"
dev_branch="$(git -C "$DEV" symbolic-ref --short -q HEAD || true)"
[ "$dev_branch" = master ] \
  || die "$DEV is on '${dev_branch:-a detached HEAD}', not master; check out master first"
[ -z "$(git -C "$DEV" status --porcelain)" ] \
  || die "$DEV has uncommitted changes; commit or stash them first"

# 2. LIVE: the folder Claude Code loads the mod from. Never edited by hand.
LIVE="${SESSION_MAP_LIVE:-$HOME/.claude/mods/session-map}"
git -C "$LIVE" rev-parse --is-inside-work-tree >/dev/null 2>&1 \
  || die "live folder $LIVE is not a git work tree; set SESSION_MAP_LIVE or clone the mod there"
dev_url="$(git -C "$LIVE" remote get-url dev 2>/dev/null)" \
  || die "live folder $LIVE has no remote 'dev'; add one pointing at $DEV"
resolved_url="$(realpath -m -- "$dev_url")"
[ "$resolved_url" = "$DEV" ] \
  || die "remote 'dev' of $LIVE resolves to $resolved_url, not $DEV"
live_branch="$(git -C "$LIVE" symbolic-ref --short -q HEAD || true)"
[ "$live_branch" = master ] \
  || die "live folder $LIVE is on '${live_branch:-a detached HEAD}', not master"
[ -z "$(git -C "$LIVE" status --porcelain)" ] \
  || die "live folder $LIVE has local edits; it is never edited by hand: move them into $DEV, commit, and rerun"

# 3. Types for tsc: Claude Code writes them only into the live folder.
TYPES_LIVE="$LIVE/.claude-plugin/types"
run_typecheck=0
if [ -d "$TYPES_LIVE" ]; then
  rm -rf "$DEV/.claude-plugin/types"
  mkdir -p "$DEV/.claude-plugin"
  cp -R "$TYPES_LIVE" "$DEV/.claude-plugin/types"
  run_typecheck=1
else
  echo "warn: $TYPES_LIVE not found; typecheck skipped"
fi

if [ -z "${TSC:-}" ]; then
  if command -v tsc >/dev/null 2>&1; then
    TSC=tsc
  elif [ -e "$DEV/node_modules/.bin/tsc" ]; then
    TSC="$DEV/node_modules/.bin/tsc"
  else
    die 'no TypeScript compiler found: set TSC (e.g. in .release.env)'
  fi
fi

# 4. Checks in DEV. Stop at the first failure.
if [ "$run_typecheck" -eq 1 ]; then
  tsc_rc=0
  tsc_out="$("$TSC" -p "$DEV" 2>&1)" || tsc_rc=$?
  tsc_errors="$(printf '%s\n' "$tsc_out" | grep -c 'error TS' || true)"
  if [ "$tsc_rc" -ne 0 ] || [ "$tsc_errors" -ne 0 ]; then
    echo "FAIL typecheck ($tsc_errors errors)"
    if [ "$tsc_errors" -gt 0 ]; then
      printf '%s\n' "$tsc_out" | grep 'error TS' | head -n 20 || true
    else
      printf '%s\n' "$tsc_out" | tail -n 20 || true
    fi
    exit 1
  fi
  echo "ok   typecheck"
fi

val_rc=0
val_out="$(claude plugin validate "$DEV" 2>&1)" || val_rc=$?
if [ "$val_rc" -ne 0 ] || [[ "$val_out" != *"✔ Validation passed"* ]]; then
  echo "FAIL validate"
  printf '%s\n' "$val_out" | grep -E '✘|error' | head -n 20 || true
  exit 1
fi
echo "ok   validate"

test_rc=0
test_out="$(claude plugin test "$DEV" 2>&1)" || test_rc=$?
passed="$(printf '%s\n' "$test_out" | grep -E '[0-9]+ pass' | tail -n 1 | grep -oE '[0-9]+' | head -n 1 || true)"
failed="$(printf '%s\n' "$test_out" | grep -E '[0-9]+ fail' | tail -n 1 | grep -oE '[0-9]+' | head -n 1 || true)"
if [ -z "$passed" ] || [ -z "$failed" ]; then
  echo "FAIL tests (no '<N> pass' and '<M> fail' summary in claude plugin test output)"
  exit 1
fi
if [ "$test_rc" -ne 0 ] || [ "$failed" -ne 0 ] || [ "$passed" -eq 0 ]; then
  echo "FAIL tests ($failed fail, $passed pass)"
  printf '%s\n' "$test_out" | grep -F '(fail)' | head -n 20 || true
  exit 1
fi
echo "ok   tests ($passed pass)"

# 5. Compare LIVE with this repo's master.
git -C "$LIVE" fetch --quiet dev || die "could not fetch from remote 'dev' of $LIVE"
live_sha="$(git -C "$LIVE" rev-parse master)"
dev_sha="$(git -C "$LIVE" rev-parse dev/master 2>/dev/null)" \
  || die "no dev/master in $LIVE after fetch; check the 'dev' remote"
if [ "$live_sha" = "$dev_sha" ]; then
  echo "live is already at $(git -C "$LIVE" rev-parse --short master): nothing to release"
  exit 0
fi
git -C "$LIVE" merge-base --is-ancestor master dev/master \
  || die "live master has commits that $DEV's master lacks; resolve that in $DEV, then rerun"
old_short="$(git -C "$LIVE" rev-parse --short master)"
new_short="$(git -C "$LIVE" rev-parse --short dev/master)"
echo "live $old_short → $new_short, taking:"
git -C "$LIVE" log --oneline master..dev/master

# 6. Release.
if [ "$APPLY" -eq 0 ]; then
  echo "dry run: run again with --apply to release"
  exit 0
fi
git -C "$LIVE" merge --ff-only --quiet dev/master \
  || die "fast-forward of $LIVE failed; the live folder was left as it was"
echo "released: live is now at $(git -C "$LIVE" rev-parse --short master). Open sessions pick it up when they next reload the mod; restart a session to be sure."
