import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import collect

NOW = datetime(2026, 1, 2, 12, tzinfo=timezone.utc)


def point(locker_id):
    return {"name": locker_id, "air_index_level": "GOOD", "address": {"line1": "A 1", "line2": "00-001 B"}}


def reading(hours):
    return {"time": (NOW - timedelta(hours=hours)).isoformat(), "level": "MODERATE"}


class CollectTest(unittest.TestCase):
    def test_appends_and_drops_older_than_24h(self):
        old = {"lockers": [{"id": "X1", "address": None, "readings": [reading(25), reading(1)], "error": None}]}
        locker = collect.update(old, ["X1"], NOW, point)["lockers"][0]
        self.assertEqual([r["level"] for r in locker["readings"]], ["MODERATE", "GOOD"])
        self.assertEqual(locker["address"], "A 1, 00-001 B")

    def test_failure_keeps_history_and_other_lockers(self):
        def fetch(locker_id):
            if locker_id == "BAD":
                raise ValueError("Point not found.")
            return point(locker_id)

        old = {"lockers": [{"id": "BAD", "address": "Z", "readings": [reading(1)], "error": None}]}
        bad, good = collect.update(old, ["BAD", "X1"], NOW, fetch)["lockers"]
        self.assertEqual((bad["error"], bad["address"], len(bad["readings"])), ("Point not found.", "Z", 1))
        self.assertIsNone(good["error"])
        self.assertEqual(len(good["readings"]), 1)

    def test_removed_locker_disappears(self):
        old = {"lockers": [{"id": "X1", "address": None, "readings": [], "error": None}]}
        self.assertEqual(collect.update(old, [], NOW, point)["lockers"], [])

    def test_config_normalised_and_validated(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "lockers.json"
            path.write_text('["siw01bapp", "SIW01BAPP"]')
            self.assertEqual(collect.load_config(path), ["SIW01BAPP"])
            path.write_text('["../x"]')
            with self.assertRaises(ValueError):
                collect.load_config(path)


if __name__ == "__main__":
    unittest.main()
