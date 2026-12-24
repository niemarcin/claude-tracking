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
    return {"name": locker_id, "address": {"line1": "Polna 1"}, "address_details": {"city": "Wolin"}}


def reading(hours):
    return {"time": (NOW - timedelta(hours=hours)).isoformat(), "level": "GOOD"}


def sensors(hours):
    return lambda locker_id: reading(hours)


def state(*readings):
    return {"lockers": [{"id": "X1", "name": "Stara nazwa", "error": None, "readings": list(readings)}]}


class UpdateTest(unittest.TestCase):
    def run_update(self, previous, fetch_sensors, fetch=point):
        return collect.update(previous, ["X1"], NOW, fetch, fetch_sensors)["lockers"][0]

    def test_appends_and_drops_older_than_30_days(self):
        locker = self.run_update(state(reading(24 * 30 + 1), reading(24 * 29), reading(1)), sensors(0))
        self.assertEqual(locker["readings"], [reading(24 * 29), reading(1), reading(0)])
        self.assertEqual(locker["name"], "Wolin, Polna 1")

    def test_stale_measurement_is_not_published(self):
        locker = self.run_update({}, sensors(24 * 13))
        self.assertEqual(locker["readings"], [])
        self.assertIsNone(locker["error"])

    def test_norms_are_stored_once_per_locker(self):
        norms = {"PM25": {"limit": 15, "percent": 12}}
        old = {**reading(1), "norms": {"PM25": {"limit": 1, "percent": 1}}}
        locker = self.run_update(state(old), lambda locker_id: {**reading(0), "norms": norms})
        self.assertEqual(locker["norms"], norms)
        self.assertEqual(locker["readings"], [reading(1), reading(0)])

    def test_repeated_measurement_is_stored_once(self):
        self.assertEqual(self.run_update(state(reading(5)), sensors(5))["readings"], [reading(5)])

    def test_future_measurement_is_rejected(self):
        locker = self.run_update(state(reading(1)), sensors(-2))
        self.assertEqual(locker["readings"], [reading(1)])
        self.assertIn("przyszłości", locker["error"])

    def test_locker_without_sensors(self):
        locker = self.run_update({}, lambda locker_id: None)
        self.assertEqual((locker["readings"], locker["error"]), ([], None))

    def test_failure_keeps_history_and_name(self):
        def broken(locker_id):
            raise ValueError("Point not found.")

        locker = self.run_update(state(reading(1)), sensors(0), broken)
        self.assertEqual((locker["error"], locker["name"], locker["readings"]),
                         ("Point not found.", "Stara nazwa", [reading(1)]))

    def test_failure_does_not_block_other_lockers(self):
        def fetch(locker_id):
            if locker_id == "BAD":
                raise OSError("awaria")
            return point(locker_id)

        bad, good = collect.update({}, ["BAD", "X1"], NOW, fetch, sensors(0))["lockers"]
        self.assertEqual((bad["error"], good["error"], len(good["readings"])), ("awaria", None, 1))

    def test_removed_locker_disappears(self):
        self.assertEqual(collect.update(state(reading(1)), [], NOW, point, sensors(0))["lockers"], [])


class SensorsTest(unittest.TestCase):
    def test_parsed(self):
        payload = {"current": {
            "tillDateTime": "2026-01-02T11:59:00.123Z",
            "index": {"name": "PIJP", "value": 1, "level": "GOOD"},
            "values": [{"name": "PM25", "value": 1.77}, {"name": "PM1", "value": 1}, {"name": "HUMIDITY", "value": None}],
            "standards": [{"name": "WHO", "pollutant": "PM25", "limit": 15.0, "percent": 11.82}],
        }}
        with mock.patch.object(collect, "get_json", return_value=payload):
            result = collect.fetch_sensors("X1")
        self.assertEqual(result, {
            "time": "2026-01-02T11:59:00+00:00", "level": "GOOD", "values": {"PM25": 1.8},
            "norms": {"PM25": {"limit": 15.0, "percent": 12}},
        })

    def test_missing_or_malformed(self):
        missing = urllib.error.HTTPError("", 404, "Not Found", {}, None)
        with mock.patch.object(collect, "get_json", side_effect=missing):
            self.assertIsNone(collect.fetch_sensors("X1"))
        with mock.patch.object(collect, "get_json", return_value={}), self.assertRaises(ValueError):
            collect.fetch_sensors("X1")


class ConfigTest(unittest.TestCase):
    def test_normalised_and_validated(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "lockers.json"
            path.write_text('["siw01bapp", "SIW01BAPP"]')
            self.assertEqual(collect.load_config(path), ["SIW01BAPP"])
            path.write_text('["../x"]')
            with self.assertRaises(ValueError):
                collect.load_config(path)


if __name__ == "__main__":
    unittest.main()
