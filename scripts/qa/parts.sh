#!/usr/bin/env bash
# Runs the part commands of scripts/fit/room.md on synthetic files. Add "browser" for the editor half.
# The editor half needs Edge and HUMANOIT_HOME, the folder that holds the Petite model. See docs/parts.md.
set -euo pipefail
cd "$(dirname "$0")/../.."
case "${1:-}" in
'' | browser) ;;
*)
  echo 'Use: bash scripts/qa/parts.sh [browser]' >&2
  exit 2
  ;;
esac
[ "${1:-}" != browser ] || : "${HUMANOIT_HOME:?Set HUMANOIT_HOME to your Humanoit data folder.}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export HUMANOIT_PROJECTS="$work/projects"
qa=scripts/qa/parts.mts
convert=scripts/fit/rigid-parts.mts
first=node:0/primitive:0
part_of() { node scripts/inspect-glb.mjs "{\"id\":\"$2\"}" < "$1" | grep -oE 'p[0-9a-f]{16}-[0-9]+' | head -1; }
for name in authored reference seamless; do node $qa $name > "$work/$name.glb"; done
before=$(sha256sum "$work"/*.glb)

head=$(part_of "$work/authored.glb" $first)
bar=$(part_of "$work/authored.glb" node:1/primitive:0)
long=$(part_of "$work/reference.glb" node:1/primitive:0)
node $convert "$work/authored.glb" $first "$head" head Headpiece "$work/head.garment.json"
node $convert "$work/authored.glb" node:1/primitive:0 "$bar" head Cross "$work/short.garment.json"
node $convert "$work/reference.glb" node:1/primitive:0 "$long" head Cross "$work/long.garment.json"
cat "$work/authored.glb" "$work/reference.glb" |
  node scripts/compare-glb.mjs '{"candidate":"node:1/primitive:0","reference":"node:1/primitive:0"}' |
  grep -o '"scaleRatio":\[0\.7368[^]]*]'

shell=$(part_of "$work/seamless.glb" $first)
node $convert "$work/seamless.glb" $first "$shell"
node $convert "$work/seamless.glb" $first "$shell" propose '{"box":[[-0.1,0.125,0],[0.1,0.2,1]]}' "$work/top.mask.json"
node $convert "$work/seamless.glb" $first "$shell" head Shell "$work/whole.garment.json"
node $convert "$work/seamless.glb" $first "$shell" head Top "$work/top.garment.json" "$work/top.mask.json" selected
node $convert "$work/seamless.glb" $first "$shell" head Rest "$work/rest.garment.json" "$work/top.mask.json" rest
node $qa rebuild < "$work/top.garment.json" > "$work/rebuilt.garment.json"
# Compare the points alone, because the rebuild also writes the keys in another order.
points() { grep -o '"positions":\[[^]]*]' "$1"; }
if cmp -s <(points "$work/top.garment.json") <(points "$work/rebuilt.garment.json"); then
  echo 'FAIL the rebuild moved no point.' >&2
  exit 1
fi
node $convert "$work/rest.garment.json" join "$work/rebuilt.garment.json" head Joined "$work/joined.garment.json"
test "$before" = "$(sha256sum "$work"/*.glb)"
echo 'PASS converted, split, rebuilt and joined. The sources did not change.'
[ "${1:-}" = browser ] || exit 0
for name in head short long whole joined; do cat "$work/$name.garment.json"; echo; done | node $qa run "$work"
test -f "$work/projects/Parts QA.humanoit"
test -f "$work/projects/Parts copy.humanoit"
echo 'PASS both projects were saved in the temporary folder.'
# The same face saved assembled and exploded must give the same packet. Only the layer ID, named twice, is random.
for view in assembled exploded; do
  node $convert "$work/authored.glb" $first "$head" head Half "$work/$view.garment.json" "$work/$view.mask.json" selected
  sed -E 's/"(id|selected)":"[0-9a-f-]{36}"//g' "$work/$view.garment.json" > "$work/$view.shape"
done
cmp "$work/assembled.shape" "$work/exploded.shape"
echo 'PASS the exploded mask gives the assembled packet.'
test "$before" = "$(sha256sum "$work"/authored.glb "$work"/reference.glb "$work"/seamless.glb)"
echo 'PASS the editor run left the sources unchanged.'
