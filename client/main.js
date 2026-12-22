/* Karaoke Captions - panel logic (CEP + Node) */
(function () {
  var cs = window.__adobe_cep__, fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
  KCPython.fixPath(process);
  var $ = function (id) { return document.getElementById(id); };
  var scan = null, running = false;
  var seq = { w: 1080, h: 1920 }, srtLines = [], chunks = [], pvIndex = 0, pvActive = 0, backdrop = null, fontName = "KCFont0", fontOK = false, fontCount = 0;
  var SAMPLE = "I think the next question is about the new game";

  function extRoot() {
    var p = decodeURIComponent(cs.getSystemPath("extension")).replace(/^file:\/\//, "");
    if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return p;
  }
  function fileUrl(p) {
    p = p.replace(/\\/g, "/");
    var u = encodeURI(p).replace(/#/g, "%23");
    return /^[A-Za-z]:/.test(p) ? "file:///" + u : "file://" + u;
  }
  function evalJS(code) { return new Promise(function (res) { cs.evalScript(code, res); }); }
  function log(msg, cls) {
    var d = $("log"), s = document.createElement("div"); if (cls) s.className = cls; s.textContent = msg; d.appendChild(s); d.scrollTop = d.scrollHeight;
  }
  function pct(x) { $("bar").firstChild.style.width = Math.round(x * 100) + "%"; }
  function pick(opts, cb) {
    var r = window.cep.fs.showOpenDialogEx(false, !!opts.dir, opts.title || "Select", "", opts.types || []);
    if (r && r.data && r.data.length) cb(r.data[0]);
  }

  // ------------------------------------------------------------------ settings
  var FIELDS = ["srt", "audioSrc", "audioFile", "audioOff", "lang", "font", "fs", "y", "mw", "lh", "mxw", "mxc", "hi", "py", "ff", "wmodel", "dev", "outdir"];
  var CHECKS = ["wh", "up"];
  var MODEL_HINT = {
    "large-v3-turbo": "Best balance: nearly large-v3 quality at several times the speed. Whisper only has to find word timing here, so this is plenty.",
    "large-v3": "Most accurate, especially for Japanese/Korean/Chinese speech under a translated subtitle. Slowest.",
    "distil-large-v3": "Very fast and accurate, but English speech only.",
    "medium": "Lighter model for weaker GPUs or CPU.",
    "small": "Light model. Recommended on a Mac (CPU).",
    "base": "Tiny and quick. Good for testing the panel, timing is rougher."
  };
  var FMT = {
    fs: function (v) { return (+v).toFixed(1) + "%"; }, y: function (v) { return v + "%"; }, mw: function (v) { return v + "%"; },
    lh: function (v) { return (+v).toFixed(2); }, mxw: function (v) { return +v ? v : "off"; }, mxc: function (v) { return +v ? v : "off"; }
  };
  function showHint() { $("modelHint").textContent = MODEL_HINT[$("wmodel").value] || ""; }
  function showVals() { Object.keys(FMT).forEach(function (k) { $(k + "_v").textContent = FMT[k]($(k).value); }); }
  function save() {
    var o = {}; FIELDS.forEach(function (k) { o[k] = $(k).value; }); CHECKS.forEach(function (k) { o[k] = $(k).checked; });
    o.range = document.querySelector("input[name=range]:checked").value;
    try { localStorage.setItem("kc.settings.v2", JSON.stringify(o)); } catch (e) {}
  }
  function load() {
    $("font").value = path.join(extRoot(), "fonts", "Montserrat-ExtraBold.ttf");
    $("outdir").value = path.join(os.homedir(), "Documents", "KaraokeCaptions");
    try {
      var o = JSON.parse(localStorage.getItem("kc.settings.v2") || "{}");
      FIELDS.forEach(function (k) { if (o[k] !== undefined && o[k] !== "") $(k).value = o[k]; });
      CHECKS.forEach(function (k) { if (o[k] !== undefined) $(k).checked = o[k]; });
      if (o.range) document.querySelector("input[name=range][value=" + o.range + "]").checked = true;
    } catch (e) {}
    syncAudio(); showVals(); showHint(); loadSrt(); loadFont();
  }
  function syncAudio() {
    var f = $("audioSrc").value === "file"; $("fileRow").style.display = f ? "flex" : "none"; $("offRow").style.display = f ? "flex" : "none";
  }

  // ------------------------------------------------------------------- preview
  function parseSrt(txt) {
    var out = [];
    txt.replace(/\r/g, "").split(/\n\s*\n/).forEach(function (b) {
      var lines = b.split("\n").filter(function (l) { return l.trim(); }), i = -1, j;
      for (j = 0; j < lines.length; j++) if (lines[j].indexOf("-->") >= 0) { i = j; break; }
      if (i < 0) return;
      var t = lines.slice(i + 1).join(" ").replace(/<[^>]+>|\{\\[^}]*\}/g, "").replace(/\s+/g, " ").trim();
      if (t) out.push(t);
    });
    return out;
  }
  function loadSrt() {
    srtLines = [];
    var p = $("srt").value.trim();
    try { if (p && fs.existsSync(p)) srtLines = parseSrt(fs.readFileSync(p, "utf8")).slice(0, 400); } catch (e) {}
    rebuild();
  }
  function rebuild() {
    var mw = +$("mxw").value, mc = +$("mxc").value, src = srtLines.length ? srtLines : [SAMPLE];
    chunks = [];
    src.forEach(function (t) { KCChunk.chunk(KCChunk.tokenize(t), mw, mc).forEach(function (g) { chunks.push(g); }); });
    if (pvIndex >= chunks.length) pvIndex = Math.max(0, chunks.length - 1);
    draw();
  }
  function loadFont() {
    var p = $("font").value;
    if (!p || !fs.existsSync(p)) { fontOK = false; draw(); return; }
    var name = "KCFont" + (++fontCount), f = new FontFace(name, 'url("' + fileUrl(p) + '")');
    f.load().then(function () { document.fonts.add(f); fontName = name; fontOK = true; draw(); })
      .catch(function () { fontOK = false; draw(); });
  }

  // Mirrors Styler.layout / Styler.layer in engine/karaoke_engine.py
  function draw() {
    var cv = $("cv"), W = seq.w, H = seq.h;
    var k = Math.min(Math.min(window.innerWidth - 24, 330) / W, 250 / H), cw = Math.round(W * k), ch = Math.round(H * k), dpr = window.devicePixelRatio || 1;
    cv.style.width = cw + "px"; cv.style.height = ch + "px"; cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
    var ctx = cv.getContext("2d"), sc = (cv.width / W);
    ctx.setTransform(sc, 0, 0, sc, 0, 0);
    if (backdrop) ctx.drawImage(backdrop, 0, 0, W, H);
    else { var g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#4a505c"); g.addColorStop(1, "#1d2026"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }

    var toks = (chunks[pvIndex] || []).slice();
    if (!toks.length) { $("pvinfo").textContent = "Nothing to preview"; return; }
    if ($("up").checked) toks = toks.map(function (t) { return t.toUpperCase(); });
    if (pvActive >= toks.length) pvActive = 0;
    var fsz = Math.round(W * (+$("fs").value) / 100), stroke = Math.max(2, Math.round(fsz * 0.075)), lh = Math.floor(fsz * (+$("lh").value));
    var maxw = W * (+$("mw").value) / 100, cy = H * (+$("y").value) / 100;
    ctx.font = fsz + "px " + (fontOK ? fontName + "," : "") + "'Arial Black',Arial,sans-serif";
    ctx.textBaseline = "alphabetic"; ctx.lineJoin = "round"; ctx.miterLimit = 2;
    var space = ctx.measureText(" ").width, gap = toks.map(function (t, j) { return j && KCChunk.sep(toks[j - 1], t) ? space : 0; });
    var wid = toks.map(function (t) { return ctx.measureText(t).width + 2 * stroke; });
    var lines = [], cur = [], cwid = 0, i, li;
    for (i = 0; i < wid.length; i++) {
      var add = wid[i] + (cur.length ? gap[i] : 0);
      if (cur.length && cwid + add > maxw) { lines.push(cur); cur = [i]; cwid = wid[i]; } else { cur.push(i); cwid += add; }
    }
    if (cur.length) lines.push(cur);
    var widths = lines.map(function (ln) { return ln.reduce(function (a, j, n) { return a + wid[j] + (n ? gap[j] : 0); }, 0); });
    var bw = Math.ceil(Math.max.apply(null, widths)), bh = lh * lines.length, left = W / 2 - bw / 2, top = cy - bh / 2;
    var asc = ctx.measureText("M").fontBoundingBoxAscent || fsz * 0.968, pos = [];
    for (li = 0; li < lines.length; li++) {
      var x = (bw - widths[li]) / 2;
      lines[li].forEach(function (j, n) { if (n) x += gap[j]; pos[j] = [left + x + stroke, top + li * lh + fsz * 0.06 + asc]; x += wid[j]; });
    }
    // outline + shadow pass, then fill pass
    ctx.save(); ctx.lineWidth = stroke * 2; ctx.strokeStyle = "#000"; ctx.shadowColor = "rgba(0,0,0,0.8)";
    ctx.shadowBlur = fsz * 0.12 * sc; ctx.shadowOffsetY = fsz * 0.07 * sc;
    toks.forEach(function (t, j) { ctx.strokeText(t, pos[j][0], pos[j][1]); });
    ctx.restore();
    toks.forEach(function (t, j) { ctx.fillStyle = j === pvActive ? $("hi").value : "#fff"; ctx.fillText(t, pos[j][0], pos[j][1]); });

    var letters = KCChunk.letters(chunks[pvIndex]);
    $("pvinfo").textContent = "chunk " + (pvIndex + 1) + "/" + chunks.length + " · " + toks.length + " words · " + letters + " letters" +
      (fontOK ? "" : " · font not loaded") + " · click = next word";
  }

  // ------------------------------------------------------------ events/buttons
  document.addEventListener("input", function (e) {
    if (e.target.type === "range" || e.target.type === "color" || e.target.type === "checkbox") { showVals(); rebuild(); }
    save();
  });
  document.addEventListener("change", function (e) {
    syncAudio(); save(); showHint();
    if (e.target.id === "srt") loadSrt();
    if (e.target.id === "font") loadFont();
  });
  window.addEventListener("resize", draw);
  $("cv").onclick = function () { pvActive++; draw(); };
  $("prev").onclick = function () { if (pvIndex > 0) { pvIndex--; pvActive = 0; draw(); } };
  $("next").onclick = function () { if (pvIndex < chunks.length - 1) { pvIndex++; pvActive = 0; draw(); } };
  $("plain").onclick = function () { backdrop = null; draw(); };
  $("grab").onclick = function () {
    // One fixed name, so there is never more than a single frame file. Premiere adds .png itself.
    var dir = path.join(os.tmpdir(), "KaraokeCaptionsFrames"), base = "temp_karaokecaptions_grabframe", out = path.join(dir, base);
    try { fs.mkdirSync(dir, { recursive: true }); fs.readdirSync(dir).forEach(function (n) { try { fs.unlinkSync(path.join(dir, n)); } catch (e) {} }); } catch (e) {}
    $("pvinfo").textContent = "Grabbing frame…"; $("grab").disabled = true;
    function done(msg) { $("grab").disabled = false; if (msg) $("pvinfo").textContent = msg; }
    evalJS("kc_frame(" + JSON.stringify(out) + ")").then(function (r) {
      var o = {}; try { o = JSON.parse(r); } catch (e) {}
      if (o.error || !o.ok) { done("Could not grab a frame (" + (o.error || r) + ")"); return; }
      var tries = 0, lastSize = -1, t = setInterval(function () {
        tries++;
        var f = KCFrame.find(fs, path, dir, base);
        if (f.file && f.size === lastSize) {           // file exists and stopped growing
          clearInterval(t);
          var png = f.file;
          if (!/\.png$/i.test(png)) { try { fs.renameSync(png, out + ".png"); png = out + ".png"; } catch (e) {} }  // keep it a single file
          var img = new Image();
          img.onload = function () { backdrop = img; draw(); done(); };
          img.onerror = function () { done("Frame was exported but could not be loaded: " + f.file); };
          img.src = fileUrl(png) + "?" + Date.now();
        } else {
          lastSize = f.file ? f.size : -1;
          if (tries > 80) { clearInterval(t); done("Frame export timed out. Files seen in " + dir + ": " + (f.names.join(", ") || "none")); }
        }
      }, 150);
    });
  };
  $("srtBrowse").onclick = function () { pick({ title: "Select SRT", types: ["srt"] }, function (p) { $("srt").value = p; save(); loadSrt(); }); };
  $("audioBrowse").onclick = function () { pick({ title: "Select media" }, function (p) { $("audioFile").value = p; save(); }); };
  $("fontBrowse").onclick = function () { pick({ title: "Select font", types: ["ttf", "otf"] }, function (p) { $("font").value = p; save(); loadFont(); }); };
  $("outBrowse").onclick = function () { pick({ title: "Output folder", dir: true }, function (p) { $("outdir").value = p; save(); }); };

  // ------------------------------------------------------------ timeline scan
  function doScan() {
    return evalJS("kc_scan()").then(function (r) {
      var o; try { o = JSON.parse(r); } catch (e) { o = { error: "Could not talk to Premiere (" + r + ")" }; }
      if (o.error) { $("seqinfo").textContent = o.error; $("seqinfo").className = "info err"; scan = null; return null; }
      scan = o; $("seqinfo").className = "info"; seq = { w: o.width, h: o.height }; draw();
      var t = $("trk"), want = t.value; t.innerHTML = '<option value="-1">Auto (top track)</option>';
      for (var i = 0; i < o.videoTracks; i++) { var op = document.createElement("option"); op.value = i; op.textContent = "V" + (i + 1); t.appendChild(op); }
      t.value = +want < o.videoTracks ? want : "-1";
      $("seqinfo").textContent = o.name + " · " + o.width + "×" + o.height + " · " + o.fps.toFixed(3) + " fps · " + o.clips.length + " audio clip(s)" +
        (o.selStart !== null ? " · selection " + o.selStart.toFixed(1) + "–" + o.selEnd.toFixed(1) + "s" : "") +
        (o.hasInOut ? " · In/Out " + o.inSec.toFixed(1) + "–" + o.outSec.toFixed(1) + "s" : "");
      (o.warnings || []).forEach(function (w) { log(w, "err"); });
      return o;
    });
  }
  $("scan").onclick = doScan;

  // ------------------------------------------------------------------ generate
  $("go").onclick = function () {
    if (running) return; save(); running = true; $("go").disabled = true; $("log").innerHTML = ""; pct(0);
    run().catch(function (e) { log(String(e && e.message || e), "err"); }).then(function () { running = false; $("go").disabled = false; });
  };

  // Starts the Python engine on a job file and resolves with its RESULT.
  function runEngine(jobPath) {
    return new Promise(function (resolve, reject) {
      var py = cp.spawn(KCPython.cmd($("py").value.trim(), process.platform, os.homedir(), fs, path), [path.join(extRoot(), "engine", "karaoke_engine.py"), jobPath], { windowsHide: true, env: Object.assign({}, process.env, { PYTHONIOENCODING: "utf-8" }) });
      var buf = "", result = null, errText = null;
      function line(l) {
        if (l.indexOf("LOG ") === 0) log(l.slice(4));
        else if (l.indexOf("PROGRESS ") === 0) pct(parseFloat(l.slice(9)));
        else if (l.indexOf("RESULT ") === 0) result = JSON.parse(l.slice(7));
        else if (l.indexOf("ERROR ") === 0) errText = l.slice(6);
        else if (l.trim()) log(l, "err");
      }
      py.stdout.on("data", function (d) { buf += d.toString("utf8"); var p; while ((p = buf.indexOf("\n")) >= 0) { line(buf.slice(0, p).replace(/\r$/, "")); buf = buf.slice(p + 1); } });
      py.stderr.on("data", function (d) { String(d).split(/\r?\n/).forEach(function (l) { if (l.trim()) log(l, "err"); }); });
      py.on("error", function (e) { reject(new Error("Could not start Python (" + e.message + "). Set the Python path under Setup.")); });
      py.on("close", function (code) {
        if (errText || code !== 0 || !result) return reject(new Error(errText || ("Engine stopped with code " + code)));
        resolve(result);
      });
    });
  }

  function run() {
    var srt = $("srt").value.trim();
    if (!srt || !fs.existsSync(srt)) return Promise.reject(new Error("Pick the exported SRT file first."));
    if (!fs.existsSync($("font").value)) return Promise.reject(new Error("Font file not found."));
    if ($("audioSrc").value === "file" && !fs.existsSync($("audioFile").value)) return Promise.reject(new Error("Media file not found. Pick it under Word timing."));
    return doScan().then(function (o) {
      if (!o) throw new Error("Scan failed - open a sequence and try again.");
      var rangeMode = document.querySelector("input[name=range]:checked").value, range = null;
      if (rangeMode === "selected") {
        if (o.selStart === null) throw new Error("No clip is selected in the timeline. Select the clip(s) the captions sit over (caption clips themselves are not readable by Premiere's scripting API).");
        range = { start: o.selStart, end: o.selEnd };
      } else if (rangeMode === "inout") {
        if (!o.hasInOut) throw new Error("No In/Out range is set on the sequence.");
        range = { start: o.inSec, end: o.outSec };
      }
      var stamp = "kc" + Date.now(), outDir = path.join($("outdir").value, o.name.replace(/[^\w\-]+/g, "_")), job = {
        srt: srt, fps: o.fpsFrac, width: o.width, height: o.height, outDir: outDir, stamp: stamp, range: range, ffmpeg: $("ff").value || "ffmpeg",
        audio: $("audioSrc").value === "file" ? { file: $("audioFile").value, offset: parseFloat($("audioOff").value) || 0 } : { clips: o.clips },
        whisper: { enabled: $("wh").checked, model: $("wmodel").value || "large-v3-turbo", device: $("dev").value, language: $("lang").value },
        style: {
          fontPath: $("font").value, fontSizePct: +$("fs").value, yPct: +$("y").value, maxWidthPct: +$("mw").value, lineHeight: +$("lh").value,
          maxWords: +$("mxw").value, maxChars: +$("mxc").value, highlight: $("hi").value, uppercase: $("up").checked
        }
      };
      fs.mkdirSync(outDir, { recursive: true });
      var jobPath = path.join(outDir, stamp + "_job.json"); fs.writeFileSync(jobPath, JSON.stringify(job, null, 1));
      log("Working…  (first run loads the Whisper model, this can take a moment)");
      return runEngine(jobPath).then(function (res) {
        pct(1);
        var runs = res.clips.map(function (c) { return [c.file, c.start, c.end].join("|"); }).join(";");
        log("Placing " + res.clips.length + " overlay clip(s) on the timeline…");
        return evalJS("kc_place(" + JSON.stringify(runs) + "," + $("trk").value + "," + JSON.stringify(o.id) + ")").then(function (r) {
          var p; try { p = JSON.parse(r); } catch (e) { throw new Error("Premiere said: " + r); }
          if (p.error) throw new Error(p.error + "\nOverlay files are kept in: " + outDir);
          log("Done - " + p.placed + " clip(s) placed on V" + p.track + ".", "ok");
          if (p.missing && p.missing.length) log("Could not find after import: " + p.missing.join(", "), "err");
          log("Word timing saved: " + res.timing);
        });
      });
    });
  }
  load();
})();
