# Guia de Deploy 100% Gratuito — Hugging Face Spaces + Turso

O projeto já está configurado com:
- **Frontmatter Hugging Face Spaces** no topo do [README.md](README.md) (`sdk: docker`, `app_port: 7860`)
- **[Dockerfile](Dockerfile)** multi-stage rodando como usuário não-root `UID 1000` (exigência do HF Spaces) na porta `7860`
- **Persistência na nuvem via [turso_db.py](turso_db.py)** (usa apenas `requests` via HTTP API do Turso — zero perda de histórico de 18 meses, estratégias e `config.json` mesmo se o Space reiniciar!)
- **Endpoint `/healthz`** leve para Keep-Alive (evita o sleep de 48h do Hugging Face Spaces).

---

## Passo 1 — Criar o banco SQLite grátis na nuvem (Turso — sem cartão, 5 GB grátis)
1. Acesse https://turso.tech e crie conta com GitHub.
2. Crie um banco de dados (ex.: `flight-monitor`, região mais próxima).
3. No painel do banco, copie dois valores:
   - **Database URL** (`libsql://flight-monitor-SEUUSER.turso.io`)
   - **Auth Token** (botão *Create Token* -> escolha expiração *Never* / longa duração).

*(Opcional: se quiser testar primeiro sem Turso, o Space já sobe e funciona com SQLite local, mas reinicia o histórico se o Space sofrer rebuild.)*

---

## Passo 2 — Criar o Space no Hugging Face (16 GB RAM grátis, sem cartão)
1. Acesse https://huggingface.co/new-space
2. Preencha:
   - **Space name:** `flight-monitor` (ou o nome que preferir)
   - **License:** MIT
   - **Select the Space SDK:** **Docker** -> template **Blank**
   - **Space hardware:** `CPU basic · 2 vCPU · 16 GB RAM · Free`
   - **Visibility:** **Private** (só você acessa) ou **Public** (necessário se quiser pingar `/healthz` sem token de autenticação!).
3. Clique em **Create Space**.

---

## Passo 3 — Configurar os Secrets no Space (para nunca perder dados)
No seu Space recém-criado, abra **Settings → Variables and secrets → New secret**:
1. `TURSO_DATABASE_URL` = `libsql://flight-monitor-SEUUSER.turso.io`
2. `TURSO_AUTH_TOKEN` = `seu-token-do-turso`

Quando o Space subir, você pode conferir em `https://SEU-USER-flight-monitor.hf.space/healthz` — ele retornará `"storage": "turso-cloud"`.

---

## Passo 4 — Subir os arquivos do projeto para o Space

Você tem duas formas super fáceis:

### Opção A — Via Git (mais rápido, direto da pasta `flight_monitor`)
Primeiro gere um token de escrita no Hugging Face: https://huggingface.co/settings/tokens (**Write**).

Depois rode no PowerShell dentro de `C:\Users\Administrator\.gemini\antigravity\scratch\flight_monitor`:
```powershell
git init
git add .
git commit -m "Deploy FlyDeal Flight Monitor with Smart Jumps 18M + Turso"
git branch -M main
git remote add hf https://SEU_USUARIO:SEU_HF_TOKEN@huggingface.co/spaces/SEU_USUARIO/flight-monitor
git push -u hf main --force
```
> **Importante:** O [.gitignore](.gitignore) já ignora `data/*.db*` (seu banco local de 2,2 GB) e `frontend/node_modules`, então o push será super leve (~1 MB) e o próprio Hugging Face compila o frontend React e o backend Python automaticamente usando o [Dockerfile](Dockerfile)!

### Opção B — Espelho automático do GitHub (opcional)
Se já usa GitHub, você pode manter o código no GitHub e sincronizar com o Hugging Face Space via `git push hf main`.

---

## Passo 5 — Manter o Space vivo 24/7 (sem hibernar após 48h)
O Hugging Face Spaces gratuito só hiberna após **48 horas** sem nenhum request HTTP. Para nunca dormir:
1. Crie uma conta grátis em https://cron-job.org ou https://uptimerobot.com
2. Adicione um monitor HTTP `GET` apontando para:
   - `https://SEU-USUARIO-flight-monitor.hf.space/healthz`
   - Intervalo: a cada **6 horas** (ou 1 vez por dia).
   - *(Se o Space for **Private**, adicione o header `Authorization: Bearer SEU_HF_TOKEN` no cron-job.org!)*

Pronto! Seu Flight Monitor fica 24/7 no ar com **16 GB RAM**, **Estratégias & Jumps 18M**, **Auto-Pilot** e **histórico persistente no Turso** pagando **R$ 0**.
