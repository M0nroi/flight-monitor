"""
Módulo de notificação via Telegram Bot.
Dispara alertas imediatos quando passagens abaixo do preço teto forem encontradas.
"""
import logging
import requests
from providers.base import FlightOffer

logger = logging.getLogger(__name__)


class TelegramNotifier:
    def __init__(self, bot_token: str | None = None, chat_id: str | None = None):
        self.bot_token = bot_token
        self.chat_id = chat_id

    @property
    def is_configured(self) -> bool:
        return bool(self.bot_token and self.chat_id)

    def send_alert(self, offer: FlightOffer, alert_price: float | None = None) -> bool:
        """Envia mensagem no Telegram com detalhes do voo."""
        if not self.is_configured:
            return False

        links = offer.get_links()
        volta_str = f"\n📅 <b>Data Volta:</b> {offer.return_date}" if offer.return_date else "\n📅 <b>Tipo:</b> Só Ida"

        msg = (
            f"🚨 <b>ALERTA DE PASSAGEM AÉREA BARATA!</b> 🚨\n\n"
            f"✈️ <b>Rota:</b> {offer.origin} ➔ {offer.destination}\n"
            f"💰 <b>Preço:</b> R$ {offer.price:,.2f} {offer.currency}\n"
            f"📅 <b>Data Ida:</b> {offer.departure_date} ({offer.departure_time}){volta_str}\n"
            f"🏢 <b>Cia Aérea:</b> {offer.airlines_str}\n"
            f"🛑 <b>Paradas:</b> {offer.stops_str}\n"
            f"⏱️ <b>Duração:</b> {offer.duration_formatted}\n\n"
            f"🔗 <a href='{links['google_flights']}'>Ver no Google Flights</a>\n"
            f"🔗 <a href='{links['skyscanner']}'>Ver no Skyscanner</a>\n"
        )

        if alert_price:
            msg += f"\n<i>Teto configurado: R$ {alert_price:,.2f}</i>"

        url = f"https://api.telegram.org/bot{self.bot_token}/sendMessage"
        payload = {
            "chat_id": self.chat_id,
            "text": msg,
            "parse_mode": "HTML",
            "disable_web_page_preview": False,
        }

        try:
            resp = requests.post(url, json=payload, timeout=10)
            if resp.status_code == 200:
                logger.info("[Telegram] Alerta enviado com sucesso.")
                return True
            else:
                logger.warning(f"[Telegram] Falha ao enviar: {resp.text}")
                return False
        except Exception as exc:
            logger.error(f"[Telegram] Erro na requisição: {exc}")
            return False
