import { useMemo } from "react";
import { Calendar, Globe2, RefreshCw, Sparkles, Trophy } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { FlightProviderLinks } from "@/components/FlightProviderLinks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CountryRankingsResponse, OriginFilter } from "@/lib/types";
import { cn, formatBRL } from "@/lib/utils";

interface CountryRankingViewProps {
  data: CountryRankingsResponse | null;
  loading: boolean;
  originFilter: OriginFilter;
  onSelectCity: (cityCode: string) => void;
  onTriggerScan: (force: boolean) => void;
}

export function CountryRankingView({
  data,
  loading,
  originFilter,
  onSelectCity,
  onTriggerScan,
}: CountryRankingViewProps) {
  const rankings = data?.rankings || [];
  const top3 = rankings.filter((r) => r.has_data).slice(0, 3);
  const insights = data?.smart_insights || [];

  const chartData = useMemo(
    () =>
      rankings
        .filter((r) => r.has_data && r.min_price)
        .map((r) => ({
          name: `${r.flag} ${r.country}`,
          menor: r.min_price,
          mediana: r.median_price || r.avg_price,
        })),
    [rankings]
  );

  if (loading && !data) {
    return (
      <div className="py-16 text-center text-sm text-muted-foreground">
        Carregando ranking comparativo por país...
      </div>
    );
  }

  if (!rankings.length) {
    return (
      <Card className="p-12 text-center">
        <Globe2 className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
        <h3 className="text-lg font-bold">Nenhum país com voos registrados</h3>
        <p className="mt-1 mb-5 text-xs text-muted-foreground">
          Execute uma varredura para comparar custos entre os países monitorados.
        </p>
        <Button onClick={() => onTriggerScan(true)}>Iniciar Varredura</Button>
      </Card>
    );
  }

  const configuredOrigins = data?.available_origins?.map((a) => a.code) || ["GRU", "VCP"];
  const origLabel =
    originFilter === "ALL"
      ? configuredOrigins.join(" + ")
      : originFilter;

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-amber-400" />
            <h2 className="text-xl font-extrabold tracking-tight">Ranking de Preços por País</h2>
            <Badge variant="default">{rankings.length} Países</Badge>
            <Badge variant="outline">Origem: {origLabel}</Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Classificação ponderada comparando menor tarifa absoluta, mediana histórica (anti-outlier) e melhor mês.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => onTriggerScan(true)}>
          <RefreshCw className="h-3.5 w-3.5" />
          Atualizar Preços
        </Button>
      </div>

      {/* Banner de Insights Inteligentes */}
      {insights.length > 0 && (
        <Card className="border-indigo-500/30 bg-gradient-to-r from-indigo-950/35 via-card to-emerald-950/25">
          <CardContent className="flex flex-col gap-2 p-4">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-indigo-300">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              Insights Estratégicos de Economia
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-3">
              {insights.map((msg, i) => (
                <div
                  key={i}
                  className="rounded-lg border border-border/70 bg-background/50 px-3 py-2 text-xs text-foreground"
                >
                  {msg}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Pódio Top 3 */}
      {top3.length > 0 && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {top3.map((r, i) => {
            const medals = ["🥇", "🥈", "🥉"];
            const cf = r.cheapest_flight;
            const cityCode = r.cheapest_destination?.code || "";
            return (
              <Card
                key={r.country}
                className={cn(
                  "flex flex-col justify-between transition-all hover:border-primary/40",
                  i === 0 && "border-amber-400/50 bg-gradient-to-b from-amber-950/25 via-card to-card ring-1 ring-amber-400/20"
                )}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <span className="text-2xl">{medals[i]}</span>
                    <Badge variant={i === 0 ? "amber" : "secondary"}>{r.badge}</Badge>
                  </div>
                  <div className="mt-2 flex items-center gap-2.5">
                    <span className="text-3xl">{r.flag}</span>
                    <div>
                      <CardTitle className="text-lg">{r.country}</CardTitle>
                      <CardDescription>{r.total_cities} cidades monitoradas</CardDescription>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-3">
                  <div className="border-t border-border/70 pt-3">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Menor Tarifa Encontrada
                    </span>
                    <div className="font-mono text-2xl font-black text-emerald-400 tabular-nums">
                      {formatBRL(r.min_price, true)}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        Mediana:{" "}
                        <strong className="font-mono text-foreground">{formatBRL(r.median_price)}</strong>
                      </span>
                      {cf?.smart_score && <Badge variant="emerald">Score {cf.smart_score}</Badge>}
                    </div>
                  </div>

                  <div className="space-y-1 rounded-lg border border-border/60 bg-secondary/40 p-2.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Cidade campeã:</span>
                      <strong className="text-foreground">{r.cheapest_destination?.name}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Cia / Origem:</span>
                      <span>
                        {r.cheapest_destination?.airline} •{" "}
                        <strong className="text-indigo-300">{r.cheapest_destination?.origin}</strong>
                      </span>
                    </div>
                    {r.best_month && (
                      <div className="flex justify-between text-emerald-300">
                        <span>Melhor mês:</span>
                        <strong>{r.best_month.month_name}</strong>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    {cf && (
                      <a
                        href={cf.provider_link || cf.google_link || "#"}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-center text-xs font-bold text-white shadow transition hover:bg-emerald-500"
                      >
                        Abrir Oferta ({cf.provider})
                      </a>
                    )}
                    <Button variant="outline" size="sm" onClick={() => onSelectCity(cityCode)}>
                      Detalhes
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Gráfico Comparativo Menor vs Mediana por País */}
      {chartData.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Comparativo: Menor Preço × Mediana Típica por País</CardTitle>
            <CardDescription>
              Evite pagar caro: compare o menor valor achado contra a mediana real (livre de executivas outliers)
            </CardDescription>
          </CardHeader>
          <CardContent className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 16, left: 10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis dataKey="name" tick={{ fill: "#94a3b8", fontSize: 12 }} />
                <YAxis
                  tick={{ fill: "#94a3b8", fontSize: 11 }}
                  tickFormatter={(v) => `R$${(Number(v) / 1000).toFixed(1)}k`}
                />
                <RechartsTooltip
                  contentStyle={{
                    backgroundColor: "#0f172a",
                    borderColor: "#334155",
                    borderRadius: "0.75rem",
                    fontSize: "12px",
                  }}
                  formatter={(value: number) => formatBRL(value, true)}
                />
                <Legend wrapperStyle={{ fontSize: "12px" }} />
                <Bar dataKey="menor" name="Menor Preço" fill="#10b981" radius={[6, 6, 0, 0]} />
                <Bar dataKey="mediana" name="Mediana Histórica" fill="#6366f1" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {/* Tabela Comparativa Completa */}
      <Card className="overflow-hidden">
        <CardHeader className="border-b border-border/70 bg-secondary/30 py-4">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm">Tabela Comparativa Completa por País</CardTitle>
            <span className="text-xs text-muted-foreground">Clique nas cidades para ver voos e gráfico</span>
          </div>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16 text-center">Pos</TableHead>
              <TableHead>País & Cidades Pesquisadas</TableHead>
              <TableHead>Menor Preço</TableHead>
              <TableHead>Mediana / Média</TableHead>
              <TableHead>Cidade Campeã</TableHead>
              <TableHead>Melhor Mês</TableHead>
              <TableHead className="text-right">Links Validados</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rankings.map((r) => (
              <TableRow key={r.country}>
                <TableCell className="text-center font-mono font-bold">
                  {r.rank === 1 ? "🥇 #1" : r.rank === 2 ? "🥈 #2" : r.rank === 3 ? "🥉 #3" : `#${r.rank}`}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2.5">
                    <span className="text-2xl">{r.flag}</span>
                    <div>
                      <div className="font-bold text-foreground">{r.country}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {r.cities.map((c) => (
                          <button
                            key={c.code}
                            type="button"
                            onClick={() => onSelectCity(c.code)}
                            className="inline-flex items-center gap-1 rounded border border-indigo-500/25 bg-indigo-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-300 transition hover:bg-indigo-500/25"
                          >
                            <span>{c.code}</span>
                            {c.min_price && (
                              <span className="font-mono text-[10px] text-emerald-400">
                                {formatBRL(c.min_price)}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  {r.has_data ? (
                    <div>
                      <div className="font-mono text-base font-extrabold text-emerald-400 tabular-nums">
                        {formatBRL(r.min_price, true)}
                      </div>
                      <div className="text-[11px] text-muted-foreground">{r.total_samples} amostras</div>
                    </div>
                  ) : (
                    <Badge variant="secondary">Aguardando scan</Badge>
                  )}
                </TableCell>
                <TableCell>
                  <div className="font-mono text-xs font-semibold text-foreground tabular-nums">
                    Med: {formatBRL(r.median_price)}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    Méd: {formatBRL(r.avg_price)}
                  </div>
                </TableCell>
                <TableCell>
                  {r.cheapest_destination ? (
                    <div>
                      <div className="text-xs font-bold text-foreground">{r.cheapest_destination.name}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <Badge variant="default" className="px-1.5 py-0 text-[10px]">
                          {r.cheapest_destination.origin}
                        </Badge>
                        <span>{r.cheapest_destination.airline}</span>
                      </div>
                    </div>
                  ) : (
                    "--"
                  )}
                </TableCell>
                <TableCell>
                  {r.best_month ? (
                    <div>
                      <a
                        href={r.best_month.provider_link || r.best_month.google_link || "#"}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                      >
                        <Calendar className="h-3 w-3" />
                        {r.best_month.month_name}
                      </a>
                      {r.best_month.savings_pct ? (
                        <div className="mt-0.5 text-[10px] font-bold text-emerald-400">
                          -{r.best_month.savings_pct}% vs média
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    "--"
                  )}
                </TableCell>
                <TableCell className="text-right">
                  {r.cheapest_flight ? (
                    <div className="flex justify-end">
                      <FlightProviderLinks flight={r.cheapest_flight} compact showWhatsApp={false} />
                    </div>
                  ) : (
                    <Button size="xs" onClick={() => onTriggerScan(true)}>
                      Escanear
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
