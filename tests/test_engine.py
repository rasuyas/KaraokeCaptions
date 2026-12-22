import json, os, subprocess, sys, tempfile, unittest
from fractions import Fraction
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "engine"))
import numpy as np
import karaoke_engine as K

FONT = os.path.join(ROOT, "fonts", "Montserrat-ExtraBold.ttf")
JOB = {"width": 270, "height": 150, "style": {"fontPath": FONT}}


class EngineTest(unittest.TestCase):
    def test_each_overlay_draws_its_own_text(self):
        def frames(sty, word, t):
            out = []
            K.render_run(JOB, sty, [{"start": t, "end": t + 1.0, "tokens": [word], "starts": [t]}], Fraction(10), "", out.append)
            return out
        shared = K.Styler(JOB)
        for i, w in enumerate(["ALPHA", "BRAVO", "CHARLIE", "DELTA", "ECHO"]):
            self.assertEqual(frames(shared, w, i * 3.0), frames(K.Styler(JOB), w, i * 3.0), w)

    def test_audio_stops_at_the_cut_and_continues_in_the_next_clip(self):
        clips = [{"track": 0, "start": 0, "end": 1.5, "in": 0, "path": "a"}, {"track": 0, "start": 1.5, "end": 5, "in": 9, "path": "a"},
                 {"track": 1, "start": 0, "end": 1, "in": 0, "path": "other"}]
        self.assertEqual(K.pick_audio({"audio": {"clips": clips}}, 0, 2), [("a", 0, 0, 1.5), ("a", 9, 1.5, 2)])

    def test_media_file_that_starts_later(self):
        job = {"audio": {"file": "f", "offset": 10}}
        self.assertEqual(K.pick_audio(job, 2, 4), [])
        self.assertEqual(K.pick_audio(job, 9, 12), [("f", 0, 10, 12)])

    def test_whisper_failure_falls_back_to_loudness(self):
        class Broken:
            model = 1
            def __init__(self, cfg): pass
            def words(self, wav, lang): raise RuntimeError("cublas64_12.dll is not found")
        wav = np.random.default_rng(0).normal(0, 0.1, 4 * K.SR).astype(np.float32)
        wav[K.SR:2 * K.SR] *= 0.001
        caps = [{"start": 0.0, "end": 3.5, "text": "one two three four"}]
        with mock.patch.object(K, "Whisper", Broken), mock.patch.object(K, "read_audio", lambda f, p, s, d: wav[:int(d * K.SR)]):
            K.time_words({"audio": {"file": "f"}}, caps)
        self.assertEqual(caps[0]["method"], "voiced")
        self.assertFalse(any(1.1 < s < 1.9 for s in caps[0]["starts"]))

    def test_japanese(self):
        toks = K.tokenize("今日は 良いAI")
        self.assertEqual(toks, ["今", "日", "は", "良いAI"])
        self.assertEqual(K.join(toks), "今日は良いAI")
        self.assertEqual(K.tokenize("안녕하세요 여러분"), ["안녕하세요", "여러분"])
        self.assertEqual(K.Styler(JOB).missing([{"text": "ok 今 é"}]), ["今"])

    def test_panel_splits_like_the_engine(self):
        words = ["I", "think.", "question", '"wow!"', "ok…", "😀", "🔥🔥", "今日は、", "天気。", "良いAI", "한국어", "extraordinary"]
        rng = np.random.default_rng(1)
        cases = [[" ".join(rng.choice(words, rng.integers(1, 20))), int(rng.integers(0, 12)), int(rng.integers(0, 60))] for _ in range(1500)]
        js = ("const c=require(process.argv[1]).KCChunk;const d=JSON.parse(require('fs').readFileSync(0,'utf8'));"
              "console.log(JSON.stringify(d.map(([t,w,m])=>c.chunk(c.tokenize(t),w,m))))")
        r = subprocess.run(["node", "-e", js, os.path.join(ROOT, "client", "chunk.js")], input=json.dumps(cases), capture_output=True, encoding="utf-8", check=True)
        self.assertEqual(json.loads(r.stdout), [K.chunk_tokens(K.tokenize(t), w, m) for t, w, m in cases])

    def test_panel_finds_python_and_homebrew_on_macos(self):
        js = """
        var P = require(process.argv[1]).KCPython, path = require("path").posix, mac = { platform: "darwin", env: { PATH: "/usr/bin" } }, win = { platform: "win32", env: { PATH: "x" } };
        function cmd(v, os, has) { return P.cmd(v, os, "/h", { existsSync: function () { return has; } }, path); }
        P.fixPath(mac); P.fixPath(win);
        console.log(JSON.stringify([mac.env.PATH, win.env.PATH, cmd("python", "win32", true), cmd("", "darwin", false), cmd("python", "darwin", true), cmd("/my/python", "darwin", true)]));
        """
        r = subprocess.run(["node", "-e", js, os.path.join(ROOT, "client", "python.js")], capture_output=True, encoding="utf-8", check=True)
        self.assertEqual(json.loads(r.stdout), ["/opt/homebrew/bin:/usr/local/bin:/usr/bin", "x", "python", "python3",
                                                "/h/Library/Application Support/KaraokeCaptions/venv/bin/python", "/my/python"])

    def test_highlight_color_survives_as_bt709(self):
        with tempfile.TemporaryDirectory() as d:
            mov = os.path.join(d, "a.mov")
            K.render_run(JOB, mock.Mock(W=64, H=64, fs=10, cache={}, frame=lambda *a: bytes([255, 212, 0, 255]) * 4096),
                         [{"start": 0, "end": 0.2, "tokens": ["a"], "starts": [0]}], Fraction(10), mov)
            px = subprocess.run(["ffmpeg", "-v", "error", "-i", mov, "-frames:v", "1", "-vf", "scale=in_color_matrix=bt709,format=rgb24", "-f", "rawvideo", "-"],
                                capture_output=True, check=True).stdout[:3]
        self.assertTrue(all(abs(a - b) <= 2 for a, b in zip(px, (255, 212, 0))), list(px))


if __name__ == "__main__":
    unittest.main()
