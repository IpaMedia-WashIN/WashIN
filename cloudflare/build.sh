#!/bin/sh
# Build del sito WashIN per Cloudflare Workers.
# Le pagine usano percorsi assoluti /WashIN/washin/..., quindi il sito resta sotto /WashIN/
# e la radice rimanda lì. Pubblica solo il sito, non sql/ e supabase/.
set -eu
cd "$(dirname "$0")/.."
rm -rf dist && mkdir -p dist/WashIN
cp -r index.html 404.html washin dist/WashIN/
cat > dist/index.html <<'HTML'
<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/WashIN/washin/"><title>WashIN</title><a href="/WashIN/washin/">WashIN</a>
HTML
echo "Sito pronto in dist/"
