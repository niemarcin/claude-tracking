"""Pobiera jakość powietrza i pogodę z paczkomatów i utrzymuje historię z 24 godzin.

Użycie: python3 scripts/collect.py ŚCIEŻKA_DO_DATA_JSON
Kod wyjścia 1 oznacza, że co najmniej jednego paczkomatu nie udało się odczytać.
"""
import json
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

API = "https://api-pl-points.easypack24.net/v1/points/"
CONFIG = Path(__file__).resolve().parent.parent / "lockers.json"
HISTORY = timedelta(hours=24)
ATTEMPTS = 3
PARAMETERS = {"PM25", "PM10", "TEMPERATURE", "PRESSURE", "HUMIDITY"}


def load_config(path=CONFIG):
    ids = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
        raise ValueError("lockers.json musi być listą identyfikatorów")
    ids = list(dict.fromkeys(i.strip().upper() for i in ids))
    for locker_id in ids:
        if not re.fullmatch(r"[A-Z0-9_-]+", locker_id):
            raise ValueError(f"Nieprawidłowy identyfikator: {locker_id!r}")
    return ids


def get_json(path):
    request = urllib.request.Request(
        API + path, headers={"Accept": "application/json", "User-Agent": "locker-air/1.0"}
    )
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                return json.load(response)
        except (OSError, ValueError) as error:
            missing = isinstance(error, urllib.error.HTTPError) and error.code == 404
            if missing or attempt == ATTEMPTS:
                raise
            time.sleep(2 * attempt)


def fetch(locker_id):
    point = get_json(locker_id)
    # Dla nieznanego paczkomatu API zwraca HTTP 200 z opisem błędu w treści.
    if point.get("name") != locker_id:
        raise ValueError(point.get("error") or "nieoczekiwana odpowiedź API")
    return point


def fetch_sensors(locker_id):
    """Zwraca pomiar z czujników z czasem jego wykonania albo None, gdy paczkomat ich nie ma."""
    try:
        current = get_json(f"{locker_id}/air-sensors")["current"]
        return {
            "time": datetime.fromisoformat(current["tillDateTime"]).isoformat(timespec="seconds"),
            "level": (current.get("index") or {}).get("level"),
            "values": {v["name"]: round(v["value"], 1) for v in current["values"]
                       if v["name"] in PARAMETERS and v["value"] is not None},
            "norms": {s["pollutant"]: {"limit": s["limit"], "percent": round(s["percent"])}
                      for s in current.get("standards") or [] if s["name"] == "WHO"},
        }
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise
    except (KeyError, TypeError) as error:
        raise ValueError(f"nieoczekiwany format danych z czujników: {error!r}") from error


def update(previous, ids, now, fetch=fetch, fetch_sensors=fetch_sensors):
    """Zwraca nowy stan danych; błąd jednego paczkomatu nie blokuje pozostałych."""
    known = {locker["id"]: locker for locker in previous.get("lockers", [])}
    lockers = []
    for locker_id in ids:
        old = known.get(locker_id, {})
        name, readings, message = old.get("name"), list(old.get("readings", [])), None
        try:
            point = fetch(locker_id)
            parts = [(point.get("address_details") or {}).get("city"), (point.get("address") or {}).get("line1")]
            name = ", ".join(filter(None, parts)) or None
            reading = fetch_sensors(locker_id)
            if reading:
                measured = datetime.fromisoformat(reading["time"])
                if measured > now + timedelta(minutes=10):
                    raise ValueError(f"czas pomiaru z przyszłości: {reading['time']}")
                # API potrafi tygodniami zwracać ten sam pomiar, więc zapisujemy tylko nowsze.
                if not readings or measured > datetime.fromisoformat(readings[-1]["time"]):
                    readings.append(reading)
        except (OSError, ValueError) as error:
            message = str(error)
        readings = [r for r in readings if datetime.fromisoformat(r["time"]) >= now - HISTORY]
        lockers.append({"id": locker_id, "name": name, "error": message, "readings": readings})
    return {"updated_at": now.isoformat(timespec="seconds"), "lockers": lockers}


def main(path):
    previous = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    data = update(previous, load_config(), datetime.now(timezone.utc))
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    failed = False
    for locker in data["lockers"]:
        if locker["error"]:
            failed = True
            print(f"::error::{locker['id']}: {locker['error']}")
        else:
            print(f"{locker['id']}: {locker['readings'][-1] if locker['readings'] else 'brak danych z 24 godzin'}")
    return int(failed)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(Path(sys.argv[1])))
