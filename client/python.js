/* Which Python runs the engine, and where macOS finds it and ffmpeg. */
(function (root) {
  // apps opened from Finder get a bare PATH without Homebrew, where ffmpeg and python3 live
  function fixPath(proc) {
    if (proc.platform === "darwin") proc.env.PATH = "/opt/homebrew/bin:/usr/local/bin:" + proc.env.PATH;
  }
  function cmd(value, platform, home, fs, path) {
    if (value && value !== "python") return value; // "python" is the field's default; macOS has no such command
    if (platform !== "darwin") return "python";
    var venv = path.join(home, "Library", "Application Support", "KaraokeCaptions", "venv", "bin", "python"); // made by install.command
    return fs.existsSync(venv) ? venv : "python3";
  }
  root.KCPython = { fixPath: fixPath, cmd: cmd };
})(typeof window !== "undefined" ? window : module.exports);
