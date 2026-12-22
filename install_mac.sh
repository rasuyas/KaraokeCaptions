#!/bin/bash
SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/KaraokeCaptions"
if [ ! -f "$SRC/engine/karaoke_engine.py" ]; then echo "Run this from the extracted KaraokeCaptions folder."; exit 1; fi
if [ "$SRC" = "$DEST" ]; then echo "Already in the install location. Restart Premiere Pro."; exit 0; fi
mkdir -p "$DEST" && cp -R "$SRC/." "$DEST/"
for v in 9 10 11 12 13 14; do defaults write com.adobe.CSXS.$v PlayerDebugMode 1; done
echo "Done. Nothing was deleted. Restart Premiere Pro, then Window > Extensions > Karaoke Captions."
