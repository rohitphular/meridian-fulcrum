"""The job and the sheet's server must agree on what today is and where history is frozen.

If they disagree for one instant, a row the server takes is one the job has already frozen (or the
other way round) and Verify or Prune stops. core/window.py is checked against the real
api/window-core.gs and api/settings-core.gs, run by node, at every month boundary of seven years (to
the minute either side of midnight in each zone) and at random instants, for timezones on both edges
of the date line, with half-hour and quarter-hour offsets, and for values that are not timezones.
"""

from __future__ import annotations

import json
import random
import shutil
import subprocess
from datetime import UTC, datetime, timedelta
from pathlib import Path

from core.window import cutoff_for, today_in

SCRIPT = Path(__file__).resolve().parents[1] / "fixtures" / "cutoff-days.cjs"
# None: no setting at all. The last seven are what a hand could type that is not a timezone the server
# accepts; both sides must fall back to London for each, not fail and not guess.
ZONES = [None, "Europe/London", "Asia/Kolkata", "America/Los_Angeles", "Pacific/Kiritimati", "Pacific/Pago_Pago", "UTC", "Australia/Lord_Howe", "Asia/Kathmandu", "europe/london", "Asia/Calcutta"]
NOT_ZONES = ["Not/AZone", "", "GMT+5", "London", " Europe/London ", "12345", "Europe/London; x"]
# Minutes either side of the first instant of a month, UTC: midnight in each zone above falls on one.
OFFSETS = (-841, -840, -839, -721, -720, -631, -630, -629, -346, -345, -344, -331, -330, -329, -61, -60, -59, -1, 0, 1, 59, 60, 61, 419, 420, 421, 479, 480, 481, 659, 660, 661)


def _instants() -> list[datetime]:
    rnd = random.Random(20261222)
    instants = [datetime(year, month, 1, tzinfo=UTC) + timedelta(minutes=minutes) for year in range(2024, 2031) for month in range(1, 13) for minutes in OFFSETS]
    return instants + [datetime(2024, 1, 1, tzinfo=UTC) + timedelta(minutes=rnd.randrange(7 * 366 * 1440)) for _ in range(800)]


def test_today_and_the_cut_off_are_the_same_on_both_sides_at_every_instant_in_every_timezone():
    node = shutil.which("node")
    assert node is not None, "node is needed to run the Apps Script files"
    instants = _instants()
    asked = {"zones": ZONES + NOT_ZONES, "instants": [instant.isoformat().replace("+00:00", "Z") for instant in instants]}
    done = subprocess.run([node, str(SCRIPT)], input=json.dumps(asked), capture_output=True, text=True, check=True, timeout=120)
    theirs = {(None if zone == "null" else zone): days for zone, days in json.loads(done.stdout).items()}

    wrong = []
    for zone in ZONES + NOT_ZONES:
        # The job reads the setting through store.setting, which trims it and reads '' as none.
        setting = None if zone is None or zone.strip() == "" else zone.strip()
        for instant, (their_today, their_cutoff) in zip(instants, theirs[zone], strict=True):
            today = today_in(setting, instant)
            if (today.isoformat(), cutoff_for(today).isoformat()) != (their_today, their_cutoff):
                wrong.append((zone, instant.isoformat(), today.isoformat(), their_today, their_cutoff))
    assert wrong == [], f"{len(wrong)} instants disagree, first: {wrong[:3]}"

    # The check is not empty: the zones do give different days, and the fallback is London's day.
    by_zone = {zone: [day for day, _ in theirs[zone]] for zone in ZONES + NOT_ZONES}
    assert by_zone["Pacific/Kiritimati"] != by_zone["Pacific/Pago_Pago"] != by_zone["Europe/London"]
    assert all(by_zone[zone] == by_zone["Europe/London"] for zone in [None, *NOT_ZONES, "europe/london"])
    assert len({cutoff for _, cutoff in theirs["Europe/London"]}) > 80
