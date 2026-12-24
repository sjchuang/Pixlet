"""Builds the Python packages.

Usage: python scripts/build_wheels.py <output folder> [path to pixlet.exe]

Always makes the wheel that opens Pixlet in a browser, from dist/. Given the desktop program,
also makes the one that pip prefers on 64-bit Windows.
"""

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROJECT = ROOT / "python"
WEB = PROJECT / "src/pixlet/web"
BIN = PROJECT / "src/pixlet/bin"


def clean():
    for d in (WEB, BIN):
        shutil.rmtree(d, ignore_errors=True)


def build(out):
    subprocess.run([sys.executable, "-m", "pip", "wheel", "--no-deps", "-w", str(out), str(PROJECT)], check=True)


out = Path(sys.argv[1]).resolve()
program = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else None
if not (ROOT / "dist/index.html").exists():
    sys.exit("Run `npm run build` first.")
shutil.copy(ROOT / "LICENSE", PROJECT)
shutil.copy(ROOT / "public/THIRD_PARTY_NOTICES.txt", PROJECT)
clean()
try:
    shutil.copytree(ROOT / "dist", WEB)
    build(out)
    if program:
        clean()
        BIN.mkdir()
        shutil.copy(program, BIN / "pixlet.exe")
        build(out)
finally:
    clean()
