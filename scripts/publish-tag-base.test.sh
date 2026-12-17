#!/usr/bin/env bash
# Regression suite for scripts/publish-tag-base — the gate in publish.yml that decides
# whether a stable tag's source is on a published branch, and whether SourceForge's git
# mirror runs for it.
#
#   ./scripts/publish-tag-base.test.sh              # test the sibling script
#   ./scripts/publish-tag-base.test.sh /path/to/script
#
# Hermetic: a throwaway bare "origin" and a clone of it per run, no network. The clone's
# refs are real remote-tracking refs made by a real `git fetch`, so the script reads the
# same kind of refs it reads on the runner, not a hand-written stand-in.
#
# BOTH DIRECTIONS. A tag on main and a tag on one release branch must pass; a tag on
# neither, a tag on two release branches and a tag older than the live feed must refuse.
# The pre-patch-branch logic ("is the tag an ancestor of main", nothing else) fails the
# release-branch case here, which is the 1.26.2 publish this suite exists for.
set -u

SCRIPT="${1:-$(cd "$(dirname "$0")" && pwd)/publish-tag-base}"
LAB=$(mktemp -d "${TMPDIR:-/tmp}/nexus-tagbase-test.XXXXXX")
trap 'rm -rf "$LAB"' EXIT

export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid
export GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

g() { git -C "$LAB/work" "$@" >/dev/null 2>&1; }
commit() { g commit --allow-empty -q -m "$1"; }

# History, built in a work repo and pushed to a bare origin:
#   main:          A - B - C - M
#   release/1.26:      B - R1 (tag v1.26.2) - R2
#   release/1.25:  A - Q (tag v1.25.9)        and release/1.25-dup at the same tip
#   orphan tag v9.9.8 on a commit no branch holds; v1.27.0 on main.
git init -q -b main "$LAB/work"
commit A; g tag v1.25.0
commit B; g tag v1.26.0
g checkout -q -b release/1.26; commit R1; g tag v1.26.2; commit R2
g checkout -q main; commit C; commit M; g tag v1.27.0
g checkout -q -b release/1.25 v1.25.0; commit Q; g tag v1.25.9
g branch release/1.25-dup
g checkout -q --detach v1.25.0; commit orphan; g tag v9.9.8
g checkout -q main
git init -q --bare "$LAB/origin.git"
g push -q "$LAB/origin.git" main release/1.26 release/1.25 release/1.25-dup --tags

# The checkout under test: main only at first, as actions/checkout leaves it, then the
# same fetch publish.yml makes.
git clone -q -b main "$LAB/origin.git" "$LAB/co" 2>/dev/null
git -C "$LAB/co" fetch -q --tags --force origin main \
  '+refs/heads/release/*:refs/remotes/origin/release/*'

pass=0; fail=0
# run <expected-exit> <name> <expected-stdout or -> <args...>
run() {
  local want="$1" name="$2" wantout="$3" out rc; shift 3
  out=$(cd "$LAB/co" && "$SCRIPT" "$@" 2>"$LAB/err"); rc=$?
  if [ "$rc" = "$want" ] && { [ "$wantout" = - ] || [ "$out" = "$wantout" ]; }; then
    pass=$((pass+1)); printf '  ok   %-62s exit %s\n' "$name" "$rc"
  else
    fail=$((fail+1)); printf '  FAIL %-62s exit %s (wanted %s)\n' "$name" "$rc" "$want"
    printf '%s\n' "$out" | sed 's/^/       out| /'; sed 's/^/       err| /' "$LAB/err"
  fi
}
NL=$'\n'

echo "publish-tag-base regression suite — $SCRIPT"
echo
echo "1. Accepted"
run 0 "tag on main                         => main, mirror" "TAG_BASE=main${NL}SF_MIRROR=yes" v1.27.0
run 0 "tag on main and older release base  => main wins" "TAG_BASE=main${NL}SF_MIRROR=yes" v1.26.0
run 0 "tag on exactly one release/*        => that branch, no mirror" \
      "TAG_BASE=release/1.26${NL}SF_MIRROR=no" v1.26.2
run 0 "same, newer than the live feed      => accepted" \
      "TAG_BASE=release/1.26${NL}SF_MIRROR=no" v1.26.2 --feed-latest 1.26.1
run 0 "same, equal to the live feed (re-run) => accepted" \
      "TAG_BASE=release/1.26${NL}SF_MIRROR=no" v1.26.2 --feed-latest 1.26.2
run 0 "numeric compare, not text (1.27.0 vs 1.9.10)" - v1.27.0 --feed-latest 1.9.10

echo
echo "2. Refused"
run 1 "tag on no branch at all             => refuse" "" v9.9.8
run 1 "tag on two release/* branches       => refuse, ambiguous" "" v1.25.9
run 1 "tag older than the live feed        => refuse" "" v1.26.2 --feed-latest 1.27.0
run 1 "patch older than the live feed      => refuse" "" v1.26.2 --feed-latest 1.26.10
run 1 "tag on main, older than the live feed => refuse" "" v1.26.0 --feed-latest 1.26.2
run 1 "no such tag                         => refuse" "" v0.0.1
run 2 "no tag argument                     => usage" "" --feed-latest 1.0.0

echo
echo "$pass passed, $fail failed"
[ "$fail" = 0 ] && [ "$pass" -gt 0 ]
