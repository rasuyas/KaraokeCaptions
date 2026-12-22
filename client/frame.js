/* Finds the PNG that Premiere's frame export wrote.
   Premiere may add its own ".png" (so "name.png" can end up as "name.png.png") or add nothing,
   so we look for any file in the folder that starts with our base name. */
(function (root) {
  function find(fs, path, dir, base) {
    var best = null, names = [];
    try { names = fs.readdirSync(dir); } catch (e) { return { file: null, names: [] }; }
    names.forEach(function (n) {
      if (n.indexOf(base) !== 0) return;
      var p = path.join(dir, n), sz = 0;
      try { sz = fs.statSync(p).size; } catch (e) { return; }
      if (sz > 1000 && (!best || sz > best.size)) best = { file: p, size: sz, name: n };
    });
    return { file: best ? best.file : null, size: best ? best.size : 0, names: names.filter(function (n) { return n.indexOf(base) === 0; }) };
  }
  root.KCFrame = { find: find };
})(typeof window !== "undefined" ? window : module.exports);
