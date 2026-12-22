#!/usr/bin/env bash
# Regression suite for scripts/publish-tag-base — the gate in publish.yml that decides
# whether a stable tag's source is on a published branch, and whether SourceForge's git
# mirror runs for it.
#
#   ./scripts/publish-tag-base.test.sh              # test the sibling script
#   ./scripts/publish-tag-base.test.sh /path/to/script
#   PUBLISH_YML=/path/to/publish.yml ./scripts/publish-tag-base.test.sh   # section 3's workflow
#
# Hermetic: a throwaway bare "origin" and a clone of it per run, no network. The clone's
# refs are real remote-tracking refs made by a real `git fetch`, so the script reads the
# same kind of refs it reads on the runner, not a hand-written stand-in.
#
# BOTH DIRECTIONS. A tag on main and a tag on one release branch must pass; a tag on
# neither, a tag on two release branches and a tag older than the live feed must refuse.
# The pre-patch-branch logic ("is the tag an ancestor of main", nothing else) fails the
# release-branch case here, which is the 1.26.2 publish this suite exists for.
#
# Section 3 runs publish.yml's own step bodies, not a copy: every SourceForge step of the
# `publish` job that comes before the FRS upload, in order, with the mirror skipped
# (SF_MIRROR=no), a fake key and ssh-keyscan/ssh-keygen stubbed. FRS must then find the
# key and a known_hosts entry for its host. Before the SSH setup had its own step, the
# skipped mirror step was the only writer of both, and FRS had neither. Then the key step
# again with the FRS host silent, as in SourceForge's December 2026 SSH outage: it must say
# so in words and report `frs=down` (which skips the upload), not fail the step; and with
# every SourceForge SSH host silent, where known_hosts ends up with no key at all.
#
# Section 4 runs the step that turns an incomplete SourceForge leg into a red run, over the
# outcomes its inputs can take: it must blame an outage only when the key step positively
# found the FRS host down, and call the site "not held back" only when both live checks passed.
set -u

HERE=$(cd "$(dirname "$0")" && pwd)
SCRIPT="${1:-$HERE/publish-tag-base}"
YML="${PUBLISH_YML:-$HERE/../.github/workflows/publish.yml}"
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
g checkout -q -b release/1.26; commit R1; g tag v1.26.2; g tag v1.26.08; g tag v1.26.010; commit R2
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
# Leading zeros: bash arithmetic reads 08 as bad octal, and the error used to read as "not
# older", so v1.26.08 against 1.26.9 was accepted. Refused as malformed now, either side.
run 1 "leading zero, older (v1.26.08 vs 1.26.9) => refuse" "" v1.26.08 --feed-latest 1.26.9
run 1 "leading zero, newer (v1.26.010 vs 1.26.9) => refuse" "" v1.26.010 --feed-latest 1.26.9
run 1 "leading zero in the live feed        => refuse" "" v1.26.2 --feed-latest 1.26.01

echo
echo "3. publish.yml, mirror skipped: FRS still has its SSH key and host keys"
# steps <file>: the step names of job `publish`, in order. body <file> <name>: that step's
# `run: |` block, de-indented. Both read only this file's own shape (two-space job keys,
# six-space `- name:`, a ten-space block body); a step that is not found comes back empty
# and fails the check below, loudly, rather than passing on nothing.
steps() {
  awk '/^  publish:$/ {j=1; next} j && /^  [^ #]/ {j=0}
       j && /^      - name: / {sub(/^      - name: /, ""); print}' "$1"
}
body() {
  awk -v want="$2" '
    /^  publish:$/ {j=1; next}
    j && /^  [^ #]/ {j=0}
    j && /^      - name: / {n=substr($0, 15); inb=0; next}
    j && n == want && /^        run: \|$/ {inb=1; next}
    inb && /^          / {print substr($0, 11); next}
    inb && /^ *$/ {print ""; next}
    inb {inb=0}' "$1"
}
# cond <file> <name>: the step's `if:` line, if any. This harness runs every step it picks
# unconditionally, so a condition (say, on SF_MIRROR) would be invisible to it: refuse one.
cond() {
  awk -v want="$2" '
    /^  publish:$/ {j=1; next}
    j && /^  [^ #]/ {j=0}
    j && /^      - name: / {n=substr($0, 15); next}
    j && n == want && /^        if:/ {print}' "$1"
}
FRS='SourceForge — upload the installers to FRS'
# Built from two halves so no commit holds the whole key header (the push scrub refuses it, fake or not).
FAKEKEY="-----BEGIN OPENSSH PRIV""ATE KEY-----fake-for-the-test-only"
mkdir -p "$LAB/home" "$LAB/stub" "$LAB/repo"
# FRS_SILENT=1: the FRS host gives no key, and says so on stderr, as a real outage does.
# GIT_SILENT=1: the same for the git host.
cat > "$LAB/stub/ssh-keyscan" <<'EOF'
#!/usr/bin/env bash
for h in "$@"; do case "$h" in
  -*|[0-9]*) ;;
  frs.*) if [ -n "${FRS_SILENT:-}" ]; then echo "$h: Connection closed by remote host" >&2
         else echo "$h ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFAKE"; fi ;;
  *) if [ -n "${GIT_SILENT:-}" ]; then echo "$h: Connection closed by remote host" >&2
     else echo "$h ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFAKE"; fi ;;
esac; done
EOF
# Like the real one on a file with no key in it: "not a public key file", exit 255.
cat > "$LAB/stub/ssh-keygen" <<'EOF'
#!/usr/bin/env bash
f="${*: -1}"
grep -q '^[^#]' "$f" 2>/dev/null || { echo "$f is not a public key file." >&2; exit 255; }
echo "256 SHA256:fake (ED25519)"
EOF
chmod +x "$LAB/stub/ssh-keyscan" "$LAB/stub/ssh-keygen"
: > "$LAB/summary"; : > "$LAB/output"
ran=0 runrc=0 outlog="$LAB/steps.out"
: > "$outlog"
if [ ! -f "$YML" ]; then
  echo "  (no workflow at $YML)"
else
  while IFS= read -r name; do
    [ "$name" = "$FRS" ] && break
    case "$name" in "SourceForge"*) ;; *) continue ;; esac
    b=$(body "$YML" "$name")
    [ -n "$b" ] || { echo "  step '$name' has no run body this reader understands"; runrc=1; break; }
    [ -z "$(cond "$YML" "$name")" ] || {
      echo "  step '$name' has an if: this harness cannot honour: $(cond "$YML" "$name")"; runrc=1; break; }
    (cd "$LAB/repo" && env HOME="$LAB/home" PATH="$LAB/stub:$PATH" \
       SF_MIRROR=no TAG=v1.26.2 TAG_BASE=release/1.26 SF_SSH_KEY="$FAKEKEY" \
       SF_HOST=frs.sourceforge.net GITHUB_REPOSITORY=owner/repo \
       GITHUB_STEP_SUMMARY="$LAB/summary" GITHUB_OUTPUT="$LAB/output" bash -e -c "$b") >>"$outlog" 2>&1 || {
      echo "  step '$name' exited non-zero"; runrc=1; break; }
    ran=$((ran+1))
  done < <(steps "$YML")
fi
frs_body=$(body "$YML" "$FRS" 2>/dev/null)
key="$LAB/home/.ssh/hamradiotools_ed25519"
check() { # check <name> <condition...>
  local name="$1"; shift
  if "$@"; then pass=$((pass+1)); printf '  ok   %s\n' "$name"
  else fail=$((fail+1)); printf '  FAIL %s\n' "$name"; sed 's/^/       log| /' "$outlog"; fi
}
check "the SourceForge steps before FRS ran (${ran}), none failed" \
  test "$ran" -gt 0 -a "$runrc" = 0
check "the FRS step still reads ~/.ssh/hamradiotools_ed25519" \
  grep -qF -- '-i ~/.ssh/hamradiotools_ed25519' <<< "$frs_body"
check "the key file exists before FRS, holding the secret plus a newline" \
  cmp -s "$key" <(printf '%s\n' "$FAKEKEY")
check "the key file is mode 600" \
  test "$(stat -c %a "$key" 2>/dev/null)" = 600
check "known_hosts has a line for the FRS host" \
  grep -q '^frs\.sourceforge\.net ' "$LAB/home/.ssh/known_hosts"
not_printed() { ! grep -qF -- "$FAKEKEY" "$outlog"; }
check "the secret was never printed" not_printed
check "the skip summary names the tag's GitHub URL" \
  grep -qF 'https://github.com/owner/repo/tree/v1.26.2' "$LAB/summary"
check "the key step reports the FRS host as answering" \
  grep -qx 'frs=up' "$LAB/output"

# The key step alone, FRS host silent, in a fresh home.
KEYS='SourceForge — install the SSH key and host keys'
kb=$(body "$YML" "$KEYS")
mkdir -p "$LAB/home2"; : > "$LAB/output2"; downlog="$LAB/down.out"
(cd "$LAB/repo" && env HOME="$LAB/home2" PATH="$LAB/stub:$PATH" FRS_SILENT=1 \
   TAG=v1.26.2 SF_SSH_KEY="$FAKEKEY" SF_HOST=frs.sourceforge.net GITHUB_REPOSITORY=owner/repo \
   GITHUB_OUTPUT="$LAB/output2" bash -e -c "$kb") >"$downlog" 2>&1; downrc=$?
outlog="$downlog"
check "FRS silent: the key step still exits 0 (the site leg must not be blocked)" \
  test -n "$kb" -a "$downrc" = 0
check "FRS silent: it reports frs=down" grep -qx 'frs=down' "$LAB/output2"
check "FRS silent: it says it is a SourceForge outage, with the status page and the re-run" \
  grep -qF '::error::frs.sourceforge.net is not answering SSH — a SourceForge-side outage; status: https://fosstodon.org/@sourceforgestatus; re-run: gh workflow run publish.yml --repo owner/repo -f tag=v1.26.2 when it answers' "$downlog"
check "FRS silent: the keyscan's own words are printed, not discarded" \
  grep -qF 'keyscan| frs.sourceforge.net: Connection closed by remote host' "$downlog"
check "FRS silent: the secret was never printed" not_printed

# Every SourceForge SSH host silent: known_hosts gets no key at all, and the fingerprint
# listing must not end the step before it has said why.
mkdir -p "$LAB/home3"; : > "$LAB/output3"; alllog="$LAB/alldown.out"
(cd "$LAB/repo" && env HOME="$LAB/home3" PATH="$LAB/stub:$PATH" FRS_SILENT=1 GIT_SILENT=1 \
   TAG=v1.26.2 SF_SSH_KEY="$FAKEKEY" SF_HOST=frs.sourceforge.net GITHUB_REPOSITORY=owner/repo \
   GITHUB_OUTPUT="$LAB/output3" bash -e -c "$kb") >"$alllog" 2>&1; allrc=$?
outlog="$alllog"
check "every SF host silent: the key step still exits 0" test -n "$kb" -a "$allrc" = 0
check "every SF host silent: it reports frs=down" grep -qx 'frs=down' "$LAB/output3"
check "every SF host silent: it still says it is a SourceForge outage" \
  grep -qF '::error::frs.sourceforge.net is not answering SSH' "$alllog"
check "every SF host silent: the secret was never printed" not_printed

echo
echo "4. publish.yml, the step that ends the run red when SourceForge missed the release"
LEG='SourceForge — the leg must have landed'
lb=$(body "$YML" "$LEG")
# leg <name> <want-exit> <KEYS> <FRS_HOST> <MIRROR> <UPLOAD> <VERIFY> <LIVEFEED> <URLS>
#     <grep -F that must match, or -> <grep -F that must NOT match, or ->
leg() {
  local name="$1" want="$2" yes="${10}" no="${11}" out rc
  out=$(cd "$LAB/repo" && : > "$LAB/legsum" && env KEYS="$3" FRS_HOST="$4" MIRROR="$5" \
          UPLOAD="$6" VERIFY="$7" LIVEFEED="$8" URLS="$9" TAG=v1.26.3 VER=1.26.3 \
          SF_HOST=frs.sourceforge.net VERSION_URL=https://example.invalid/version.json \
          GITHUB_REPOSITORY=owner/repo GITHUB_STEP_SUMMARY="$LAB/legsum" \
          bash -e -c "$lb" 2>&1); rc=$?
  if [ -n "$lb" ] && [ "$rc" = "$want" ] \
     && { [ "$yes" = - ] || grep -qF -- "$yes" <<< "$out"; } \
     && { [ "$no" = - ] || ! grep -qF -- "$no" <<< "$out"; }; then
    pass=$((pass+1)); printf '  ok   %-62s exit %s\n' "$name" "$rc"
  else
    fail=$((fail+1)); printf '  FAIL %-62s exit %s (wanted %s)\n' "$name" "$rc" "$want"
    printf '%s\n' "$out" | sed 's/^/       out| /'
  fi
}
OUTAGE='a SourceForge-side outage'
HELD='The site was not held back'
S=success F=failure K=skipped
leg "all passed                          => green"            0 $S up   $S $S $S $S $S "SourceForge carries v1.26.3" -
leg "SF all passed, site failed          => green here (site step is red)" 0 $S up $S $S $S $F "" "SourceForge carries v1.26.3" -
leg "FRS down                            => red, outage named" 1 $S down $S $K $K $S $S "$OUTAGE" -
leg "FRS down, site died too             => red, both named"  1 $S down $S $K $K $F "" "$OUTAGE" "$HELD"
leg "mirror failed                       => red, mirror named" 1 $S up  $F $K $K $S $S "git mirror step failed" "$OUTAGE"
leg "upload failed                       => red, upload named" 1 $S up  $S $F $K $S $S "FRS upload failed" "$OUTAGE"
leg "byte check failed                   => red, check named"  1 $S up  $S $S $F $S $S "FRS byte check failed" "$OUTAGE"
leg "key step died, no frs output        => key step, no outage" 1 $F "" $F $K $K $S $S "SSH key setup step failed" "$OUTAGE"
leg "key step died after frs=down        => both named"        1 $F down $F $K $K $S $S "$OUTAGE" -
leg "live feed ok, a download URL failed => site not called fine" 1 $S down $S $K $K $S $F "download URL" "$HELD"
leg "site not reached                    => says so"            1 $S down $S $K $K "" "" "not reached" "$HELD"

echo
echo "$pass passed, $fail failed"
[ "$fail" = 0 ] && [ "$pass" -gt 0 ]
