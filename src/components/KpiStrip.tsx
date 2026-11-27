interface KpiStripProps {
  filesProcessed: number;
  convertedOrders: number;
  requiringReview: number;
  totalDiscrepancies: number;
}

export function KpiStrip({
  filesProcessed,
  convertedOrders,
  requiringReview,
  totalDiscrepancies,
}: KpiStripProps) {
  const cards = [
    {
      label: 'Files Processed',
      value: filesProcessed,
      hint: 'PDF order proposals audited',
      tone: 'text-slate-900',
    },
    {
      label: 'Converted Orders',
      value: convertedOrders,
      hint: 'Ready for Excel export',
      tone: 'text-slate-900',
    },
    {
      label: 'Orders Requiring Review',
      value: requiringReview,
      hint: 'Discrepancies or manual checks',
      tone: requiringReview > 0 ? 'text-amber-700' : 'text-slate-900',
    },
    {
      label: 'Total Discrepancies',
      value: totalDiscrepancies,
      hint: 'Price, qty, math, or unmatched',
      tone: totalDiscrepancies > 0 ? 'text-red-700' : 'text-emerald-700',
    },
  ];

  return (
    <section aria-label="Batch summary metrics" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      {cards.map((card) => (
        <div
          key={card.label}
          className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-col justify-between"
        >
          <span className="text-xs font-medium text-slate-500">{card.label}</span>
          <span
            className={`mt-2 text-2xl font-semibold font-mono tabular-nums tracking-tight ${card.tone}`}
          >
            {card.value}
          </span>
          <span className="mt-1 text-xs text-slate-400">{card.hint}</span>
        </div>
      ))}
    </section>
  );
}
