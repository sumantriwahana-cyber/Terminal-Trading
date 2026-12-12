import os
import time
from urllib.parse import urlparse
import httpx
from celery.utils.log import get_task_logger
from app.celery_app import celery_app

logger = get_task_logger(__name__)

ALLOWED_DISCORD_HOSTS = {
    "discord.com",
    "discordapp.com",
    "ptb.discord.com",
    "canary.discord.com",
}


def validate_discord_webhook(url: str) -> bool:
    try:
        parsed = urlparse(url.strip())
        return (
            parsed.scheme == "https"
            and parsed.hostname in ALLOWED_DISCORD_HOSTS
            and parsed.path.startswith("/api/webhooks/")
        )
    except Exception:
        return False


@celery_app.task(bind=True, max_retries=4, default_retry_delay=5)
def dispatch_telegram_alert(
    self,
    bot_token: str,
    chat_id: str,
    title: str,
    message: str,
    symbol: str = "SYSTEM",
):
    if not bot_token or not chat_id:
        raise ValueError("Missing Telegram bot_token or chat_id")

    url = f"https://api.telegram.org/bot{bot_token}/sendMessage"
    payload = {
        "chat_id": chat_id,
        "text": f"<b>{title}</b>\n<code>{symbol}</code>\n{message}",
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
    }
    try:
        with httpx.Client(timeout=8.0) as client:
            resp = client.post(url, json=payload)
            if resp.status_code == 429 or resp.status_code >= 500:
                raise RuntimeError(f"Transient Telegram error {resp.status_code}")
            resp.raise_for_status()
        return {"channel": "TELEGRAM", "symbol": symbol, "status": "DELIVERED", "ts": time.time()}
    except Exception as exc:
        logger.warning("Telegram dispatch retry for %s: %s", symbol, exc)
        raise self.retry(exc=exc, countdown=2 ** self.request.retries)


@celery_app.task(bind=True, max_retries=4, default_retry_delay=5)
def dispatch_discord_webhook(
    self,
    webhook_url: str,
    title: str,
    message: str,
    symbol: str = "SYSTEM",
    color: int = 0x0EA5E9,
):
    if not validate_discord_webhook(webhook_url):
        raise ValueError("Blocked invalid Discord webhook URL")

    payload = {
        "username": "QUANTUM AI Terminal",
        "embeds": [
            {
                "title": f"{title} ({symbol})",
                "description": message,
                "color": color,
            }
        ],
    }
    try:
        with httpx.Client(timeout=8.0) as client:
            resp = client.post(webhook_url, json=payload)
            if resp.status_code == 429 or resp.status_code >= 500:
                raise RuntimeError(f"Transient Discord error {resp.status_code}")
            resp.raise_for_status()
        return {"channel": "DISCORD", "symbol": symbol, "status": "DELIVERED", "ts": time.time()}
    except Exception as exc:
        logger.warning("Discord dispatch retry for %s: %s", symbol, exc)
        raise self.retry(exc=exc, countdown=2 ** self.request.retries)


@celery_app.task
def dispatch_signal_broadcast(event: dict):
    """Fan out trading signals or price alerts to configured Telegram & Discord channels."""
    tg_token = event.get("telegram_bot_token") or os.getenv("TELEGRAM_BOT_TOKEN")
    tg_chat = event.get("telegram_chat_id") or os.getenv("TELEGRAM_CHAT_ID")
    discord_url = event.get("discord_webhook_url") or os.getenv("DISCORD_WEBHOOK_URL")

    symbol = str(event.get("symbol", "UNKNOWN"))
    title = str(event.get("title", "QUANTUM Alert"))
    message = str(event.get("message", ""))
    dispatched = []

    if event.get("telegram_enabled") and tg_token and tg_chat:
        res = dispatch_telegram_alert.delay(tg_token, tg_chat, title, message, symbol)
        dispatched.append({"channel": "TELEGRAM", "task_id": res.id})

    if event.get("discord_enabled") and discord_url:
        res = dispatch_discord_webhook.delay(discord_url, title, message, symbol)
        dispatched.append({"channel": "DISCORD", "task_id": res.id})

    return {"symbol": symbol, "queued": dispatched}
