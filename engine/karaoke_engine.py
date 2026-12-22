#!/usr/bin/env python3
"""
Karaoke Captions engine
-----------------------
Reads an SRT (exported from the Premiere caption track), works out word-level
timing for every caption, and renders the yellow active-word "karaoke" caption
animation to transparent ProRes 4444 .mov overlays.

Word timing, in order of preference (chosen per caption, automatically):
  aligned   speech language == caption language. Whisper word timestamps are
            matched to the caption words (difflib), gaps are interpolated.
  anchored  caption is a translation (e.g. Japanese speech + Indonesian/English
            subtitle) or Whisper heard something different. Whisper's *spoken*
            word timeline is used as a rhythm map; the caption words are laid
            over it proportionally (syllable weighted), so the highlight follows
            how the person actually talks, not the translated words.
  voiced    no Whisper / no speech recognised. A loudness envelope finds the
            voiced parts of the audio; words are spread over voiced time only
            (pauses are skipped).
  even      silence / no audio: spread by syllable weight over the caption.

Usage:  python karaoke_engine.py job.json
Prints lines:  LOG <text> | PROGRESS <0-1> | RESULT <json> | ERROR <text>
"""
import json, math, os, re, shutil, subprocess, sys, unicodedata
from difflib import SequenceMatcher
from fractions import Fraction

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

NOWIN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def log(msg):
    print("LOG " + str(msg), flush=True)


def progress(x):
    print("PROGRESS %.4f" % x, flush=True)


# --------------------------------------------------------------------------- io
def parse_ts(s):
    s = s.strip().replace(",", ".")
    h, m, r = s.split(":")
    return int(h) * 3600 + int(m) * 60 + float(r)


def parse_srt(path):
    raw = open(path, "r", encoding="utf-8-sig", errors="replace").read().replace("\r\n", "\n")
    caps = []
    for block in re.split(r"\n\s*\n", raw.strip()):
        lines = [l for l in block.split("\n") if l.strip() != ""]
        idx = next((i for i, l in enumerate(lines) if "-->" in l), None)
        if idx is None:
            continue
        a, b = lines[idx].split("-->")[:2]
        try:
            s, e = parse_ts(a), parse_ts(b.split()[0])
        except Exception:
            continue
        text = " ".join(lines[idx + 1:])
        text = re.sub(r"<[^>]+>|\{\\[^}]*\}", "", text)
        text = re.sub(r"\s+", " ", text).strip()
        if text and e > s:
            caps.append({"start": s, "end": e, "text": text})
    return caps


# --------------------------------------------------------------- text helpers
CJK = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]")
# Japanese / Chinese text and punctuation: written without spaces. Korean uses spaces, so it is not here.
CJ = r"\u3000-\u30ff\u3400-\u9fff\uff00-\uffef"


def norm(w):
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", w).lower())


def tokenize(text):
    toks = []
    for part in text.split(" "):
        if len(re.findall("[%s]" % CJ, part)) > 0.6 * len(part):
            toks += re.findall("[%s]|[^%s]+" % (CJ, CJ), part)
        elif part:
            toks.append(part)
    return toks


def sep(a, b):
    """What goes between two tokens on one line.
    shortcut: a real space next to Japanese/Chinese is dropped too, keep the original spacing if that ever matters."""
    return "" if re.search("[%s]$" % CJ, a) or re.match("[%s]" % CJ, b) else " "


def join(toks):
    return "".join((sep(toks[i - 1], t) if i else "") + t for i, t in enumerate(toks))


def weight(tok):
    """Rough 'how long does it take to say this' weight (syllables / characters)."""
    t = norm(tok)
    if not t:
        return 0.3
    cj = len(CJK.findall(t))
    if cj:
        return cj + 0.3
    syl = len(re.findall(r"[aeiouy]+", t))
    return max(1, syl) + 0.3


# ------------------------------------------------------------------ audio I/O
SR = 16000


def read_audio(ffmpeg, src, src_start, dur):
    cmd = [ffmpeg, "-v", "error", "-ss", "%.3f" % max(0, src_start), "-t", "%.3f" % dur,
           "-i", src, "-vn", "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"]
    raw = subprocess.run(cmd, check=True, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, creationflags=NOWIN).stdout
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def pick_audio(job, s, e):
    """Find the media heard in timeline range [s, e].
    Returns [(path, source_seconds_at_tl_start, tl_start, tl_end)]: every clip in the range
    on the track that covers it best, so a caption across a cut hears both sides."""
    a = job.get("audio") or {}
    s = max(0.0, s)
    if a.get("file"):
        off = float(a.get("offset", 0))
        s = max(s, off)
        return [(a["file"], s - off, s, e)] if s < e else []
    best, bo = None, 0.05
    for c in a.get("clips", []):
        o = min(e, c["end"]) - max(s, c["start"])
        if o > bo + 1e-6 or (best is not None and abs(o - bo) < 1e-6 and c["track"] < best["track"]):
            best, bo = c, o
    out = []
    for c in a.get("clips", []):
        t0, t1 = max(s, c["start"]), min(e, c["end"])
        if best and c["track"] == best["track"] and t1 > t0:
            out.append((c["path"], c["in"] + (t0 - c["start"]), t0, t1))
    return out


# ---------------------------------------------------------------- word timing
def fill_gaps(starts, wts, t0, t1):
    """Fill unknown (None) word starts by weight-proportional interpolation."""
    n = len(starts)
    known = [i for i, v in enumerate(starts) if v is not None]
    if not known:
        tot = sum(wts)
        acc = 0.0
        for i in range(n):
            starts[i] = t0 + (t1 - t0) * acc / tot
            acc += wts[i]
        return starts
    i0 = known[0]
    if i0 > 0:
        tot = sum(wts[:i0])
        acc = 0.0
        for i in range(i0):
            starts[i] = t0 + (starts[i0] - t0) * acc / tot
            acc += wts[i]
    for a, b in zip(known, known[1:] + [None]):
        if b is None:
            nxt_t, idx = t1, list(range(a + 1, n))
        else:
            nxt_t, idx = starts[b], list(range(a + 1, b))
        if not idx:
            continue
        ws = [wts[a]] + [wts[i] for i in idx]
        tot = sum(ws)
        acc = ws[0]
        for k, i in enumerate(idx):
            starts[i] = starts[a] + (nxt_t - starts[a]) * acc / tot
            acc += ws[k + 1]
    return starts


def mode_aligned(toks, spoken, t0, t1):
    a = [norm(t) for t in toks]
    b = [norm(w[2]) for w in spoken]
    wts = [weight(t) for t in toks]
    starts = [None] * len(toks)
    for tag, i1, i2, j1, j2 in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                starts[i1 + k] = spoken[j1 + k][0]
        elif tag == "replace":
            ta, tb = spoken[j1][0], spoken[j2 - 1][1]
            tot = sum(wts[i1:i2])
            acc = 0.0
            for i in range(i1, i2):
                starts[i] = ta + (tb - ta) * acc / tot
                acc += wts[i]
    return fill_gaps(starts, wts, t0, t1)


def mode_anchored(toks, spoken, t0, t1):
    sw = [weight(w[2]) for w in spoken]
    st = sum(sw)
    pts, acc = [], 0.0
    for w, x in zip(spoken, sw):
        pts.append((acc / st, w[0], (acc + x) / st, w[1]))
        acc += x

    def t_of(f):
        for fs, ts, fe, te in pts:
            if f <= fe + 1e-9:
                return ts + (te - ts) * ((f - fs) / (fe - fs) if fe > fs else 0)
        return pts[-1][3]

    cw = [weight(t) for t in toks]
    ct = sum(cw)
    acc, out = 0.0, []
    for x in cw:
        out.append(t_of(acc / ct))
        acc += x
    return out


def voiced_mask(wav):
    hop = 160  # 10 ms @ 16 kHz
    n = len(wav) // hop
    if n < 10:
        return None
    fr = wav[:n * hop].reshape(n, hop)
    db = 20 * np.log10(np.sqrt((fr ** 2).mean(1)) + 1e-6)
    lo, hi = np.percentile(db, 10), np.percentile(db, 95)
    lo = max(lo, hi - 50)  # digital silence (timeline gaps) must not make room noise count as voice
    if hi - lo < 8:
        return None
    v = db > lo + 0.3 * (hi - lo)
    vv = v.copy()
    i = 0
    while i < n:  # close pauses shorter than 120 ms
        if not v[i]:
            j = i
            while j < n and not v[j]:
                j += 1
            if 0 < i and j < n and (j - i) < 12:
                vv[i:j] = True
            i = j
        else:
            i += 1
    if vv.mean() < 0.05:
        return None
    return vv


def mode_voiced(toks, wav, t0, t1, wav_t0):
    vv = voiced_mask(wav)
    if vv is None:
        return None
    n = len(vv)
    times = wav_t0 + (np.arange(n) + 0.5) * 0.01
    vt = times[(times >= t0) & (times <= t1) & vv]
    if len(vt) < 10:
        return None
    cw = [weight(t) for t in toks]
    ct = sum(cw)
    acc, out = 0.0, []
    for x in cw:
        out.append(float(vt[min(len(vt) - 1, int(len(vt) * acc / ct))]))
        acc += x
    return out


class Whisper:
    def __init__(self, cfg):
        self.model = None
        if not cfg.get("enabled", True):
            return
        name = cfg.get("model", "large-v3-turbo")
        try:
            from faster_whisper import WhisperModel
        except Exception as ex:
            log("Whisper unavailable (%s) - using loudness-based timing" % ex)
            return
        dev = cfg.get("device", "auto")
        attempts = [(name, dev, "float16" if dev in ("cuda", "auto") else "int8")]
        if dev != "cpu":
            attempts.append((name, "cpu", "int8"))
        last = None
        for n, d, ct in attempts:
            try:
                self.model = WhisperModel(n, device=d, compute_type=ct)
                log("Whisper ready: %s (%s, %s)" % (n, d, ct))
                return
            except Exception as ex:
                last = ex
        log("Could not load Whisper model '%s' (%s) - using loudness-based timing" % (name, last))

    def words(self, wav, lang):
        """[(start, end, word)] for the whole recording, and the language."""
        segs, info = self.model.transcribe(
            wav, language=(None if lang in (None, "", "auto") else lang), word_timestamps=True,
            vad_filter=True, beam_size=5, condition_on_previous_text=False)
        out = []
        for sg in segs:
            out += [(w.start, w.end, w.word.strip()) for w in (sg.words or []) if w.word.strip()]
            progress(0.1 + 0.35 * min(1.0, sg.end * SR / len(wav)))
        return out, info.language


def time_words(job, caps):
    ff, cfg, pad = job.get("ffmpeg", "ffmpeg"), job.get("whisper", {}), 0.25
    # Rebuild the timeline audio around the captions, so Whisper runs once instead of once per caption.
    base = max(0.0, min(c["start"] for c in caps) - pad)
    tl = np.zeros(int((max(c["end"] for c in caps) + pad - base) * SR) + 1, np.float32)
    heard = [False] * len(caps)
    for ci, c in enumerate(caps):
        for path, src, a, b in pick_audio(job, c["start"] - pad, c["end"] + pad):
            try:
                wav = read_audio(ff, path, src, b - a)
            except Exception as ex:
                log("caption %d audio problem: %s" % (ci + 1, ex))
                continue
            i = int(round((a - base) * SR))
            wav = wav[:len(tl) - i]
            tl[i:i + len(wav)] = wav
            heard[ci] = heard[ci] or len(wav) > 0
        progress(0.1 * (ci + 1) / len(caps))
    spoken, dl = [], ""
    if any(heard):
        wh = Whisper(cfg)
        if wh.model is not None:
            try:
                spoken, dl = wh.words(tl, cfg.get("language", "auto"))
                spoken = [(a + base, b + base, w) for a, b, w in spoken]
            except Exception as ex:
                log("Whisper failed (%s) - using loudness-based timing" % ex)
    for ci, c in enumerate(caps):
        toks = tokenize(c["text"])
        t0, t1 = c["start"], c["end"]
        method, starts, note = "even", None, ""
        if heard[ci]:
            sp = [w for w in spoken if t0 - 0.05 <= (w[0] + w[1]) / 2 <= t1 + 0.05]
            if sp:
                sim = SequenceMatcher(None, norm(" ".join(toks)), norm("".join(w[2] for w in sp))).ratio()
                if sim >= 0.55:
                    starts, method = mode_aligned(toks, sp, t0, t1), "aligned"
                else:
                    starts, method = mode_anchored(toks, sp, t0, t1), "anchored"
                note = "speech=%s sim=%.2f" % (dl, sim)
            else:
                i = max(0, int(round((t0 - pad - base) * SR)))
                starts = mode_voiced(toks, tl[i:int((t1 + pad - base) * SR)], t0, t1, base + i / SR)
                if starts:
                    method = "voiced"
        if starts is None:
            starts = fill_gaps([None] * len(toks), [weight(t) for t in toks], t0, t1)
        fixed, prev = [], t0 - 0.04
        for s in starts:  # monotonic, inside the caption, minimum step
            s = min(max(s, prev + 0.04), t1 - 0.02)
            fixed.append(s)
            prev = s
        c["tokens"], c["starts"], c["method"] = toks, fixed, method
        log("caption %d/%d [%s] %s %s" % (ci + 1, len(caps), method, note, c["text"][:40]))
    progress(0.45)
    return caps


# ------------------------------------------------------------------ chunking
# Splits long captions into short chunks (max words / max letters). The same
# algorithm lives in client/chunk.js so the panel preview matches exactly.
SENT_END = re.compile(r"[.!?\u3002\uff01\uff1f\u2026]+[\"'\u201d\u2019)\]]*$")


def _fits(g, mw, mc):
    return (not mw or len(g) <= mw) and (not mc or len(join(g)) <= mc)


def _split_n(s, n):
    if n <= 1:
        return [s]
    cum = [0]
    for t in s:
        cum.append(cum[-1] + len(t) + 1)
    total, cuts, prev = cum[-1], [], 0
    for k in range(1, n):
        target = total * k / n
        best, bd = None, None
        for i in range(prev + 1, len(s) - (n - k) + 1):
            d = abs(cum[i] - target)
            if bd is None or d < bd:
                best, bd = i, d
        cuts.append(best)
        prev = best
    out, a = [], 0
    for c in cuts + [len(s)]:
        out.append(s[a:c])
        a = c
    return out


def _balanced(s, mw, mc):
    n = 1
    if mw:
        n = max(n, math.ceil(len(s) / mw))
    if mc:
        n = max(n, math.ceil(len(join(s)) / mc))
    n = min(n, len(s))
    while True:
        groups = _split_n(s, n)
        if n >= len(s) or all(_fits(g, mw, mc) for g in groups):
            return groups
        n += 1


def chunk_tokens(toks, mw, mc):
    if not mw and not mc:
        return [toks]
    sentences, cur = [], []
    for t in toks:
        cur.append(t)
        if SENT_END.search(t):
            sentences.append(cur)
            cur = []
    if cur:
        sentences.append(cur)
    pieces = []
    for sn in sentences:
        pieces += [sn] if _fits(sn, mw, mc) else _balanced(sn, mw, mc)
    out, cur = [], []
    for p in pieces:
        if cur and _fits(cur + p, mw, mc):
            cur = cur + p
        else:
            if cur:
                out.append(cur)
            cur = p
    if cur:
        out.append(cur)
    return out


def apply_chunking(caps, mw, mc):
    if not mw and not mc:
        return caps
    out = []
    for c in caps:
        groups = chunk_tokens(c["tokens"], mw, mc)
        if len(groups) == 1:
            out.append(c)
            continue
        a = 0
        for gi, g in enumerate(groups):
            b = a + len(g)
            starts = c["starts"][a:b]
            s0 = c["start"] if gi == 0 else starts[0]
            if gi == len(groups) - 1:
                e0 = c["end"]
            else:
                nxt = c["starts"][b]
                dur = 0.30 + 0.12 * weight(c["tokens"][b - 1])
                e0 = min(nxt, max(c["starts"][b - 1] + dur, s0 + 0.35))
            e0 = max(e0, s0 + 0.05)
            out.append({"start": s0, "end": e0, "text": join(g), "tokens": g, "starts": starts, "method": c["method"]})
            a = b
    return out


# -------------------------------------------------------------------- render
# Measured from the reference GIF (50 fps): the text drops slightly, overshoots
# downward (~0.28 x font size) and settles in ~180 ms; the active word turns
# yellow instantly; the exit is ~120 ms of shrink (to ~70 %), blur and fade.
ENTER = [(0.00, -0.13), (0.04, -0.07), (0.07, 0.05), (0.09, 0.28), (0.12, 0.22), (0.15, 0.12), (0.18, 0.0)]
ENTER_DUR, EXIT_DUR = 0.18, 0.12


def enter_dy(tau):
    if tau >= ENTER_DUR:
        return 0.0
    for (ta, da), (tb, db) in zip(ENTER, ENTER[1:]):
        if ta <= tau <= tb:
            u = (tau - ta) / (tb - ta)
            u = (1 - math.cos(math.pi * u)) / 2
            return da + (db - da) * u
    return 0.0


class Styler:
    def __init__(self, job):
        st = job["style"]
        self.W, self.H = job["width"], job["height"]
        self.fs = int(round(self.W * st.get("fontSizePct", 7.4) / 100))
        self.font = ImageFont.truetype(st["fontPath"], self.fs)
        self.maxw = self.W * st.get("maxWidthPct", 82) / 100
        self.cy = self.H * st.get("yPct", 66) / 100
        self.white = (255, 255, 255, 255)
        h = st.get("highlight", "#FFD400").lstrip("#")
        self.hi = tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (255,)
        self.stroke = max(2, int(round(self.fs * 0.075)))
        self.lh = int(self.fs * float(st.get("lineHeight", 1.28)))
        self.upper = st.get("uppercase", True)
        self.pad = int(self.fs * 0.9)
        self.cache = {}

    def missing(self, caps):
        """Visible characters the font cannot draw (they would render as empty boxes)."""
        text = "".join(c["text"] for c in caps)
        box = bytes(self.font.getmask("\uffff"))
        return [ch for ch in sorted(set(text.upper() if self.upper else text))
                if unicodedata.category(ch)[0] not in "CMZ" and bytes(self.font.getmask(ch)) == box]

    def layout(self, toks):
        toks = [t.upper() if self.upper else t for t in toks]
        space = self.font.getlength(" ")
        gap = [space if i and sep(toks[i - 1], t) else 0 for i, t in enumerate(toks)]  # before each token
        wid = [self.font.getlength(t) + 2 * self.stroke for t in toks]
        lines, cur, cw = [], [], 0.0
        for i, w in enumerate(wid):
            add = w + (gap[i] if cur else 0)
            if cur and cw + add > self.maxw:
                lines.append(cur)
                cur, cw = [i], w
            else:
                cur.append(i)
                cw += add
        if cur:
            lines.append(cur)
        lh = self.lh
        widths = [sum(wid[i] for i in ln) + sum(gap[i] for i in ln[1:]) for ln in lines]
        bw = int(math.ceil(max(widths)))
        pos = {}
        for li, ln in enumerate(lines):
            x = (bw - widths[li]) / 2
            for i in ln:
                x += gap[i] if i != ln[0] else 0
                pos[i] = (x + self.stroke, li * lh + self.fs * 0.06)
                x += wid[i]
        return {"toks": toks, "pos": pos, "bw": bw, "bh": lh * len(lines)}

    def layer(self, lay, active):
        key = (id(lay), active)
        if key in self.cache:
            return self.cache[key]
        P = self.pad
        im = Image.new("RGBA", (lay["bw"] + 2 * P, lay["bh"] + 2 * P), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        for i, t in enumerate(lay["toks"]):
            x, y = lay["pos"][i]
            d.text((P + x, P + y), t, font=self.font, fill=(self.hi if i == active else self.white),
                   stroke_width=self.stroke, stroke_fill=(0, 0, 0, 255))
        sh = im.split()[3].filter(ImageFilter.GaussianBlur(self.fs * 0.06)).point(lambda v: int(v * 0.8))
        shadow = Image.new("RGBA", im.size, (0, 0, 0, 0))
        shadow.putalpha(sh)
        off = Image.new("RGBA", im.size, (0, 0, 0, 0))
        off.paste(shadow, (0, int(self.fs * 0.07)))
        out = Image.alpha_composite(off, im)
        if len(self.cache) > 300:
            self.cache.clear()
        self.cache[key] = out
        return out

    def frame(self, lay, active, dy, scale, blur, alpha):
        im = self.layer(lay, active)
        if abs(scale - 1) > 1e-3:
            im = im.resize((max(1, int(im.width * scale)), max(1, int(im.height * scale))), Image.BICUBIC)
        if blur > 0.2:
            im = im.convert("RGBa").filter(ImageFilter.GaussianBlur(blur)).convert("RGBA")
        if alpha < 0.999:
            r, g, b, a = im.split()
            im = Image.merge("RGBA", (r, g, b, a.point(lambda v: int(v * alpha))))
        canvas = Image.new("RGBA", (self.W, self.H), (0, 0, 0, 0))
        x = int(round(self.W / 2 - im.width / 2))
        y = int(round(self.cy + dy * self.fs - im.height / 2))
        canvas.alpha_composite(im, (max(0, x), max(0, y)), (max(0, -x), max(0, -y)))
        return canvas.tobytes()


def state_at(c, t):
    s, e = c["start"], c["end"]
    act = 0
    for i, st in enumerate(c["starts"]):
        if st <= t + 1e-6:
            act = i
    dy = enter_dy(t - s)
    scale, blur, alpha = 1.0, 0.0, 1.0
    if t > e - EXIT_DUR:
        p = min(1.0, max(0.0, (t - (e - EXIT_DUR)) / EXIT_DUR))
        scale, alpha, blur = 1 - 0.30 * p * p, 1 - 0.88 * p, 0.11 * p  # blur in font-size units
    return act, dy, scale, blur, alpha


def group_runs(caps, gap):
    runs = []
    for c in caps:
        if runs and c["start"] - runs[-1][-1]["end"] <= gap:
            runs[-1].append(c)
        else:
            runs.append([c])
    return runs


def render_run(job, sty, run, fps, out_path, frame_sink=None):
    sty.cache.clear()  # keyed by id(layout), and ids are reused once the previous run is freed
    t_a, t_b = run[0]["start"], run[-1]["end"]
    n = int(math.ceil((t_b - t_a) * float(fps))) + 1
    lays = [sty.layout(c["tokens"]) for c in run]
    blank = bytes(sty.W * sty.H * 4)
    proc = None
    if frame_sink is None:
        cmd = [job.get("ffmpeg", "ffmpeg"), "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba",
               "-s", "%dx%d" % (sty.W, sty.H), "-r", str(fps), "-i", "-",
               "-vf", "scale=out_color_matrix=bt709,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709",
               "-c:v", "prores_ks", "-profile:v", "4",
               "-pix_fmt", "yuva444p10le", "-alpha_bits", "16", "-vendor", "apl0", out_path]
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, creationflags=NOWIN)
        sink = proc.stdin.write
    else:
        sink = frame_sink
    last_key, last_bytes = None, None
    for k in range(n):
        t = t_a + k / float(fps)
        ci = None
        for i, c in enumerate(run):
            if c["start"] - 1e-6 <= t < c["end"] - 1e-6:
                ci = i
        if ci is None:
            key, data = "blank", blank
        else:
            act, dy, sc, bl, al = state_at(run[ci], t)
            key = (ci, act, round(dy, 3), round(sc, 3), round(bl, 3), round(al, 3))
            data = last_bytes if key == last_key else sty.frame(lays[ci], act, dy, sc, bl * sty.fs, al)
        last_key, last_bytes = key, data
        sink(data)
    if proc:
        proc.stdin.close()
        proc.wait()
        if proc.returncode:
            raise RuntimeError("ffmpeg failed (code %s)" % proc.returncode)
    return {"file": out_path, "start": t_a, "end": t_a + n / float(fps), "frames": n}


# ---------------------------------------------------------------------- main
def main(job_path):
    job = json.load(open(job_path, "r", encoding="utf-8"))
    fps = Fraction(str(job["fps"])).limit_denominator(100000)
    caps = parse_srt(job["srt"])
    r = job.get("range")
    if r:
        caps = [c for c in caps if c["end"] > r["start"] + 1e-3 and c["start"] < r["end"] - 1e-3]
    if not caps:
        raise SystemExit("No captions found in the chosen range.")
    if not shutil.which(job.get("ffmpeg", "ffmpeg")):
        raise SystemExit("ffmpeg not found. Install it or set its path under Setup.")
    sty = Styler(job)
    missing = sty.missing(caps)
    if missing:
        raise SystemExit("The font has no characters for: %s  Pick another font under Style." % "".join(missing[:20]))
    log("%d captions" % len(caps))
    out_dir = job["outDir"]
    os.makedirs(out_dir, exist_ok=True)
    time_words(job, caps)
    st = job.get("style", {})
    n0 = len(caps)
    caps = apply_chunking(caps, int(st.get("maxWords", 0) or 0), int(st.get("maxChars", 0) or 0))
    if len(caps) != n0:
        log("split %d captions into %d short chunks" % (n0, len(caps)))
    json.dump([{k: c[k] for k in ("start", "end", "text", "tokens", "starts", "method")} for c in caps],
              open(os.path.join(out_dir, "word_timing.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    runs = group_runs(caps, float(job.get("mergeGap", 0.6)))
    res, stamp = [], job.get("stamp", "kc")
    for ri, run in enumerate(runs):
        p = os.path.join(out_dir, "%s_%02d.mov" % (stamp, ri + 1))
        log("rendering overlay %d/%d (%d captions)" % (ri + 1, len(runs), len(run)))
        res.append(render_run(job, sty, run, fps, p))
        progress(0.45 + 0.55 * (ri + 1) / len(runs))
    print("RESULT " + json.dumps({"clips": res, "timing": os.path.join(out_dir, "word_timing.json")}), flush=True)


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except SystemExit as e:
        print("ERROR " + str(e), flush=True)
        sys.exit(1)
    except Exception as e:
        import traceback
        traceback.print_exc()
        print("ERROR " + repr(e), flush=True)
        sys.exit(1)
