"""Orchestrate the original portable build and unsigned ZIP writer on Actions."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BUILDS = ROOT / ".local/portable-builds"
VERSION = re.compile(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)")


def versions(label):
    internal = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    for value in (internal, label or internal):
        if len(value) > 80 or not VERSION.fullmatch(value):
            raise ValueError("Expected stable X.Y.Z version")
    return internal, label or internal


def current_build(before):
    new = set(BUILDS.glob("build-*")) - before
    if len(new) != 1:
        raise RuntimeError("Expected exactly one new portable build")
    directory = new.pop()
    report = directory / "build-verification.json"
    info = json.loads(report.read_text(encoding="utf-8"))
    source = directory / "release/win-unpacked"
    if (Path(info["buildDirectory"]) != directory or Path(info["preview"]) != source
            or info["version"] != versions("")[0] or not info["verifiedFiles"]):
        raise RuntimeError("Verification report does not match this build")
    return source, report


def verify_resources(source):
    client = source / "resources/client"
    required = ["runtime/node/LICENSE", "runtime/node/node.exe", "runtime/python/python.exe",
                "runtime/python/python314.dll", "runtime/python/python3.dll",
                "runtime/python/vcruntime140.dll", "runtime/python/vcruntime140_1.dll",
                "runtime/opencode/opencode.exe", "runtime/opencode/manifest.json",
                "bridge/group_plus.py", "chatui/index.html", "chatui/app.js",
                "chatui/advisor-ui-bundle.js", "chatui/plus/index.js"]
    required.extend(str(p.relative_to(ROOT)) for p in (ROOT / "chatui/plus").glob("*")
                    if p.suffix in (".js", ".css"))
    for path in [source / "resources/app.asar", source / "resources.pak",
                 source / "icudtl.dat", *(client / name for name in required)]:
        if not path.is_file() or not path.stat().st_size:
            raise RuntimeError(f"Missing runtime resource: {path}")
    for exe in (source / "WechatVibe.exe", client / "runtime/node/node.exe",
                client / "runtime/python/python.exe", client / "runtime/opencode/opencode.exe"):
        with exe.open("rb") as stream:
            stream.seek(60)
            stream.seek(int.from_bytes(stream.read(4), "little"))
            if stream.read(6) != b"PE\0\0\x64\x86":
                raise RuntimeError(f"Expected x64 executable: {exe}")


def build(internal, label, full):
    before = set(BUILDS.glob("build-*"))
    subprocess.run([shutil.which("npm.cmd"), "run", "build:portable"], cwd=ROOT, check=True)
    source, report = current_build(before)
    verify_resources(source)
    shutil.copyfile(report, ROOT / "ci-reports/build-verification.json")
    output = ROOT / "ci-packages"
    output.mkdir()
    sums = []
    for include in ([False, True] if full else [False]):
        command = [sys.executable, "scripts/build-windows-release.py", "--input", str(source),
                   "--version", internal, "--output-dir", str(output)]
        if include:
            command.append("--with-model")
        result = subprocess.run(command, cwd=ROOT, check=True, stdout=subprocess.PIPE, text=True)
        archive = Path(json.loads(result.stdout)["archive"])
        with zipfile.ZipFile(archive) as package:
            models = [n for n in package.namelist() if n.startswith("win-unpacked/resources/client/.models/")]
            if bool(models) != include:
                raise RuntimeError("Incorrect model inclusion")
        suffix = "-Full" if include else ""
        target = output / f"WechatVibe-Plus-v{label}-Windows-x64{suffix}.zip"
        archive.rename(target)
        with target.open("rb") as stream:
            sums.append(f"{hashlib.file_digest(stream, 'sha256').hexdigest()}  {target.name}\n")
        print(sums[-1], end="", flush=True)
    (output / "SHA256SUMS.txt").write_text("".join(sums), encoding="ascii", newline="\n")


if __name__ == "__main__":
    internal, label = versions(os.environ.get("DIST_VERSION", ""))
    print(f"Source version {internal}, distribution version {label}", flush=True)
    if sys.version_info[:2] != (3, 14) or sys.platform != "win32" or struct.calcsize("P") != 8:
        raise RuntimeError("Windows x64 Python 3.14 is required")
    if sys.argv[1] == "build":
        build(internal, label, os.environ["BUILD_FULL"].lower() == "true")
