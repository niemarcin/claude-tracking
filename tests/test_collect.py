import sys
import tempfile
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import collect

NOW = datetime(2026, 1, 2, 12, tzinfo=timezone.utc)


def point(locker_id):
    return {"name": locker_id, "air_index_level": "GOOD", "address": {"line1": "A 1", "line2": "00-001 B"}}


def sensors(locker_id):
    return {"values": {"PM25": 1.8}}


def reading(hours):
    return {"time": (NOW - timedelta(hours=hours)).isoformat(), "level": "MODERATE"}


class CollectTest(unittest.TestCase):
    def test_appends_and_drops_older_than_24h(self):
        old = {"lockers": [{"id": "X1", "address": None, "readings": [reading(25), reading(1)], "error": None}]}
        locker = collect.update(old, ["X1"], NOW, point, sensors)["lockers"][0]
        self.assertEqual([r["level"] for r in locker["readings"]], ["MODERATE", "GOOD"])
        self.assertEqual(locker["address"], "A 1, 00-001 B")

    def test_failure_keeps_history_and_other_lockers(self):
        def fetch(locker_id):
            if locker_id == "BAD":
                raise ValueError("Point not found.")
            return point(locker_id)

        old = {"lockers": [{"id": "BAD", "address": "Z", "readings": [reading(1)], "error": None}]}
        bad, good = collect.update(old, ["BAD", "X1"], NOW, fetch, sensors)["lockers"]
        self.assertEqual((bad["error"], bad["address"], len(bad["readings"])), ("Point not found.", "Z", 1))
        self.assertIsNone(good["error"])
        self.assertEqual(len(good["readings"]), 1)

    def test_sensor_failure_keeps_index(self):
        def broken(locker_id):
            raise ValueError("awaria czujników")

        locker = collect.update({}, ["X1"], NOW, point, broken)["lockers"][0]
        self.assertEqual(locker["error"], "awaria czujników")
        self.assertEqual(locker["readings"][0]["level"], "GOOD")

    def test_sensors_parsed(self):
        payload = {"current": {
            "tillDateTime": "2026-01-02T11:59:00Z",
            "values": [{"name": "PM25", "value": 1.77}, {"name": "PM1", "value": 1}, {"name": "HUMIDITY", "value": None}],
            "standards": [{"name": "WHO", "pollutant": "PM25", "limit": 15.0, "percent": 11.82}],
        }}
        with mock.patch.object(collect, "get_json", return_value=payload):
            result = collect.fetch_sensors("X1")
        self.assertEqual(result["values"], {"PM25": 1.8})
        self.assertEqual(result["norms"], {"PM25": {"limit": 15.0, "percent": 12}})

    def test_sensors_missing_or_malformed(self):
        missing = urllib.error.HTTPError("", 404, "Not Found", {}, None)
        with mock.patch.object(collect, "get_json", side_effect=missing):
            self.assertEqual(collect.fetch_sensors("X1"), {})
        with mock.patch.object(collect, "get_json", return_value={}), self.assertRaises(ValueError):
            collect.fetch_sensors("X1")

    def test_removed_locker_disappears(self):
        old = {"lockers": [{"id": "X1", "address": None, "readings": [], "error": None}]}
        self.assertEqual(collect.update(old, [], NOW, point, sensors)["lockers"], [])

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
