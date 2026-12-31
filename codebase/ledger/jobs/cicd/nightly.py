"""Starts the nightly run, and turns it on and off. Standard library only: it must be able to say what
went wrong when nothing else can start.

    python3 cicd/nightly.py on | off | status | run

`on` gives macOS a schedule (a LaunchAgent): at each time in TIMES it calls `run`. The first that works
does the day's sync and backup and the others do nothing, so a Mac that was asleep, or had PostgreSQL
closed, at night catches up during the day. A Mac that is switched off does nothing.
"""

from __future__ import annotations

import json
import os
import plistlib
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

JOBS = Path(__file__).resolve().parents[1]
BACKUPS = JOBS / "backups"
STATUS = BACKUPS / "nightly.json"
OUTPUT = BACKUPS / "nightly-output.txt"
LABEL = "local.ledger.nightly"
PLIST = Path.home() / "Library" / "LaunchAgents" / f"{LABEL}.plist"
TIMES = ((2, 30), (8, 30), (12, 30), (18, 30))
TIMEOUT_SECONDS = 1800


def read_status() -> dict | None:
    try:
        status = json.loads(STATUS.read_text(encoding="utf-8"))
        return status if isinstance(status, dict) else None
    except (OSError, ValueError):
        return None


def write_status(ok: bool, text: str, held: bool = False) -> None:
    BACKUPS.mkdir(parents=True, exist_ok=True, mode=0o700)
    part = STATUS.with_name(STATUS.name + ".part")
    part.write_text(json.dumps({"at": datetime.now().astimezone().isoformat(timespec="seconds"), "ok": ok, "held": held, "text": text}), encoding="utf-8")
    os.replace(part, STATUS)


def git(*words: str) -> str:
    return subprocess.run(["git", "-C", str(JOBS), *words], check=True, capture_output=True, text=True, timeout=60).stdout.strip()


def unfinished_code() -> str:
    """Why this checkout must not be run unattended, or "". A migration applied half-written cannot be
    taken back, so only what is committed on main is ever run at night."""
    try:
        if git("rev-parse", "--abbrev-ref", "HEAD") != "main":
            return "Skipped: this folder is not on the main branch."
        return "Skipped: the job's code has changes that are not committed." if git("status", "--porcelain", "--", ".") != "" else ""
    except (OSError, subprocess.SubprocessError):
        return "Skipped: git could not say whether the job's code is finished."


def run() -> int:
    last = read_status()
    if last is not None and last.get("held") is True:
        return 0
    if last is not None and last.get("ok") is True and str(last.get("at"))[:10] == datetime.now().strftime("%Y-%m-%d"):
        return 0
    reason = unfinished_code()
    if reason != "":
        write_status(False, reason)
        return 1
    before = None if last is None else last.get("at")
    BACKUPS.mkdir(parents=True, exist_ok=True, mode=0o700)
    # What it printed, the last time only. The sentences can carry a balance: the folder is this user's alone.
    with OUTPUT.open("w", encoding="utf-8") as output:
        try:
            code = subprocess.run(["bash", str(JOBS / "cicd" / "start-up.sh"), "nightly"], stdout=output, stderr=subprocess.STDOUT, timeout=TIMEOUT_SECONDS, stdin=subprocess.DEVNULL).returncode
        except subprocess.TimeoutExpired:
            write_status(False, "Stopped after half an hour without finishing.")
            return 1
    now = read_status()
    if now is None or now.get("at") == before:
        # It never got as far as saying how it ended.
        write_status(False, "Could not start: Postgres is not running." if code == 4 else "Could not start. The reason is in jobs/backups/nightly-output.txt.")
    return 0 if code == 0 else 1


def launchctl(*words: str) -> int:
    return subprocess.run(["launchctl", *words], capture_output=True).returncode


def off() -> int:
    launchctl("bootout", f"gui/{os.getuid()}/{LABEL}")
    PLIST.unlink(missing_ok=True)
    return 0


def on() -> int:
    missing = [name for name in ("uv", "python3", "git") if shutil.which(name) is None]
    if missing:
        sys.stderr.write(f"Not turned on: {', '.join(missing)} could not be found.\n")
        return 1
    off()
    folders = [str(Path(shutil.which(name)).parent) for name in ("uv", "python3", "git")] + ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]
    PLIST.parent.mkdir(parents=True, exist_ok=True)
    PLIST.write_bytes(
        plistlib.dumps(
            {
                "Label": LABEL,
                "ProgramArguments": [shutil.which("python3"), str(JOBS / "cicd" / "nightly.py"), "run"],
                "StartCalendarInterval": [{"Hour": hour, "Minute": minute} for hour, minute in TIMES],
                "EnvironmentVariables": {"PATH": ":".join(dict.fromkeys(folders)), "HOME": str(Path.home())},
                "ProcessType": "Background",
            }
        )
    )
    if launchctl("bootstrap", f"gui/{os.getuid()}", str(PLIST)) != 0:
        PLIST.unlink(missing_ok=True)
        sys.stderr.write("Not turned on: macOS refused the schedule.\n")
        return 1
    # Started again by hand: a run held back by a refused sign-in may try once more.
    last = read_status()
    if last is not None and last.get("held") is True:
        STATUS.unlink(missing_ok=True)
    sys.stdout.write("On. Each day at 02:30, or later that day if this Mac was asleep, Ledger syncs and backs up the database.\n")
    return 0


def status() -> int:
    last = read_status()
    sys.stdout.write(("On" if launchctl("print", f"gui/{os.getuid()}/{LABEL}") == 0 else "Off") + "\n")
    sys.stdout.write("No nightly run yet.\n" if last is None else f"{last.get('at')}  {'done' if last.get('ok') else 'not done'}  {last.get('text')}\n")
    return 0


if __name__ == "__main__":
    ACTIONS = {"on": on, "off": off, "status": status, "run": run}
    if len(sys.argv) != 2 or sys.argv[1] not in ACTIONS:
        sys.stderr.write("Usage: python3 cicd/nightly.py on|off|status|run\n")
        sys.exit(2)
    sys.exit(ACTIONS[sys.argv[1]]())
