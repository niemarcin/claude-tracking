# Jakość powietrza przy paczkomatach

Statyczna strona z indeksem jakości powietrza z paczkomatów InPost: bieżący odczyt i wykres z 24 godzin.

## Dodanie paczkomatu

Dopisz identyfikator w `lockers.json` na gałęzi `master`:

```json
["SIW01BAPP", "INNY_ID"]
```

Wiele paczkomatów nie podaje indeksu. Sprawdź pole `air_index_level` pod adresem
`https://api-pl-points.easypack24.net/v1/points/<ID>`; `null` oznacza brak danych.

## Uruchomienie na GitHub

1. Ustaw repozytorium jako publiczne (albo miej plan z Pages dla repozytoriów prywatnych).
2. W **Settings > Pages > Source** wybierz **GitHub Actions**.
3. Scal kod do `master`. Workflow uruchomi się po scaleniu, a potem co godzinę.

Workflow `.github/workflows/update.yml` zapisuje odczyty na gałęzi `data` i publikuje katalog `site`.

## Lokalnie

```sh
python3 -m unittest discover -s tests
python3 scripts/collect.py site/data.json
python3 -m http.server -d site
```

## Ograniczenia

API podaje tylko ogólny indeks. Temperatury, wilgotności, ciśnienia i stężeń PM w nim nie ma.
