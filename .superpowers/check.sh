#!/bin/bash
# whole suite, types and lint side by side; args: packages (default all)
export PATH="/opt/homebrew/opt/node@22/bin:$PATH"; T=/private/tmp/claude-501/s/576803849475/scratchpad
P="${*:-shared api ui}"
for p in $P; do npm test -w $p > $T/t-$p.log 2>&1 & npm run typecheck -w $p > $T/ty-$p.log 2>&1 & npm run lint -w $p > $T/li-$p.log 2>&1 & done; wait
for p in $P; do echo "== $p"; grep -E '^# (pass|fail)' $T/t-$p.log; grep -E '^ *not ok' $T/t-$p.log | grep -v TODO; grep 'error TS' $T/ty-$p.log; grep -E '^/|error|warning' $T/li-$p.log | grep -v 'npm error' | head; done
