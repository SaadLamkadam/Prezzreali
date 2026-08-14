import { useEffect, useState } from 'react';
import { LineChart, Line, ResponsiveContainer } from 'recharts';

interface PricePoint { date: string; basePrice: number }
interface PriceSparklineProps { asin: string; marketplace: string; currentPrice: number }

export function PriceSparkline({ asin, marketplace, currentPrice }: PriceSparklineProps) {
  const [data, setData] = useState<PricePoint[]>([]);

  useEffect(() => {
    fetch(`/api/products/${asin}/price-history?marketplace=${marketplace}&days=7`)
      .then((r) => r.ok ? r.json() : { prices: [] })
      .then((body) => setData(body.prices ?? []))
      .catch(() => {});
  }, [asin, marketplace]);

  if (data.length < 2) return null;

  const prices = data.map((d) => d.basePrice);
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const strokeColor = currentPrice <= minP
    ? 'hsl(var(--trust))'
    : currentPrice >= maxP
    ? 'hsl(var(--warning))'
    : 'hsl(var(--text-muted))';

  const chartData = data.map((d) => ({ v: d.basePrice }));

  return (
    <div style={{ width: 60, height: 20, display: 'inline-block' }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
          <Line
            type="monotone"
            dataKey="v"
            stroke={strokeColor}
            strokeWidth={1.5}
            dot={(props: any) => {
              const { cx, cy, index } = props;
              if (index !== chartData.length - 1) return <g key={index} />;
              return <circle key="dot" cx={cx} cy={cy} r={3} fill={strokeColor} />;
            }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
