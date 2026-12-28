"""Reads the version from package.json for the build."""

import json
from pathlib import Path

__version__ = json.loads((Path(__file__).parent.parent / "package.json").read_text("utf-8"))["version"]
# Pixlet's betas are x.y.1 and up, which pip would take for stable versions. As 0.1.1b0, only --pre installs them.
if not __version__.endswith(".0"):
    __version__ += "b0"
