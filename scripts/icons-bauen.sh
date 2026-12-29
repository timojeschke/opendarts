#!/bin/sh
# Builds the favicons in the root folder (Google's requirements).
# Round with a transparent edge (Google puts them on a white circle): favicon.ico (16/32/48), favicon-48/96/192.png.
# Full bleed (iOS and the manifest round them off themselves): apple-touch-icon.png (180), icon-512.png.
set -eu
cd "$(dirname "$0")/.."
RUND=assets/favicon.svg
QUADRAT=assets/favicon-quadrat.svg
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
for g in 16 32 48 96 192; do rsvg-convert -w "$g" -h "$g" "$RUND" -o "$TMP/r$g.png"; done
for g in 180 512; do rsvg-convert -w "$g" -h "$g" "$QUADRAT" -o "$TMP/q$g.png"; done
convert "$TMP/r16.png" "$TMP/r32.png" "$TMP/r48.png" favicon.ico
cp "$TMP/r48.png" favicon-48.png; cp "$TMP/r96.png" favicon-96.png; cp "$TMP/r192.png" favicon-192.png
cp "$TMP/q512.png" icon-512.png; cp "$TMP/q180.png" apple-touch-icon.png
