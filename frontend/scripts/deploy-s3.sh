#!/usr/bin/env bash
# Deploy the built frontend to S3 + CloudFront (fleetops.africa).
#
#   FLEET_BUCKET=my-bucket FLEET_DISTRIBUTION=E123ABC ./scripts/deploy-s3.sh
#
# Uploads EVERY file in dist/ — including the 3D truck (.glb) and the web
# manifest (.webmanifest), which an upload filtered by file type had left out.
# CloudFront answers a missing file with index.html, so a missing .glb shows up
# in the browser as "Unexpected token '<'" and the 3D truck cannot be shown.
set -euo pipefail

: "${FLEET_BUCKET:?Set FLEET_BUCKET to the S3 bucket name}"
: "${FLEET_DISTRIBUTION:?Set FLEET_DISTRIBUTION to the CloudFront distribution id}"
cd "$(dirname "$0")/.."

npm run build

# Hashed build files: cache for a year.
aws s3 sync dist/assets "s3://$FLEET_BUCKET/assets" --delete --cache-control "public, max-age=31536000, immutable"

# Everything else, with types S3 does not guess correctly set by hand.
aws s3 sync dist "s3://$FLEET_BUCKET" --delete --exclude "assets/*" --exclude "*.glb" --exclude "*.webmanifest" --exclude "index.html" --exclude "fleet-sw.js" --cache-control "public, max-age=86400"
find dist -name '*.glb' | while read -r f; do
  aws s3 cp "$f" "s3://$FLEET_BUCKET/${f#dist/}" --content-type model/gltf-binary --cache-control "public, max-age=86400"
done
aws s3 cp dist/manifest.webmanifest "s3://$FLEET_BUCKET/manifest.webmanifest" --content-type application/manifest+json --cache-control no-cache
aws s3 cp dist/fleet-sw.js "s3://$FLEET_BUCKET/fleet-sw.js" --content-type text/javascript --cache-control no-cache
aws s3 cp dist/index.html "s3://$FLEET_BUCKET/index.html" --content-type text/html --cache-control "no-cache, no-store, must-revalidate"

aws cloudfront create-invalidation --distribution-id "$FLEET_DISTRIBUTION" --paths "/*" >/dev/null
echo "Deployed. Check: curl -sI https://fleetops.africa/models/fleet-truck.glb  (expect content-type: model/gltf-binary)"
