"""cicd/nightly.py decides whether a night runs at all: once a day, never on unfinished code, never
after a refused sign-in. Nothing here starts a job or touches the schedule."""

from __future__ import annotations

import importlib.util
import json
import subprocess
from datetime import datetime, timedelta
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "cicd" / "nightly.py"


@pytest.fixture
def start(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("ledger_nightly_start", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, "BACKUPS", tmp_path)
    monkeypatch.setattr(module, "STATUS", tmp_path / "nightly.json")
    monkeypatch.setattr(module, "OUTPUT", tmp_path / "nightly-output.txt")
    monkeypatch.setattr(module, "PLIST", tmp_path / "agent.plist")
    module.answers = {"rev-parse": "main", "status": ""}
    monkeypatch.setattr(module, "git", lambda *words: module.answers[words[0]])
    module.started, module.code = [], 0

    def fake(words, **_):
        module.started.append(words)
        return subprocess.CompletedProcess(words, module.code)

    monkeypatch.setattr(module.subprocess, "run", fake)
    return module


def told(start):
    return json.loads(start.STATUS.read_text())


def leave(start, **status):
    start.STATUS.write_text(json.dumps({"at": datetime.now().astimezone().isoformat(timespec="seconds"), "ok": False, "held": False, "text": "", **status}))


def test_the_first_run_of_the_day_starts_the_job_and_a_finished_day_is_left_alone(start):
    assert start.run() == 0 and len(start.started) == 1 and start.started[0][-1] == "nightly"
    leave(start, ok=True)
    assert start.run() == 0 and len(start.started) == 1
    leave(start, ok=True, at=(datetime.now().astimezone() - timedelta(days=1)).isoformat(timespec="seconds"))
    start.run()
    assert len(start.started) == 2


def test_a_failure_is_tried_again_the_same_day_but_a_refused_sign_in_is_not(start):
    leave(start)
    start.run()
    assert len(start.started) == 1
    leave(start, held=True)
    start.run()
    assert len(start.started) == 1


@pytest.mark.parametrize(("answers", "said"), [({"status": " M sync/run.py"}, "not committed"), ({"rev-parse": "try-something"}, "main branch")])
def test_unfinished_code_is_never_run(start, answers, said):
    start.answers.update(answers)
    assert start.run() == 1 and start.started == []
    assert told(start)["ok"] is False and said in told(start)["text"]


def test_a_job_that_never_started_says_why(start):
    start.code = 4
    assert start.run() == 1
    assert told(start)["text"] == "Could not start: Postgres is not running."


def test_the_schedule_names_this_script_and_holds_no_secret(start):
    assert start.on() == 0
    import plistlib

    agent = plistlib.loads(start.PLIST.read_bytes())
    assert agent["ProgramArguments"][1:] == [str(start.JOBS / "cicd" / "nightly.py"), "run"]
    assert set(agent["EnvironmentVariables"]) == {"PATH", "HOME"} and len(agent["StartCalendarInterval"]) == 4
    start.off()
    assert not start.PLIST.exists()
