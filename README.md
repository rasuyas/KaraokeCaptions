# Karaoke Captions

A Premiere Pro panel that turns your captions into karaoke-style captions: each word lights up as it is spoken.
It renders transparent videos and places them on your timeline.

Requires Premiere Pro 15.0 or later, on Windows or macOS.

## Install

1. Install [Python](https://www.python.org/downloads/) 3.10 or later and [ffmpeg](https://ffmpeg.org/download.html).
2. In this folder, run `pip install -r requirements.txt`.
3. Windows: double-click `install_windows.bat`. macOS: run `./install_mac.sh`.
4. Restart Premiere Pro and open **Window > Extensions > Karaoke Captions**.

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
