"""
Módulo de notificação via Discord Webhook.
"""
import logging
import requests
from providers.base import FlightOffer

logger = logging.getLogger(__name__)


class DiscordNotifier:
    def __init__(self, webhook_url: str | None = None):
        self.webhook_url = webhook_url

    @property
    def is_configured(self) -> bool:
        return bool(self.webhook_url and self.webhook_url.startswith("http"))

    def send_alert(self, offer: FlightOffer, alert_price: float | None = None) -> bool:
        """Dispara webhook no Discord com Rich Embed."""
        if not self.is_configured:
            return False

        links = offer.get_links()
        volta_str = offer.return_date if offer.return_date else "Só Ida"

        embed = {
            "title": f"✈️ Alerta de Passagem: {offer.origin} ➔ {offer.destination}",
            "description": f"Encontrado voo por **R$ {offer.price:,.2f} {offer.currency}**!",
            "color": 3066993,  # Verde
            "fields": [
                {"name": "📅 Ida", "value": f"{offer.departure_date} ({offer.departure_time})", "inline": True},
                {"name": "📅 Volta", "value": volta_str, "inline": True},
                {"name": "🏢 Cia Aérea", "value": offer.airlines_str, "inline": True},
                {"name": "🛑 Paradas", "value": offer.stops_str, "inline": True},
                {"name": "⏱️ Duração", "value": offer.duration_formatted, "inline": True},
                {"name": "🔗 Links de Compra", "value": f"[Google Flights]({links['google_flights']}) | [Skyscanner]({links['skyscanner']})", "inline": False},
            ],
            "footer": {"text": "Monitor de Passagens Aéreas • Modo Range Flexível"}
        }

        if alert_price:
            embed["fields"].append({"name": "🎯 Teto Configurado", "value": f"R$ {alert_price:,.2f}", "inline": True})

        payload = {
            "username": "Flight Price Bot",
            "embeds": [embed],
        }

        try:
            resp = requests.post(self.webhook_url, json=payload, timeout=10)
            if resp.status_code in (200, 204):
                logger.info("[Discord] Webhook disparado com sucesso.")
                return True
            else:
                logger.warning(f"[Discord] Falha ao enviar: {resp.status_code} - {resp.text}")
                return False
        except Exception as exc:
            logger.error(f"[Discord] Erro na requisição: {exc}")
            return False
