"""Pobiera indeks jakości powietrza paczkomatów i utrzymuje historię z 24 godzin.

Użycie: python3 scripts/collect.py ŚCIEŻKA_DO_DATA_JSON
Kod wyjścia 1 oznacza, że co najmniej jednego paczkomatu nie udało się odczytać.
"""
import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

API = "https://api-pl-points.easypack24.net/v1/points/"
CONFIG = Path(__file__).resolve().parent.parent / "lockers.json"
HISTORY = timedelta(hours=24)
ATTEMPTS = 3


def load_config(path=CONFIG):
    ids = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
        raise ValueError("lockers.json musi być listą identyfikatorów")
    ids = list(dict.fromkeys(i.strip().upper() for i in ids))
    for locker_id in ids:
        if not re.fullmatch(r"[A-Z0-9_-]+", locker_id):
            raise ValueError(f"Nieprawidłowy identyfikator: {locker_id!r}")
    return ids


def fetch(locker_id):
    request = urllib.request.Request(
        API + locker_id, headers={"Accept": "application/json", "User-Agent": "locker-air/1.0"}
    )
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                point = json.load(response)
            break
        except (OSError, ValueError):
            if attempt == ATTEMPTS:
                raise
            time.sleep(2 * attempt)
    # Dla nieznanego paczkomatu API zwraca HTTP 200 z opisem błędu w treści.
    if point.get("name") != locker_id:
        raise ValueError(point.get("error") or "nieoczekiwana odpowiedź API")
    return point


def update(previous, ids, now, fetch=fetch):
    """Zwraca nowy stan danych; błąd jednego paczkomatu nie blokuje pozostałych."""
    known = {locker["id"]: locker for locker in previous.get("lockers", [])}
    lockers = []
    for locker_id in ids:
        locker = {"address": None, "readings": [], **known.get(locker_id, {}), "id": locker_id, "error": None}
        readings = list(locker["readings"])
        try:
            point = fetch(locker_id)
            address = point.get("address") or {}
            locker["address"] = ", ".join(filter(None, [address.get("line1"), address.get("line2")])) or None
            readings.append({"time": now.isoformat(timespec="seconds"), "level": point.get("air_index_level")})
        except (OSError, ValueError) as error:
            locker["error"] = str(error)
        locker["readings"] = [r for r in readings if datetime.fromisoformat(r["time"]) >= now - HISTORY]
        lockers.append(locker)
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
            print(f"{locker['id']}: {locker['readings'][-1]['level']}")
    return int(failed)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(Path(sys.argv[1])))
