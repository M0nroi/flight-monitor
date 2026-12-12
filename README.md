---
title: FlyDeal Flight Monitor
emoji: ✈️
colorFrom: indigo
colorTo: green
sdk: docker
app_port: 7860
pinned: false
---

# ✈️ Flight Price Monitor (Google Flights & Skyscanner)

Script completo e automatizado para monitoramento e busca de passagens aéreas em **modo flexível (qualquer dia dentro de um período)**, com suporte a **Ida** ou **Ida e Volta**, links de comparação direta para **Google Flights**, **Skyscanner** e **Kayak**, além de alertas automáticos via terminal, som, Telegram e Discord.

---

## 🌟 Funcionalidades

- **Modo Livre / Range de Período**:
  - **Só Ida (`one-way`)**: Defina uma data de início e fim (ex: `2026-12-01` a `2026-12-15`). O script testa todos os dias e ranqueia do mais barato para o mais caro.
  - **Ida e Volta (`round-trip`)**: Defina o período de ida e a duração de estadia mínima/máxima (ex: 5 a 10 dias) ou período exato de retorno. O script calcula automaticamente todas as combinações válidas.
- **Integração em Tempo Real**:
  - Consulta direta aos servidores do Google Flights via Protobuf com alta velocidade (sem necessidade de chaves de API pagas ou navegadores lentos).
  - Suporte opcional a Tequila/Kiwi API.
- **Links Diretos para Comparação**:
  - Gera links prontos e clicáveis para **Google Flights**, **Skyscanner** e **Kayak** para cada data/oferta encontrada.
- **Alertas de Preço**:
  - Teto configurável (ex: avisar se achar passagem abaixo de R$ 900).
  - Notificação sonora e visual no console.
  - Alertas automáticos no **Telegram** ou **Discord Webhook**.
- **Modo Monitor Contínuo**:
  - Opção para rodar em segundo plano e checar os preços a cada X minutos.
- **Exportação de Dados**:
  - Salva automaticamente os resultados em `precos_encontrados.csv` (abertura direta no Excel com formatação UTF-8 BOM) e `precos_encontrados.json`.

---

## 🚀 Instalação e Requisitos

As dependências já estão instaladas no ambiente:
```bash
pip install -r requirements.txt
```

---

## 💻 Como Usar

### 1. Execução Rápida via Linha de Comando (CLI)

#### Exemplo 1: Só Ida com range livre de datas
```bash
python monitor.py --origin GRU --dest REC --from-date 2026-12-05 --to-date 2026-12-15 --trip one-way
```

#### Exemplo 2: Ida e Volta com permanência de 5 a 8 dias
```bash
python monitor.py --origin GRU --dest REC --from-date 2026-12-05 --to-date 2026-12-10 --min-stay 5 --max-stay 8 --trip round-trip
```

#### Exemplo 3: Alerta de preço teto com voos diretos apenas
```bash
python monitor.py --origin GRU --dest MIA --from-date 2026-12-01 --to-date 2026-12-10 --alert-price 3000 --max-stops 0
```

#### Exemplo 4: Modo Monitor Contínuo (checa a cada 60 minutos)
```bash
python monitor.py --origin GRU --dest REC --from-date 2026-12-05 --to-date 2026-12-12 --alert-price 800 --monitor --interval 60
```

#### Exemplo 5: Modo Interativo (Assistente passo a passo)
```bash
python monitor.py --interactive
```

---

### 2. Configuração via `config.json`

Você pode simplesmente editar o arquivo [config.json](file:///C:/Users/Administrator/.gemini/antigravity/scratch/flight_monitor/config.json) com seus parâmetros favoritos e rodar:

```bash
python monitor.py
```

Exemplo de `config.json`:
```json
{
  "trip": {
    "origin": "GRU",
    "destination": "REC",
    "type": "one-way",
    "departure_start_date": "2026-12-05",
    "departure_end_date": "2026-12-15",
    "min_stay_days": 5,
    "max_stay_days": 10,
    "adults": 1,
    "currency": "BRL",
    "alert_price_threshold": 850.0
  },
  "monitoring": {
    "enabled": false,
    "interval_minutes": 60,
    "sound_alert": true
  },
  "notifications": {
    "telegram": {
      "enabled": false,
      "bot_token": "SEU_BOT_TOKEN",
      "chat_id": "SEU_CHAT_ID"
    },
    "discord": {
      "enabled": false,
      "webhook_url": "https://discord.com/api/webhooks/..."
    }
  }
}
```

---

## 📁 Estrutura do Projeto

- [monitor.py](file:///C:/Users/Administrator/.gemini/antigravity/scratch/flight_monitor/monitor.py): Ponto de entrada com CLI, modo monitor e interativo.
- [scanner.py](file:///C:/Users/Administrator/.gemini/antigravity/scratch/flight_monitor/scanner.py): Gerador de combinações e executor concorrente com barra de progresso.
- [utils.py](file:///C:/Users/Administrator/.gemini/antigravity/scratch/flight_monitor/utils.py): Tratamento de ranges de datas e validações IATA.
- [providers/google_flights.py](file:///C:/Users/Administrator/.gemini/antigravity/scratch/flight_monitor/providers/google_flights.py): Consulta em tempo real ao Google Flights via protobuf.
- [providers/url_builder.py](file:///C:/Users/Administrator/.gemini/antigravity/scratch/flight_monitor/providers/url_builder.py): Gerador de links para Skyscanner, Google Flights e Kayak.
- [notifiers/console.py](file:///C:/Users/Administrator/.gemini/antigravity/scratch/flight_monitor/notifiers/console.py): Renderização visual elegante com tabelas e estatísticas.
- [notifiers/telegram.py](file:///C:/Users/Administrator/.gemini/antigravity/scratch/flight_monitor/notifiers/telegram.py) & [discord.py](file:///C:/Users/Administrator/.gemini/antigravity/scratch/flight_monitor/notifiers/discord.py): Disparo de mensagens automáticas.
- [notifiers/exporter.py](file:///C:/Users/Administrator/.gemini/antigravity/scratch/flight_monitor/notifiers/exporter.py): Exportação para CSV e JSON.
