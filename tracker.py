#!/usr/bin/env python3
import json
import os
import smtplib
import sys
import time
from datetime import datetime
from email.mime.text import MIMEText
from pathlib import Path

TRACKING_NUMBER = os.environ.get("TRACKING_NUMBER", "00759007734078687282")
RECIPIENT_EMAIL = os.environ.get("RECIPIENT_EMAIL", "")
SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USER = os.environ.get("SMTP_USER", "")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
SENDER_EMAIL = os.environ.get("SENDER_EMAIL", SMTP_USER)

STATE_FILE = Path(__file__).parent / "state.json"
TRACKING_URL = f"https://emonitoring.poczta-polska.pl/?numer={TRACKING_NUMBER}"


def log(msg: str) -> None:
    print(f"[{datetime.now().isoformat(timespec='seconds')}] {msg}", flush=True)


def load_state() -> dict:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text())
        except (json.JSONDecodeError, OSError):
            pass
    return {"current_status": None, "notified_delivered": False, "last_checked": None}


def save_state(state: dict) -> None:
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=2))


CHROMIUM_PATH = os.environ.get(
    "CHROMIUM_EXECUTABLE",
    "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
)


def fetch_status(retries: int = 3) -> str:
    from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

    launch_kwargs: dict = {"headless": True}
    if os.path.exists(CHROMIUM_PATH):
        launch_kwargs["executable_path"] = CHROMIUM_PATH

    for attempt in range(1, retries + 1):
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(**launch_kwargs)
                context = browser.new_context(ignore_https_errors=True)
                page = context.new_page()
                page.goto(TRACKING_URL, wait_until="networkidle", timeout=45000)
                content = page.inner_text("body")
                context.close()
                browser.close()
                return content
        except PWTimeout:
            log(f"Timeout na próbie {attempt}/{retries}")
        except Exception as exc:
            log(f"Błąd na próbie {attempt}/{retries}: {exc}")
        if attempt < retries:
            wait = 30 * attempt
            log(f"Ponawiam za {wait}s...")
            time.sleep(wait)

    raise RuntimeError(f"Nie udało się pobrać statusu po {retries} próbach")


def parse_delivered(page_text: str) -> tuple[bool, str]:
    """Return (is_delivered, status_summary)."""
    lines = [l.strip() for l in page_text.splitlines() if l.strip()]
    # Look for key status words
    delivered_keywords = ["doręczon", "doreczono", "odebran", "dostarczono"]
    status_summary = ""
    for line in lines:
        lower = line.lower()
        # Skip navigation/chrome noise
        if len(line) > 5 and any(kw in lower for kw in ["status", "przesyłk", "numer", "śledzeni", "tracking", "doręczon", "nadano", "przyjęto", "sortowni", "w drodze", "w trakcie", "awizo"]):
            status_summary = line
            break
    is_delivered = any(kw in page_text.lower() for kw in delivered_keywords)
    return is_delivered, status_summary or "nieznany"


def send_email(status: str) -> None:
    if not all([RECIPIENT_EMAIL, SMTP_HOST, SMTP_USER, SMTP_PASSWORD]):
        log("UWAGA: Brak konfiguracji SMTP — e-mail nie zostanie wysłany.")
        log("Ustaw zmienne: RECIPIENT_EMAIL, SMTP_HOST, SMTP_USER, SMTP_PASSWORD")
        return

    body = (
        f"Twoja przesyłka {TRACKING_NUMBER} została doręczona.\n\n"
        f"Status: {status}\n\n"
        f"Sprawdź szczegóły: {TRACKING_URL}"
    )
    msg = MIMEText(body, "plain", "utf-8")
    msg["Subject"] = f"Przesyłka {TRACKING_NUMBER} — doręczona"
    msg["From"] = SENDER_EMAIL
    msg["To"] = RECIPIENT_EMAIL

    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT) as smtp:
            smtp.ehlo()
            smtp.starttls()
            smtp.login(SMTP_USER, SMTP_PASSWORD)
            smtp.sendmail(SENDER_EMAIL, [RECIPIENT_EMAIL], msg.as_string())
        log(f"E-mail wysłany do {RECIPIENT_EMAIL}")
    except Exception as exc:
        log(f"Błąd wysyłki e-mail: {exc}")
        raise


def main() -> None:
    log(f"Sprawdzam przesyłkę {TRACKING_NUMBER}...")

    try:
        page_text = fetch_status()
    except RuntimeError as exc:
        log(str(exc))
        sys.exit(1)

    is_delivered, status = parse_delivered(page_text)
    log(f"Status: {status!r} | Doręczona: {is_delivered}")

    state = load_state()
    previously_notified = state.get("notified_delivered", False)

    state["current_status"] = status
    state["last_checked"] = datetime.now().isoformat(timespec="seconds")

    if is_delivered and not previously_notified:
        log("Status zmienił się na DORĘCZONA — wysyłam e-mail...")
        send_email(status)
        state["notified_delivered"] = True

    save_state(state)
    log("Gotowe.")


if __name__ == "__main__":
    main()
