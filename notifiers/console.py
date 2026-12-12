"""
Renderizador de visualização no console usando Rich.
Exibe tabelas estilizadas, destaques de melhores preços e painéis de resumo.
"""
from rich.console import Console
from rich.panel import Panel
from rich.table import Table
from rich.text import Text
from providers.base import FlightOffer

console = Console()


def display_results_table(
    offers: list[FlightOffer],
    title: str = "Melhores Ofertas Encontradas (Modo Livre)",
    max_display: int = 15,
    alert_price: float | None = None,
) -> None:
    """Exibe tabela formatada com os melhores voos encontrados."""
    if not offers:
        console.print("[yellow]Nenhum voo encontrado para os filtros selecionados.[/yellow]")
        return

    table = Table(
        title=f"✈️  {title}",
        title_style="bold cyan",
        header_style="bold magenta",
        show_lines=True,
    )

    table.add_column("#", justify="center", style="dim", width=4)
    table.add_column("Ida", justify="center", style="cyan")
    table.add_column("Volta", justify="center", style="cyan")
    table.add_column("Rota", justify="center", style="bold")
    table.add_column("Cia Aérea", justify="left")
    table.add_column("Paradas", justify="center")
    table.add_column("Duração", justify="center")
    table.add_column("Preço", justify="right", style="bold")
    table.add_column("Links de Comparação", justify="center")

    min_price = min(o.price for o in offers)

    for idx, offer in enumerate(offers[:max_display], start=1):
        is_cheapest = offer.price == min_price
        is_alert = alert_price is not None and offer.price <= alert_price

        # Estilo do preço
        if is_alert:
            price_style = "bold green on black"
            badge = " 🔥 ALERTA"
        elif is_cheapest:
            price_style = "bold green"
            badge = " 🏆 MELHOR"
        else:
            price_style = "bold white"
            badge = ""

        price_text = f"R$ {offer.price:,.2f}{badge}"

        ret_date_str = offer.return_date if offer.return_date else "Só Ida"

        # Links curtos
        links = offer.get_links()
        link_str = f"[link={links['google_flights']}][Google][/link] | [link={links['skyscanner']}][Skyscanner][/link]"

        table.add_row(
            str(idx),
            f"{offer.departure_date}\n{offer.departure_time}",
            ret_date_str,
            f"{offer.origin} -> {offer.destination}",
            offer.airlines_str,
            offer.stops_str,
            offer.duration_formatted,
            Text(price_text, style=price_style),
            link_str,
        )

    console.print(table)


def display_summary_panel(offers: list[FlightOffer], alert_price: float | None = None) -> None:
    """Exibe painel com estatísticas da varredura."""
    if not offers:
        return

    prices = [o.price for o in offers]
    cheapest = min(offers, key=lambda o: o.price)
    avg_price = sum(prices) / len(prices)
    highest_price = max(prices)
    economy = ((avg_price - cheapest.price) / avg_price) * 100 if avg_price > 0 else 0

    content = f"""
    [bold green]🏆 Menor Preço Encontrado:[/bold green] [bold white]R$ {cheapest.price:,.2f}[/bold white] ({cheapest.airlines_str})
    📅 [cyan]Data Ida:[/cyan] {cheapest.departure_date} (Hora: {cheapest.departure_time})
    📅 [cyan]Data Volta:[/cyan] {cheapest.return_date if cheapest.return_date else 'Só Ida'}
    ⚡ [yellow]Duração / Paradas:[/yellow] {cheapest.duration_formatted} ({cheapest.stops_str})
    📊 [magenta]Preço Médio no Período:[/magenta] R$ {avg_price:,.2f} | [red]Mais Alto:[/red] R$ {highest_price:,.2f}
    💰 [bold yellow]Economia do Melhor Dia:[/bold yellow] {economy:.1f}% abaixo da média
    🔗 [bold blue]Link Google Flights:[/bold blue] {cheapest.deep_link}
    🔗 [bold blue]Link Skyscanner:[/bold blue] {cheapest.get_links()['skyscanner']}
    """

    if alert_price is not None:
        if cheapest.price <= alert_price:
            content += f"\n    [bold green]🎯 META ATINGIDA: O valor está abaixo do teto de R$ {alert_price:,.2f}![/bold green]"
        else:
            diff = cheapest.price - alert_price
            content += f"\n    [dim]Ainda R$ {diff:,.2f} acima do valor de alerta (R$ {alert_price:,.2f})[/dim]"

    panel = Panel(
        content.strip(),
        title="[bold yellow]📊 Resumo da Varredura (Modo Flexível)[/bold yellow]",
        border_style="green",
    )
    console.print(panel)
