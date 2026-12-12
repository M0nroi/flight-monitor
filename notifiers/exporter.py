"""
Exportador de resultados para CSV e JSON.
"""
import csv
import json
import os
from providers.base import FlightOffer


class FlightDataExporter:
    """Exporta lista de ofertas de voos para arquivos legíveis."""

    @staticmethod
    def to_csv(offers: list[FlightOffer], filepath: str) -> None:
        """Exporta para arquivo CSV com encoding UTF-8 com BOM para Excel abrir perfeitamente."""
        os.makedirs(os.path.dirname(os.path.abspath(filepath)), exist_ok=True)
        fieldnames = [
            "Ranking",
            "Origem",
            "Destino",
            "Data_Ida",
            "Hora_Ida",
            "Data_Volta",
            "Preco",
            "Moeda",
            "Companhias",
            "Paradas",
            "Duracao_Minutos",
            "Link_Google_Flights",
            "Link_Skyscanner",
            "Link_Kayak",
            "Encontrado_Em",
        ]

        with open(filepath, mode="w", newline="", encoding="utf-8-sig") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames, delimiter=";")
            writer.writeheader()
            for idx, o in enumerate(offers, start=1):
                links = o.get_links()
                writer.writerow({
                    "Ranking": idx,
                    "Origem": o.origin,
                    "Destino": o.destination,
                    "Data_Ida": o.departure_date,
                    "Hora_Ida": o.departure_time,
                    "Data_Volta": o.return_date or "Só Ida",
                    "Preco": f"{o.price:.2f}",
                    "Moeda": o.currency,
                    "Companhias": o.airlines_str,
                    "Paradas": o.stops_str,
                    "Duracao_Minutos": o.duration_minutes,
                    "Link_Google_Flights": links["google_flights"],
                    "Link_Skyscanner": links["skyscanner"],
                    "Link_Kayak": links["kayak"],
                    "Encontrado_Em": o.found_at,
                })

    @staticmethod
    def to_json(offers: list[FlightOffer], filepath: str) -> None:
        """Exporta lista completa de ofertas para JSON."""
        os.makedirs(os.path.dirname(os.path.abspath(filepath)), exist_ok=True)
        data = []
        for o in offers:
            links = o.get_links()
            data.append({
                "origin": o.origin,
                "destination": o.destination,
                "departure_date": o.departure_date,
                "departure_time": o.departure_time,
                "return_date": o.return_date,
                "price": o.price,
                "currency": o.currency,
                "airlines": o.airlines,
                "stops": o.stops,
                "duration_minutes": o.duration_minutes,
                "links": links,
                "details": o.details,
                "found_at": o.found_at,
            })

        with open(filepath, mode="w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
