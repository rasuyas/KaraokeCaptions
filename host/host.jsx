// Karaoke Captions - ExtendScript host (Premiere Pro)
var KC_TICKS = 254016000000;

function kcJ(o) {
  var t = typeof o, i, a;
  if (o === null || o === undefined) return "null";
  if (t === "number") return isFinite(o) ? String(o) : "null";
  if (t === "boolean") return o ? "true" : "false";
  if (t === "string") {
    return '"' + o.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t") + '"';
  }
  if (o instanceof Array) { a = []; for (i = 0; i < o.length; i++) a.push(kcJ(o[i])); return "[" + a.join(",") + "]"; }
  a = []; for (i in o) if (o.hasOwnProperty(i)) a.push(kcJ(i) + ":" + kcJ(o[i]));
  return "{" + a.join(",") + "}";
}

function kcSecs(t) { try { return t.seconds === undefined ? null : t.seconds; } catch (e) { return null; } }

// Reads sequence size / fps / audio clips / in-out range / selected-clip range.
function kc_scan() {
  try {
    var seq = app.project.activeSequence;
    if (!seq) return kcJ({ error: "No active sequence. Click the timeline first." });
    var tb = parseFloat(seq.timebase);
    var info = {
      id: String(seq.sequenceID), name: String(seq.name), width: seq.frameSizeHorizontal, height: seq.frameSizeVertical,
      fps: KC_TICKS / tb, fpsFrac: KC_TICKS + "/" + tb,
      videoTracks: seq.videoTracks.numTracks, clips: [], warnings: []
    };
    var end = kcSecs(seq.end); if (end === null) end = parseFloat(seq.end) / KC_TICKS;
    // audio clips (unmuted tracks only)
    var t, c, trk, clip, p;
    for (t = 0; t < seq.audioTracks.numTracks; t++) {
      trk = seq.audioTracks[t];
      try { if (trk.isMuted()) continue; } catch (e1) {}
      for (c = 0; c < trk.clips.numItems; c++) {
        clip = trk.clips[c];
        p = "";
        try { p = clip.projectItem.getMediaPath(); } catch (e2) {}
        if (!p) { info.warnings.push("A1+ clip '" + clip.name + "' has no media path (nested sequence?) - skipped"); continue; }
        info.clips.push({ track: t, start: clip.start.seconds, end: clip.end.seconds, "in": clip.inPoint.seconds, path: String(p) });
      }
    }
    // in/out
    var a = null, b = null;
    try { a = kcSecs(seq.getInPointAsTime()); b = kcSecs(seq.getOutPointAsTime()); } catch (e3) {}
    info.hasInOut = (a !== null && b !== null && b > a && !(a < 0.001 && b >= end - 0.001));
    info.inSec = a; info.outSec = b;
    // selected clips range
    var sel = [], s0 = null, s1 = null, i;
    try { sel = seq.getSelection(); } catch (e4) {}
    for (i = 0; i < sel.length; i++) {
      var s = kcSecs(sel[i].start), e = kcSecs(sel[i].end);
      if (s === null || e === null) continue;
      if (s0 === null || s < s0) s0 = s;
      if (s1 === null || e > s1) s1 = e;
    }
    info.selStart = s0; info.selEnd = s1;
    return kcJ(info);
  } catch (err) { return kcJ({ error: String(err) }); }
}

function kcFind(item, path) {
  var i, ch, r, mp;
  if (!item) return null;
  try {
    if (item.type === ProjectItemType.CLIP || item.type === 1) {
      mp = item.getMediaPath();
      if (mp && String(mp).replace(/\\/g, "/") === path.replace(/\\/g, "/")) return item;
    }
  } catch (e) {}
  try {
    if (item.children) {
      for (i = 0; i < item.children.numItems; i++) {
        r = kcFind(item.children[i], path);
        if (r) return r;
      }
    }
  } catch (e2) {}
  return null;
}

function kcTrackFree(trk, a, b) {
  var i, c;
  for (i = 0; i < trk.clips.numItems; i++) {
    c = trk.clips[i];
    if (c.start.seconds < b - 0.001 && c.end.seconds > a + 0.001) return false;
  }
  return true;
}

// runs: "path|startSeconds|endSeconds;path|start|end"   track: -1 = top track, else 0-based video track index
// seqId: the sequence that was scanned; the user may have opened another one while rendering
function kc_place(runs, track, seqId) {
  try {
    var seq = app.project.activeSequence;
    if (!seq) return kcJ({ error: "No active sequence" });
    if (String(seq.sequenceID) !== seqId) return kcJ({ error: "Another sequence is open now, so nothing was placed. Import the overlays by hand, or open the scanned sequence and generate again." });
    var list = [], parts = String(runs).split(";"), i, f;
    for (i = 0; i < parts.length; i++) {
      f = parts[i].split("|"); if (f.length < 3) continue;
      list.push({ path: f[0], start: parseFloat(f[1]), end: parseFloat(f[2]) });
    }
    if (!list.length) return kcJ({ error: "Nothing to place" });
    var lo = list[0].start, hi = list[0].end;
    for (i = 1; i < list.length; i++) { if (list[i].start < lo) lo = list[i].start; if (list[i].end > hi) hi = list[i].end; }
    var ti = parseInt(track, 10), auto = ti < 0, trk = null;
    if (auto) ti = seq.videoTracks.numTracks - 1; // any lower track could sit behind footage
    trk = seq.videoTracks[ti];
    if (!trk) return kcJ({ error: "Video track V" + (ti + 1) + " does not exist." });
    if (!kcTrackFree(trk, lo, hi)) return kcJ({ error: "V" + (ti + 1) + " already has clips in that range - nothing was overwritten. " +
      (auto ? "Add an empty video track on top (right-click track header > Add Track), or pick a track yourself." : "Pick an empty track.") });
    var paths = [];
    for (i = 0; i < list.length; i++) paths.push(list[i].path);
    app.project.importFiles(paths, true, app.project.getInsertionBin(), false);
    var placed = 0, missing = [];
    for (i = 0; i < list.length; i++) {
      var pi = kcFind(app.project.rootItem, list[i].path);
      if (!pi) { missing.push(list[i].path); continue; }
      trk.overwriteClip(pi, list[i].start);
      placed++;
    }
    return kcJ({ ok: true, placed: placed, track: ti + 1, missing: missing });
  } catch (err) { return kcJ({ error: String(err) }); }
}

// Saves the frame under the playhead as a PNG (used as the preview backdrop).
// Frame export only exists in Premiere's hidden QE DOM, and it wants the playhead
// timecode string exactly as Premiere reports it (CTI.timecode).
function kc_frame(outPath) {
  try {
    var seq = app.project.activeSequence;
    if (!seq) return kcJ({ error: "No active sequence" });
    var f = new File(String(outPath));
    var target = f.fsName;
    var ok = false;
    try {
      app.enableQE();
      var q = qe.project.getActiveSequence();
      if (q && typeof q.exportFramePNG === "function") {
        ok = q.exportFramePNG(q.CTI.timecode, target);
      }
    } catch (e1) {}
    if (!ok && typeof seq.exportFramePNG === "function") {
      try { ok = seq.exportFramePNG(seq.getPlayerPosition(), target); } catch (e2) {}
    }
    if (ok === undefined) ok = true;
    return kcJ(ok ? { ok: true } : { error: "Premiere refused the frame export (this Premiere version may not support it)" });
  } catch (err) { return kcJ({ error: String(err) }); }
}
