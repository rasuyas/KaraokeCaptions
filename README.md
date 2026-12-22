# Karaoke Captions (Premiere Pro panel)

Requires Premiere Pro 15.0 or later.

Turns exported captions into the yellow active-word karaoke animation (drop-in, instant highlight, shrink/blur out)
as transparent ProRes 4444 overlays and places them on an empty video track.

## Install (one time)
1. Install Python 3.10+ and ffmpeg (must be on PATH, or set the paths under Setup in the panel).
2. `pip install -r requirements.txt`  (use the same Python you use for Subtitle Studio if it already has faster-whisper)
3. Windows: double-click `install_windows.bat`.  Mac: `./install_mac.sh`.
4. Restart Premiere Pro -> Window > Extensions > Karaoke Captions.

## Use
1. Open your sequence. Click **Scan active sequence**.
2. Select your caption track, then File > Export > Captions... (SRT). Load that SRT in the panel.
3. Choose the range: all, only under selected clip(s), or between In/Out.
4. Adjust the style with the sliders (font size, height, width, line spacing) and watch the preview at the top of the panel.
   - Click the preview to move the highlight to the next word; use the arrows to step through caption chunks.
   - "Use playhead frame" puts the frame under the playhead behind the preview (needs a sequence open).
5. Set **Max words** / **Max letters** to cut long captions into short chunks (0 = off). The preview shows exactly how they will split.
6. Pick a Whisper model (Word timing section). Whisper is only used to find *when* words are spoken, so
   **large-v3-turbo** (default) is the best speed/accuracy balance. Use large-v3 for the most accuracy on
   Japanese/Korean/Chinese speech, distil-large-v3 for fast English-only, small on a Mac/CPU.
7. Mute music tracks, so the words follow the voice (muted tracks are skipped).
8. Make sure the top video track is empty, or pick a track under **Place on track**. Keep the sequence open while it renders. Click **Generate & place on timeline**.

Word timing is saved next to the overlays as `word_timing.json` (method per caption: aligned / anchored / voiced / even).
Overlays are in Documents/KaraokeCaptions/<sequence name>/.

Font: Montserrat ExtraBold (SIL Open Font License, see fonts/OFL.txt). It has no Japanese, Korean, Chinese or emoji
characters: for those captions pick another font file under Style.

Tests: `python -m unittest discover tests` (needs ffmpeg and Node).
