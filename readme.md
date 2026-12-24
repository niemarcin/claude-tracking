# Powietrze i pogoda przy paczkomatach

Statyczna strona z danymi z czujników paczkomatów InPost: indeks jakości powietrza, PM2.5, PM10,
temperatura, ciśnienie i wilgotność. Pokazuje bieżący odczyt i wykresy z 24 godzin.
Paczkomaty wybrane z listy rozwijanej (do 8) są porównywane na wspólnych wykresach.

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

## Źródło danych

- `/v1/points/<ID>`: adres i ogólny indeks jakości powietrza.
- `/v1/points/<ID>/air-sensors`: pomiary z czujników. Adres pochodzi z integracji
  [CyberDeer/InPost-Air](https://github.com/CyberDeer/InPost-Air). Nie znaleźliśmy jego oficjalnej
  dokumentacji, więc może się zmienić bez zapowiedzi.

Norma WHO podawana przez API może być inna dla różnych paczkomatów, więc procentów nie należy porównywać.
