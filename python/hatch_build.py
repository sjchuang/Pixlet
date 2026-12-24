from pathlib import Path

from hatchling.builders.hooks.plugin.interface import BuildHookInterface


class PlatformTag(BuildHookInterface):
    """Marks the wheel that carries the desktop program as Windows-only."""

    def initialize(self, version, build_data):
        if (Path(self.root) / "src/pixlet/bin/pixlet.exe").exists():
            build_data["pure_python"] = False
            build_data["tag"] = "py3-none-win_amd64"
