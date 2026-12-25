import { useEffect, useState } from 'react';
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PricePoint } from '@dvl/core';
import { readHistory } from '@/lib/tracking';
import { formatMoney } from '@/lib/formatMoney';

const INK = '#171717'; // neutral-900
const tick = { fontFamily: 'ui-monospace, monospace', fontSize: 9, fill: '#737373' };
const day = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const time = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const dayAndHour = (at: number) =>
  new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric' });

/** Price over time. Default export so the card can load it (and Recharts) on demand. */
export default function PriceHistory(props: { itemId: string; currency: string }) {
  const { itemId } = props;
  const [loaded, setLoaded] = useState<{ points: PricePoint[]; now: number } | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    readHistory(itemId)
      .then((points) => alive && setLoaded({ points, now: Date.now() }))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [itemId]);

  return (
    <div className="mt-4 border-t border-neutral-900 pt-4 font-mono text-[10px] uppercase tracking-wider text-neutral-500">
      {error ? (
        'Could not load price history'
      ) : loaded === null ? (
        'Loading…'
      ) : loaded.points.length === 0 ? (
        'No prices recorded yet'
      ) : (
        <PriceChart {...loaded} currency={props.currency} />
      )}
    </div>
  );
}

export function PriceChart(props: { points: PricePoint[]; currency: string; now: number }) {
  const { points, currency, now } = props;
  const last = points[points.length - 1];
  // A price holds until the next change, so carry the last one up to now. That
  // also gives a single recorded price a line to draw.
  const data = now > last.recordedAt ? [...points, { ...last, recordedAt: now }] : points;
  const days = (now - points[0].recordedAt) / (24 * 60 * 60_000);
  const label = days < 1 ? time : days < 5 ? dayAndHour : day;

  return (
    <div
      className="h-36"
      role="img"
      aria-label={`Price history, now ${formatMoney(last.price, currency)}`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 6, right: 28, bottom: 0, left: 0 }}>
          <XAxis
            dataKey="recordedAt"
            type="number"
            scale="time"
            domain={['dataMin', 'dataMax']}
            tickFormatter={label}
            tick={tick}
            stroke={INK}
            tickLine={false}
            minTickGap={56}
          />
          <YAxis
            domain={[
              (min: number) => Math.max(0, Math.floor(min * 0.95)),
              (max: number) => Math.ceil(max * 1.05),
            ]}
            tickFormatter={(cents: number) => formatMoney(cents, currency)}
            tick={tick}
            stroke={INK}
            tickLine={false}
            tickCount={4}
            width={64}
          />
          <Tooltip
            isAnimationActive={false}
            cursor={{ stroke: INK, strokeWidth: 1 }}
            content={({ active, payload }) => {
              const point = payload?.[0]?.payload as PricePoint | undefined;
              if (!active || !point) return null;
              return (
                <div className="border border-neutral-900 bg-white px-2 py-1 font-mono text-[10px] text-neutral-900">
                  <div>{formatMoney(point.price, currency)}</div>
                  <div className="text-neutral-500">
                    {day(point.recordedAt)} {time(point.recordedAt)}
                    {point.bidCount != null && ` · ${point.bidCount} bids`}
                  </div>
                </div>
              );
            }}
          />
          <Line
            dataKey="price"
            type="stepAfter"
            stroke={INK}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 3, fill: INK, stroke: INK }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
