#!/usr/bin/env python3
"""
Monitor de Preços de Passagens Aéreas (Google Flights, Skyscanner e outros).
Suporta busca flexível em range de datas (modo livre), ida ou ida e volta,
com alertas no terminal, Telegram, Discord e exportação para CSV/JSON.
"""
import argparse
from datetime import datetime
import json
import os
import sys
import time

from notifiers import (
    DiscordNotifier,
    FlightDataExporter,
    TelegramNotifier,
    console,
    display_results_table,
    display_summary_panel,
)
from providers import GoogleFlightsProvider, KiwiProvider
from scanner import FlightScanner
from utils import clean_iata


def play_sound():
    """Toca bipe de alerta no Windows caso o preço atinja o teto."""
    try:
        import winsound
        winsound.Beep(1000, 400)
        winsound.Beep(1500, 600)
    except Exception:
        print("\a", end="", flush=True)


def load_config(config_path: str = "config.json") -> dict:
    if os.path.exists(config_path):
        try:
            with open(config_path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception as e:
            console.print(f"[yellow]Aviso: Não foi possível ler {config_path}: {e}. Usando padrões.[/yellow]")
    return {}


def interactive_prompt() -> dict:
    """Modo assistente interativo para coletar os dados diretamente no terminal."""
    console.print("\n[bold cyan]=== Configuração Interativa de Busca de Voos ===[/bold cyan]\n")
    origin = console.input("[bold yellow]Aeroporto de Origem (ex: GRU, GIG, BSB): [/bold yellow]").strip().upper()
    dest = console.input("[bold yellow]Aeroporto de Destino (ex: REC, MIA, LIS): [/bold yellow]").strip().upper()

    trip_choice = console.input("[bold yellow]Tipo de viagem ([1] Só Ida, [2] Ida e Volta) [1]: [/bold yellow]").strip()
    trip_type = "round-trip" if trip_choice == "2" else "one-way"

    dep_start = console.input("[bold yellow]Data inicial de ida (YYYY-MM-DD): [/bold yellow]").strip()
    dep_end = console.input("[bold yellow]Data final de ida (YYYY-MM-DD): [/bold yellow]").strip()

    min_stay = 5
    max_stay = 10
    if trip_type == "round-trip":
        min_s = console.input("[bold yellow]Dias mínimos de estadia [5]: [/bold yellow]").strip()
        max_s = console.input("[bold yellow]Dias máximos de estadia [10]: [/bold yellow]").strip()
        min_stay = int(min_s) if min_s else 5
        max_stay = int(max_s) if max_s else 10

    alert_input = console.input("[bold yellow]Preço teto para alerta em R$ (ou deixe em branco): [/bold yellow]").strip()
    alert_price = float(alert_input) if alert_input else None

    return {
        "origin": origin,
        "destination": dest,
        "type": trip_type,
        "departure_start_date": dep_start,
        "departure_end_date": dep_end,
        "min_stay_days": min_stay,
        "max_stay_days": max_stay,
        "alert_price_threshold": alert_price,
    }


def run_cycle(cfg: dict, scanner: FlightScanner, notifiers: list):
    trip_cfg = cfg.get("trip", {})
    origin = clean_iata(trip_cfg.get("origin", "GRU"))
    dest = clean_iata(trip_cfg.get("destination", "REC"))
    trip_type = trip_cfg.get("type", "one-way")
    dep_start = trip_cfg.get("departure_start_date")
    dep_end = trip_cfg.get("departure_end_date")
    min_stay = trip_cfg.get("min_stay_days", 5)
    max_stay = trip_cfg.get("max_stay_days", 10)
    ret_start = trip_cfg.get("return_start_date")
    ret_end = trip_cfg.get("return_end_date")
    adults = trip_cfg.get("adults", 1)
    currency = trip_cfg.get("currency", "BRL")
    seat_type = trip_cfg.get("seat_type", "economy")
    max_stops = trip_cfg.get("max_stops")
    alert_threshold = trip_cfg.get("alert_price_threshold")

    now_str = datetime.now().strftime("%d/%m/%Y %H:%M:%S")
    console.print(f"\n[bold green]🚀 Iniciando varredura em {now_str}...[/bold green]")
    console.print(
        f"[dim]Rota: {origin} ➔ {dest} | Modalidade: {'Ida e Volta' if trip_type == 'round-trip' else 'Só Ida'} | "
        f"Janela de datas: {dep_start} até {dep_end}[/dim]\n"
    )

    offers = scanner.scan(
        origin=origin,
        destination=dest,
        trip_type=trip_type,
        dep_start=dep_start,
        dep_end=dep_end,
        min_stay_days=min_stay,
        max_stay_days=max_stay,
        ret_start=ret_start,
        ret_end=ret_end,
        adults=adults,
        currency=currency,
        seat_type=seat_type,
        max_stops=max_stops,
        max_price=None,
        show_progress=True,
    )

    if not offers:
        console.print("[red]❌ Nenhum voo encontrado no período informado.[/red]")
        return

    # Exibe tabela formatada
    display_results_table(offers, alert_price=alert_threshold)
    display_summary_panel(offers, alert_price=alert_threshold)

    # Exportações
    out_cfg = cfg.get("output", {})
    if out_cfg.get("export_csv", True):
        csv_file = out_cfg.get("csv_path", "precos_encontrados.csv")
        FlightDataExporter.to_csv(offers, csv_file)
        console.print(f"[dim]📁 Resultados exportados para CSV: [underline]{csv_file}[/underline][/dim]")

    if out_cfg.get("export_json", False):
        json_file = out_cfg.get("json_path", "precos_encontrados.json")
        FlightDataExporter.to_json(offers, json_file)
        console.print(f"[dim]📁 Resultados exportados para JSON: [underline]{json_file}[/underline][/dim]")

    # Verificação de Alertas
    cheapest = offers[0]
    if alert_threshold is not None and cheapest.price <= alert_threshold:
        console.print(
            f"\n[bold red on white] 🔥 ALERTA DISPARADO: Preço de R$ {cheapest.price:,.2f} atingiu o teto de R$ {alert_threshold:,.2f}! [/bold red on white]\n"
        )
        if cfg.get("monitoring", {}).get("sound_alert", True):
            play_sound()

        for notifier in notifiers:
            if notifier.is_configured:
                notifier.send_alert(cheapest, alert_price=alert_threshold)


def main():
    parser = argparse.ArgumentParser(description="Monitor de Preços de Passagens Aéreas")
    parser.add_argument("--config", default="config.json", help="Caminho do arquivo config.json")
    parser.add_argument("--origin", help="Aeroporto de origem (ex: GRU)")
    parser.add_argument("--dest", help="Aeroporto de destino (ex: REC)")
    parser.add_argument("--trip", choices=["one-way", "round-trip"], help="Tipo de viagem")
    parser.add_argument("--from-date", help="Data início do range (YYYY-MM-DD)")
    parser.add_argument("--to-date", help="Data fim do range (YYYY-MM-DD)")
    parser.add_argument("--min-stay", type=int, help="Mínimo de dias no destino (Ida e Volta)")
    parser.add_argument("--max-stay", type=int, help="Máximo de dias no destino (Ida e Volta)")
    parser.add_argument("--alert-price", type=float, help="Preço máximo para disparo de alerta")
    parser.add_argument("--max-stops", type=int, help="Número máximo de paradas (0 para voos diretos)")
    parser.add_argument("--currency", default=None, help="Moeda (ex: BRL, USD)")
    parser.add_argument("--monitor", action="store_true", help="Ativa modo monitor contínuo (loop periódico)")
    parser.add_argument("--interval", type=int, help="Intervalo em minutos no modo monitor contínuo")
    parser.add_argument("--interactive", action="store_true", help="Inicia assistente interativo de configuração")
    args = parser.parse_args()

    # Carrega config base
    cfg = load_config(args.config)
    trip_cfg = cfg.setdefault("trip", {})

    if args.interactive:
        prompt_data = interactive_prompt()
        for k, v in prompt_data.items():
            if v is not None:
                trip_cfg[k] = v
    else:
        # Sobrescreve com flags CLI se fornecidas
        if args.origin:
            trip_cfg["origin"] = args.origin
        if args.dest:
            trip_cfg["destination"] = args.dest
        if args.trip:
            trip_cfg["type"] = args.trip
        if args.from_date:
            trip_cfg["departure_start_date"] = args.from_date
        if args.to_date:
            trip_cfg["departure_end_date"] = args.to_date
        if args.min_stay:
            trip_cfg["min_stay_days"] = args.min_stay
        if args.max_stay:
            trip_cfg["max_stay_days"] = args.max_stay
        if args.alert_price:
            trip_cfg["alert_price_threshold"] = args.alert_price
        if args.max_stops is not None:
            trip_cfg["max_stops"] = args.max_stops
        if args.currency:
            trip_cfg["currency"] = args.currency

    if args.monitor:
        cfg.setdefault("monitoring", {})["enabled"] = True
    if args.interval:
        cfg.setdefault("monitoring", {})["interval_minutes"] = args.interval

    # Inicializa Provedores
    providers = []
    if cfg.get("providers", {}).get("google_flights", True):
        providers.append(GoogleFlightsProvider())

    kiwi_key = cfg.get("providers", {}).get("kiwi_api_key")
    if kiwi_key:
        providers.append(KiwiProvider(api_key=kiwi_key))

    # Inicializa Notificadores
    notifiers = []
    tg_cfg = cfg.get("notifications", {}).get("telegram", {})
    if tg_cfg.get("enabled", False):
        notifiers.append(TelegramNotifier(bot_token=tg_cfg.get("bot_token"), chat_id=tg_cfg.get("chat_id")))

    dc_cfg = cfg.get("notifications", {}).get("discord", {})
    if dc_cfg.get("enabled", False):
        notifiers.append(DiscordNotifier(webhook_url=dc_cfg.get("webhook_url")))

    scanner = FlightScanner(providers=providers, max_workers=3, request_delay=0.3)

    is_monitor_mode = cfg.get("monitoring", {}).get("enabled", False)
    interval_minutes = cfg.get("monitoring", {}).get("interval_minutes", 60)

    try:
        if not is_monitor_mode:
            run_cycle(cfg, scanner, notifiers)
        else:
            console.print(
                f"[bold magenta]🔄 Modo de Monitoramento Contínuo Ativado (verificação a cada {interval_minutes} min)...[/bold magenta]"
            )
            while True:
                run_cycle(cfg, scanner, notifiers)
                console.print(
                    f"\n[cyan]💤 Aguardando {interval_minutes} minutos para a próxima verificação (Ctrl+C para encerrar)...[/cyan]"
                )
                time.sleep(interval_minutes * 60)
    except KeyboardInterrupt:
        console.print("\n[yellow]Monitoramento interrompido pelo usuário.[/yellow]")
        sys.exit(0)


if __name__ == "__main__":
    main()
