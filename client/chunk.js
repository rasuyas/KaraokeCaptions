/* Same chunking algorithm as engine/karaoke_engine.py (chunk_tokens). Keep the two in sync. */
(function (root) {
  var SENT = /[.!?\u3002\uff01\uff1f\u2026]+["'\u201d\u2019)\]]*$/;
  var CJ = "\\u3000-\\u30ff\\u3400-\\u9fff\\uff00-\\uffef";   // Japanese / Chinese: written without spaces
  var CJ_ONE = new RegExp("[" + CJ + "]", "g"), CJ_SPLIT = new RegExp("[" + CJ + "]|[^" + CJ + "]+", "g");
  var CJ_END = new RegExp("[" + CJ + "]$"), CJ_START = new RegExp("^[" + CJ + "]");

  function len(s) { return Array.from(s).length; }   // counts an emoji as one letter, like Python
  function tokenize(text) {
    var out = [];
    text.split(" ").forEach(function (p) {
      if ((p.match(CJ_ONE) || []).length > 0.6 * len(p)) out = out.concat(p.match(CJ_SPLIT));
      else if (p) out.push(p);
    });
    return out;
  }
  function sep(a, b) { return CJ_END.test(a) || CJ_START.test(b) ? "" : " "; }
  function letters(g) { return len(g.map(function (t, i) { return (i ? sep(g[i - 1], t) : "") + t; }).join("")); }
  function fits(g, mw, mc) { return (!mw || g.length <= mw) && (!mc || letters(g) <= mc); }

  function splitN(s, n) {
    if (n <= 1) return [s];
    var cum = [0], i, k;
    for (i = 0; i < s.length; i++) cum.push(cum[cum.length - 1] + len(s[i]) + 1);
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
    if (mc) n = Math.max(n, Math.ceil(letters(s) / mc));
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
  root.KCChunk = { tokenize: tokenize, chunk: chunk, sep: sep, letters: letters };
})(typeof window !== "undefined" ? window : module.exports);
