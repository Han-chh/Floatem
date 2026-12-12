#!/usr/bin/env python3
"""Reset only Floatem's isolated Debug data; leave the app closed."""

import os
import plistlib
import shutil
import signal
import subprocess
import time
from pathlib import Path
from xml.parsers.expat import ExpatError


DEBUG_IDS = {"com.hankch.floatem.debug", "com.hankch.floatem.debug.hotkey-agent"}


def debug_processes():
    result = subprocess.run(
        ["ps", "-axo", "pid=,comm="], check=True, capture_output=True, text=True
    )
    matches = []
    for line in result.stdout.splitlines():
        parts = line.strip().split(None, 1)
        if len(parts) != 2:
            continue
        executable = Path(parts[1])
        if executable.parent.name != "MacOS" or executable.parent.parent.name != "Contents":
            continue
        try:
            info = plistlib.loads((executable.parent.parent / "Info.plist").read_bytes())
        except (OSError, ValueError, plistlib.InvalidFileException, ExpatError):
            continue
        if info.get("CFBundleIdentifier") in DEBUG_IDS:
            matches.append(int(parts[0]))
    return matches


for pid in debug_processes():
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
for _ in range(50):
    if not debug_processes():
        break
    time.sleep(0.1)
else:
    raise SystemExit("Debug is still running; data has not been removed.")

library = Path.home() / "Library"
targets = []
for bundle_id in sorted(DEBUG_IDS):
    # Delete through cfprefsd first so cached preferences cannot restore old data.
    result = subprocess.run(
        ["defaults", "delete", bundle_id], capture_output=True, text=True
    )
    if result.returncode and "not found" not in result.stderr and "does not exist" not in result.stderr:
        raise SystemExit(result.stderr)
    targets.extend(library / directory / bundle_id for directory in (
        "Application Support", "Caches", "WebKit", "HTTPStorages",
        "Containers", "Application Scripts",
    ))
    targets.extend([
        library / "Preferences" / f"{bundle_id}.plist",
        library / "Saved Application State" / f"{bundle_id}.savedState",
        library / "HTTPStorages" / f"{bundle_id}.binarycookies",
        library / "Cookies" / f"{bundle_id}.binarycookies",
    ])
    targets.extend((library / "Preferences/ByHost").glob(f"{bundle_id}.*.plist"))

for path in targets:
    if path.is_symlink() or path.is_file():
        path.unlink()
    elif path.exists():
        shutil.rmtree(path)

time.sleep(0.5)
remaining = [str(path) for path in targets if path.exists() or path.is_symlink()]
if remaining or debug_processes():
    raise SystemExit(f"Reset verification failed: {remaining}; check whether Debug restarted.")
print("Floatem Debug data cleared and verified. Debug is closed. Release data was not touched.")
print("macOS notification/privacy authorization and login-item registrations are managed separately by macOS.")
