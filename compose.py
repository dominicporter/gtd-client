#!/usr/bin/env python3
"""Start the board with Docker Compose, using the local config file."""

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "config.json"


def load_config():
    if not CONFIG_PATH.is_file():
        sys.stderr.write("Copy config.example.json to config.json and set the notes folder.\n")
        sys.exit(1)
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError, ValueError):
        sys.stderr.write("config.json could not be read.\n")
        sys.exit(1)
    if not isinstance(data, dict):
        sys.stderr.write("config.json must be an object.\n")
        sys.exit(1)
    folder = str(data.get("folder") or "").strip()
    host = str(data.get("virtualHost") or "").strip() or "gtd.localhost"
    path = Path(folder).expanduser()
    if not folder or not path.is_absolute() or not path.is_dir():
        sys.stderr.write("config.json folder must be an existing absolute path.\n")
        sys.exit(1)
    if any(char.isspace() for char in host) or "/" in host:
        sys.stderr.write("config.json virtualHost must be a host name.\n")
        sys.exit(1)
    return str(path.resolve()), host


def main():
    folder, host = load_config()
    args = sys.argv[1:] or ["up"]
    env = os.environ.copy()
    env["JOPLIN_PATH"] = folder
    env["VIRTUAL_HOST"] = host
    os.execvpe("docker", ["docker", "compose", *args], env)


if __name__ == "__main__":
    main()
