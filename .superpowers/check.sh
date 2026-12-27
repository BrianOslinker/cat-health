#!/bin/bash
# whole suite, types and lint side by side; args: packages (default all)
# api's `npm test` stops after unit tests on macOS (known failure), so both halves run apart
export PATH="/opt/homebrew/opt/node@22/bin:$PATH"; T=/private/tmp/claude-501/s/576803849475/scratchpad
P="${*:-shared api ui}"
for p in $P; do
  if [ $p = api ]; then
    npm run test:unit -w api > $T/t-api.log 2>&1 & npm run test:integration -w api > $T/t-api-int.log 2>&1 &
  else npm test -w $p > $T/t-$p.log 2>&1 & fi
  npm run typecheck -w $p > $T/ty-$p.log 2>&1 & npm run lint -w $p > $T/li-$p.log 2>&1 &
done; wait
for p in $P; do echo "== $p"; for f in $T/t-$p.log $( [ $p = api ] && echo $T/t-api-int.log ); do grep -E '^# (pass|fail) ' $f; grep -E '^ *not ok' $f | grep -v TODO; done
grep 'error TS' $T/ty-$p.log; grep -E '^/|error|warning' $T/li-$p.log | grep -v 'npm error' | head; done
