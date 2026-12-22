# Karaoke Captions

A Premiere Pro panel that turns your captions into karaoke-style captions: each word lights up as it is spoken.
It renders transparent videos and places them on your timeline.

Requires Premiere Pro 15.0 or later, on Windows or macOS (not tested on a real Mac yet).

## Install

1. Install [Python](https://www.python.org/downloads/) 3.10 or later and [ffmpeg](https://ffmpeg.org/download.html).
   On macOS, [Homebrew](https://brew.sh) installs both: `brew install python@3.12 ffmpeg`.
2. Run the installer from this folder:
   - **Windows:** run `pip install -r requirements.txt`, then double-click `install_windows.bat`.
   - **macOS:** run `bash install.command` in Terminal. It puts the Python packages in their own environment at `~/Library/Application Support/KaraokeCaptions/venv`, which the panel uses by default.
3. Restart Premiere Pro and open **Window > Extensions > Karaoke Captions**.

The installer turns on Adobe's `PlayerDebugMode`, because this panel is not signed. Premiere will then load any unsigned panel in your extensions folder, so only install panels you trust.

If the panel cannot find Python or ffmpeg, click the gear and set their paths.

## Use

1. In Premiere, select your caption track and export it as SRT: **File > Export > Captions**.
2. In the panel, click **Scan active sequence** and load the SRT.
3. Choose the style. The preview shows the result.
4. Mute music tracks, so the words follow the voice.
5. Keep the top video track empty, or pick a track under **Place on track**.
6. Click **Generate & place on timeline**. Keep the same sequence open until it finishes.

The videos are saved in `Documents/KaraokeCaptions`. Keep them: your timeline uses them.

## Good to know

- The first run downloads the Whisper speech model. On a slow computer, choose **small**.
- The included font has no Japanese, Korean, Chinese or emoji characters. Pick another font file for those.

## Tests

`python -m unittest discover tests` (needs ffmpeg and Node.js)

## License

[Apache License 2.0](LICENSE). Copyright 2026 Rasuyas. The Montserrat font has its own license: [SIL Open Font License](fonts/OFL.txt).
