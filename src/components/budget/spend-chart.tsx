import { useEffect, useRef, useState } from "react";
import { Bar, BarChart, Tooltip, XAxis, YAxis } from "recharts";
import { categoryById, formatBRL, type Transaction } from "@/lib/budget/model";

type SpendRow = {
  id: string;
  name: string;
  cents: number;
  pct: number;
};

const BAR_COLOR = "var(--color-accent)";

function rowsFrom(transactions: Transaction[]): SpendRow[] {
  const totals = new Map<string, number>();
  for (const transaction of transactions) {
    if (transaction.kind !== "expense") continue;
    totals.set(transaction.categoryId, (totals.get(transaction.categoryId) ?? 0) + transaction.amountCents);
  }
  const grand = [...totals.values()].reduce((sum, cents) => sum + cents, 0);
  return [...totals.entries()]
    .map(([id, cents]) => ({
      id,
      name: categoryById("expense", id).label,
      cents,
      pct: grand === 0 ? 0 : Math.round((cents / grand) * 100),
    }))
    .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name, "pt-BR"));
}

function SpendTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: SpendRow }>;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div className="rounded-control border border-line bg-sheet px-3 py-2 text-sm">
      <p className="text-muted">{row.name}</p>
      <p className="font-semibold tabular-nums">{formatBRL(row.cents)}</p>
    </div>
  );
}

export function SpendChart({ transactions }: { transactions: Transaction[] }) {
  const rows = rowsFrom(transactions);
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  if (rows.length === 0) {
    return <p className="text-sm text-muted">Nenhum gasto neste mês.</p>;
  }

  const height = Math.max(168, rows.length * 42);

  return (
    <div className="grid gap-5">
      <div ref={frame} className="w-full min-w-0" style={{ height }}>
        {width > 0 ? (
          <BarChart
            width={width}
            height={height}
            data={rows}
            layout="vertical"
            margin={{ top: 0, right: 4, bottom: 0, left: 0 }}
            barCategoryGap={10}
          >
            <XAxis type="number" hide domain={[0, "dataMax"]} />
            <YAxis
              type="category"
              dataKey="name"
              width={width < 400 ? 84 : 108}
              axisLine={false}
              tickLine={false}
              tick={{ fill: "var(--color-muted)", fontSize: width < 400 ? 12 : 13, fontFamily: "var(--font-sans)" }}
            />
            <Tooltip cursor={{ fill: "transparent" }} content={<SpendTooltip />} />
            <Bar
              dataKey="cents"
              fill={BAR_COLOR}
              radius={[0, 6, 6, 0]}
              barSize={12}
              isAnimationActive={false}
            />
          </BarChart>
        ) : null}
      </div>
      <ul className="grid gap-2">
        {rows.map((row) => (
          <li key={row.id} className="flex items-baseline gap-3 text-sm">
            <span className="min-w-0 flex-1 truncate">{row.name}</span>
            <span className="w-9 shrink-0 text-right tabular-nums text-muted sm:w-10">{row.pct}%</span>
            <span className="w-28 shrink-0 text-right font-semibold tabular-nums sm:w-32">{formatBRL(row.cents)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
