# Śledzenie przesyłki Poczta Polska

Skrypt sprawdza status przesyłki na emonitoring.poczta-polska.pl co 6 godzin i wysyła e-mail, gdy paczka zostanie doręczona.

## Wymagania

- Python 3.9+
- Playwright + Chromium

## Instalacja

```bash
pip install -r requirements.txt
playwright install chromium
```

## Konfiguracja

Skopiuj `.env.example` do `.env` i uzupełnij dane:

```bash
cp .env.example .env
```

Wymagane zmienne:
| Zmienna | Opis |
|---|---|
| `RECIPIENT_EMAIL` | Adres e-mail odbiorcy powiadomienia |
| `SMTP_HOST` | Serwer SMTP (np. `smtp.gmail.com`) |
| `SMTP_USER` | Login SMTP |
| `SMTP_PASSWORD` | Hasło SMTP (dla Gmail: App Password) |

Opcjonalne:
| Zmienna | Domyślnie | Opis |
|---|---|---|
| `TRACKING_NUMBER` | `00759007734078687282` | Numer przesyłki |
| `SMTP_PORT` | `587` | Port SMTP |
| `SENDER_EMAIL` | = `SMTP_USER` | Adres nadawcy |
| `CHROMIUM_EXECUTABLE` | *(auto)* | Ścieżka do przeglądarki Chromium |

## Uruchomienie ręczne

```bash
source .env && python3 tracker.py
```

## Harmonogram (co 6 godzin)

Dodaj do crontab (`crontab -e`):

```
0 */6 * * * cd /home/user/claude-tracking && /usr/bin/env bash -c 'source .env && python3 tracker.py' >> /var/log/package-tracker.log 2>&1
```

Sprawdź logi:
```bash
tail -f /var/log/package-tracker.log
```

## Stan

Skrypt zapisuje aktualny status w `state.json` (plik ignorowany przez git). Powiadomienie e-mail jest wysyłane tylko raz — gdy status zmieni się na doręczoną.
