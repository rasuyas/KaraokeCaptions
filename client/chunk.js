/* Same chunking algorithm as engine/karaoke_engine.py (chunk_tokens). Keep the two in sync. */
(function (root) {
  var SENT = /[.!?\u3002\uff01\uff1f\u2026]+["'\u201d\u2019)\]]*$/;
  var CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g;

  function tokenize(text) {
    var t = text.split(" ").filter(function (x) { return x; });
    if (t.length === 1) {
      var m = text.match(CJK);
      if (m && m.length > 0.6 * text.length) t = Array.from(text);
    }
    return t;
  }
  function fits(g, mw, mc) { return (!mw || g.length <= mw) && (!mc || g.join(" ").length <= mc); }

  function splitN(s, n) {
    if (n <= 1) return [s];
    var cum = [0], i, k;
    for (i = 0; i < s.length; i++) cum.push(cum[cum.length - 1] + s[i].length + 1);
    var total = cum[cum.length - 1], cuts = [], prev = 0;
    for (k = 1; k < n; k++) {
      var target = total * k / n, best = null, bd = null;
      for (i = prev + 1; i < s.length - (n - k) + 1; i++) {
        var d = Math.abs(cum[i] - target);
        if (bd === null || d < bd) { best = i; bd = d; }
      }
      cuts.push(best); prev = best;
    }
    var out = [], a = 0;
    cuts.concat([s.length]).forEach(function (c) { out.push(s.slice(a, c)); a = c; });
    return out;
  }
  function balanced(s, mw, mc) {
    var n = 1;
    if (mw) n = Math.max(n, Math.ceil(s.length / mw));
    if (mc) n = Math.max(n, Math.ceil(s.join(" ").length / mc));
    n = Math.min(n, s.length);
    for (;;) {
      var groups = splitN(s, n);
      if (n >= s.length || groups.every(function (g) { return fits(g, mw, mc); })) return groups;
      n++;
    }
  }
  function chunk(toks, mw, mc) {
    if (!mw && !mc) return [toks];
    var sentences = [], cur = [];
    toks.forEach(function (t) { cur.push(t); if (SENT.test(t)) { sentences.push(cur); cur = []; } });
    if (cur.length) sentences.push(cur);
    var pieces = [];
    sentences.forEach(function (sn) { pieces = pieces.concat(fits(sn, mw, mc) ? [sn] : balanced(sn, mw, mc)); });
    var out = []; cur = [];
    pieces.forEach(function (p) {
      if (cur.length && fits(cur.concat(p), mw, mc)) cur = cur.concat(p);
      else { if (cur.length) out.push(cur); cur = p; }
    });
    if (cur.length) out.push(cur);
    return out;
  }
  root.KCChunk = { tokenize: tokenize, chunk: chunk };
})(typeof window !== "undefined" ? window : module.exports);
