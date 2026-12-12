"""
Módulo de notificação e compartilhamento via WhatsApp.
Suporta envio automatizado via Webhook (Evolution API, Z-API, Baileys, etc.)
e gerador de link direto 'wa.me' para compartilhamento instantâneo no WhatsApp.
"""
import logging
from urllib.parse import quote
import requests
from providers.base import FlightOffer

logger = logging.getLogger(__name__)


class WhatsAppNotifier:
    """Gerencia envio de alertas de passagens e promoções para o WhatsApp."""

    def __init__(self, webhook_url: str | None = None, api_token: str | None = None, phone_number: str | None = None):
        self.webhook_url = webhook_url
        self.api_token = api_token
        self.phone_number = phone_number

    @property
    def is_configured(self) -> bool:
        return bool(self.webhook_url and self.webhook_url.startswith("http"))

    @staticmethod
    def format_message(offer: FlightOffer, alert_price: float | None = None) -> str:
        """Formata mensagem atraente de promoção para o WhatsApp."""
        links = offer.get_links()
        badge = f"🔥 *{offer.deal_type}* 🔥\n\n" if offer.deal_type else "🚨 *ALERTA DE PASSAGEM AÉREA* 🚨\n\n"

        volta_str = f"📅 *Volta:* {offer.return_date}\n" if offer.return_date else "📅 *Tipo:* Só Ida\n"
        desc_str = f"📉 *Desconto:* {offer.historical_discount:.0f}% abaixo da média histórica\n" if offer.historical_discount else ""

        msg = (
            f"{badge}"
            f"✈️ *Rota:* {offer.origin} ➔ {offer.destination}\n"
            f"💰 *Preço:* R$ {offer.price:,.2f} {offer.currency}\n"
            f"{desc_str}"
            f"📅 *Ida:* {offer.departure_date} ({offer.departure_time})\n"
            f"{volta_str}"
            f"🏢 *Cia Aérea:* {offer.airlines_str}\n"
            f"🛑 *Conexões:* {offer.stops_str}\n"
            f"⏱️ *Duração:* {offer.duration_formatted}\n"
            f"👥 *Passageiros:* {offer.passengers_str}\n"
            f"🧳 *Bagagens:* {offer.bags_str}\n\n"
            f"🔗 *Google Flights:* {links['google_flights']}\n"
            f"🔗 *Skyscanner:* {links['skyscanner']}\n"
        )

        if alert_price:
            msg += f"\n🎯 *Teto Configurado:* R$ {alert_price:,.2f}"

        return msg

    @classmethod
    def generate_share_link(cls, offer: FlightOffer, phone: str = "") -> str:
        """Gera link direto de compartilhamento 'wa.me'."""
        text = cls.format_message(offer)
        encoded_text = quote(text)
        if phone:
            clean_phone = "".join(filter(str.isdigit, phone))
            return f"https://wa.me/{clean_phone}?text={encoded_text}"
        return f"https://wa.me/?text={encoded_text}"

    def send_alert(self, offer: FlightOffer, alert_price: float | None = None) -> bool:
        """Dispara webhook para a API do WhatsApp configurada."""
        if not self.is_configured:
            return False

        message_text = self.format_message(offer, alert_price=alert_price)
        payload = {
            "number": self.phone_number or "",
            "message": message_text,
            "text": message_text,
            "route": f"{offer.origin}-{offer.destination}",
            "price": offer.price,
            "url": offer.deep_link,
        }

        headers = {"Content-Type": "application/json"}
        if self.api_token:
            headers["Authorization"] = f"Bearer {self.api_token}"
            headers["apikey"] = self.api_token

        try:
            resp = requests.post(self.webhook_url, json=payload, headers=headers, timeout=12)
            if resp.status_code in (200, 201, 202, 204):
                logger.info("[WhatsApp] Alerta enviado via webhook com sucesso.")
                return True
            else:
                logger.warning(f"[WhatsApp] Falha ao enviar: {resp.status_code} - {resp.text[:200]}")
                return False
        except Exception as exc:
            logger.error(f"[WhatsApp] Erro na requisição: {exc}")
            return False
