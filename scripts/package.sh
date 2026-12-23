#!/bin/bash
# package.sh — Builds a clean ZIP package for Chrome Web Store submission

set -e

DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )/.." && pwd )"
cd "$DIR"

VERSION=$(node -p "require('./manifest.json').version")
OUTPUT_DIR="dist"
OUTPUT="${OUTPUT_DIR}/insta-reply-ai-v${VERSION}.zip"
mkdir -p "$OUTPUT_DIR"

echo "📦 Packaging InstaReply AI v${VERSION} for Chrome Web Store..."

# Remove previous zip if exists
rm -f "$OUTPUT"

# Only ship runtime assets and the license. The local companion is separate.
zip -r "$OUTPUT" manifest.json background content popup icons _locales LICENSE \
  -x "*/.DS_Store" "*/Thumbs.db" "*.map"

echo ""
echo "✅ Package created successfully: $OUTPUT ($(du -h "$OUTPUT" | cut -f1))"
echo "🚀 Ready to upload to the Chrome Web Store Developer Dashboard!"
