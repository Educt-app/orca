#!/bin/sh
# Educt fork: runs a command with the Node the project pins first on PATH: the newest under
# out/runtimes, which `pnpm build:orcad` downloads. A system Node can be older than the project
# needs (24.5 breaks node:sqlite in tests), and an agent's shell keeps no PATH from one command to
# the next, so each project command goes through here:
#   config/scripts/educt/with-pinned-node.sh npx --yes pnpm@12.18.0 typecheck:node
set -eu
root=$(CDPATH='' cd -- "$(dirname -- "$0")/../../.." && pwd -P)
# Whether version $1 is newer than $2 (dotted numbers).
newer() {
  awk -v a="$1" -v b="$2" 'BEGIN {
    split(a, x, "."); split(b, y, ".")
    for (i = 1; i <= 3; i++) { if (x[i] + 0 > y[i] + 0) exit 0; if (x[i] + 0 < y[i] + 0) exit 1 }
    exit 1
  }'
}
best=''
best_version=''
for bin in "$root"/out/runtimes/*/bin; do
  [ -x "$bin/node" ] || continue
  version=$("$bin/node" -p 'process.versions.node')
  if [ -z "$best" ] || newer "$version" "$best_version"; then
    best=$bin
    best_version=$version
  fi
done
if [ -z "$best" ]; then
  echo "Sem o Node fixado em $root/out/runtimes: rode npx --yes pnpm@12.18.0 install --frozen-lockfile e depois npx --yes pnpm@12.18.0 build:orcad." >&2
  exit 3
fi
if newer 24.7.0 "$best_version"; then
  echo "O Node em $best é o $best_version; o projeto precisa do 24.7 ou mais novo." >&2
  exit 3
fi
PATH="$best:$PATH"
export PATH
exec "$@"
