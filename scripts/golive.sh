#!/bin/sh
# Turns the preview in next/ into the app at the site root. Run on a branch
# cut from main; the result is merged into main as the go-live step
# (docs/GO-LIVE.md). Touches nothing under data/, so it never conflicts with
# the scheduled data commits. The original update scripts and the lib files
# they import stay in place.
set -eu
cd "$(dirname "$0")/.."
[ -f next/app/main.js ] || { echo "next/ is already swapped"; exit 1; }

git rm -q -r app/main.js app/styles.css app/views app/lib/store.js vendor index.html sw.js manifest.webmanifest icons suggest.js suggest.css
mkdir -p app/lib
git mv next/app/main.js next/app/views.js next/app/styles.css next/app/config.js app/
for f in next/app/lib/*.js; do git mv "$f" app/lib/; done
git mv next/vendor vendor
git mv next/icons icons
git mv next/index.html next/manifest.webmanifest next/sw.js next/suggest.js next/suggest.css .

# The three values that differ at the root.
sed -i.bak -e 's#"\.\./data/board\.json"#"./data/board.json"#' -e 's#"gs2-preview-"#"grandstand-"#' app/config.js
sed -i.bak -e 's#const PREFIX = "gs2-preview-";#const PREFIX = "grandstand-";#' -e 's#shell-v1#shell-v6#' sw.js
sed -i.bak -e 's#\.\./\.\./next/app/lib/#../../app/lib/#g' scripts/board/*.mjs tests/board/*.js
find . -name '*.bak' -not -path './.git/*' -delete
grep -q '"./data/board.json"' app/config.js && grep -q 'PREFIX = "grandstand-"' sw.js

# The preview address forwards to the root and its worker cleans up after itself.
mkdir -p next
cat > next/index.html <<'HTML'
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="refresh" content="0; url=../" />
    <title>Grandstand</title>
  </head>
  <body><a href="../">Grandstand has moved here.</a></body>
</html>
HTML
cat > next/sw.js <<'JS'
// The preview is retired: remove its caches (its own prefix only) and itself.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("gs2-preview-")).map((k) => caches.delete(k))))
      .then(() => self.registration.unregister()),
  );
});
JS
git add -A
echo "swapped: run npm test, then commit"
