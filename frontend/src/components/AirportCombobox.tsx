import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown, Plus, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface ComboboxOption {
  value: string;
  codeBadge: string;
  label: string;
  subtitle?: string;
  keywords?: string;
  group: "special" | "monitored" | "catalog";
  priceBadge?: string;
  flag?: string;
}

interface AirportComboboxProps {
  label: string;
  value: string;
  options: ComboboxOption[];
  placeholder?: string;
  allowCustomIata?: boolean;
  onSelect: (value: string, option?: ComboboxOption) => void;
}

export function AirportCombobox({
  label,
  value,
  options,
  placeholder = "Buscar cidade, país ou IATA...",
  allowCustomIata = true,
  onSelect,
}: AirportComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery("");
    }
  }, [open]);

  const currentOption = useMemo(
    () => options.find((o) => o.value.toUpperCase() === value.toUpperCase()),
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => {
      const hay = `${o.value} ${o.codeBadge} ${o.label} ${o.subtitle || ""} ${o.keywords || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  const grouped = useMemo(
    () => ({
      special: filtered.filter((o) => o.group === "special"),
      monitored: filtered.filter((o) => o.group === "monitored"),
      catalog: filtered.filter((o) => o.group === "catalog"),
    }),
    [filtered]
  );

  const customIata = useMemo(() => {
    const clean = query.trim().toUpperCase();
    if (!allowCustomIata || !/^[A-Z]{3}$/.test(clean)) return null;
    if (options.some((o) => o.value.toUpperCase() === clean)) return null;
    return clean;
  }, [query, allowCustomIata, options]);

  const pickOption = (val: string, opt?: ComboboxOption) => {
    onSelect(val, opt);
    setOpen(false);
  };

  const renderGroup = (title: string, list: ComboboxOption[]) => {
    if (list.length === 0) return null;
    return (
      <div className="py-1">
        <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {title}
        </div>
        {list.map((opt) => {
          const isActive = opt.value.toUpperCase() === value.toUpperCase();
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => pickOption(opt.value, opt)}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                isActive ? "bg-primary/20 text-foreground" : "text-foreground/90 hover:bg-secondary/80"
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                {opt.flag && <span className="shrink-0 text-sm">{opt.flag}</span>}
                <Badge
                  variant={isActive ? "default" : "secondary"}
                  className="shrink-0 font-mono text-[10px]"
                >
                  {opt.codeBadge}
                </Badge>
                <div className="min-w-0 truncate">
                  <div className="truncate font-semibold">{opt.label}</div>
                  {opt.subtitle && (
                    <div className="truncate text-[10px] text-muted-foreground">{opt.subtitle}</div>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {opt.priceBadge && (
                  <span className="font-mono text-[11px] font-bold text-emerald-400">
                    {opt.priceBadge}
                  </span>
                )}
                {isActive && <Check className="h-3.5 w-3.5 text-primary" />}
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1">
      <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        {label}
      </span>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex h-10 w-full items-center justify-between gap-2 rounded-xl border border-input bg-secondary/50 px-3 text-left text-xs transition-all hover:border-primary/50 hover:bg-secondary/75 focus:outline-none focus:ring-2 focus:ring-ring",
          open && "border-primary ring-2 ring-primary/30"
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          {currentOption?.flag && <span className="shrink-0 text-base">{currentOption.flag}</span>}
          <Badge variant="default" className="shrink-0 font-mono text-[11px]">
            {currentOption?.codeBadge || value}
          </Badge>
          <span className="truncate font-semibold text-foreground">
            {currentOption?.label || value}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {currentOption?.priceBadge && (
            <span className="hidden font-mono text-[11px] font-bold text-emerald-400 sm:inline">
              {currentOption.priceBadge}
            </span>
          )}
          <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground" />
        </div>
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1.5 rounded-xl border border-border bg-popover p-1.5 shadow-2xl">
          <div className="relative mb-1 border-b border-border/70 pb-1.5">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (customIata) {
                    pickOption(customIata);
                  } else if (filtered.length > 0) {
                    pickOption(filtered[0].value, filtered[0]);
                  }
                }
              }}
              placeholder={placeholder}
              className="h-8 w-full rounded-lg bg-secondary/70 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="max-h-72 overflow-y-auto px-0.5">
            {customIata && (
              <button
                type="button"
                onClick={() => pickOption(customIata)}
                className="mb-1 flex w-full items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-left text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
              >
                <Plus className="h-3.5 w-3.5" />
                Usar código IATA "{customIata}"
              </button>
            )}

            {renderGroup("Visões Rápidas", grouped.special)}
            {renderGroup("Monitorados Atualmente", grouped.monitored)}
            {renderGroup("Catálogo Global de Aeroportos", grouped.catalog)}

            {filtered.length === 0 && !customIata && (
              <div className="py-6 text-center text-xs text-muted-foreground">
                Nenhum aeroporto encontrado. Digite um código IATA de 3 letras (ex: LAX) para adicionar.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
