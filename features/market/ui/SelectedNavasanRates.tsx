import { useEffect, useState, useSyncExternalStore } from 'react';
import { getMarketSnapshot, subscribeMarket } from '../market-store';
import { assetsFromQuote } from '../exchange/exchange-assets';
import { formatPrice, formatPercent, unitLabel } from '../exchange/exchange-model';
import { EXTRA_RATES_KEY, readExtraRates } from '@/features/workspace/widget-preferences';
import { watchWorkspaceValue } from '@/lib/browser/workspace-storage';

export function SelectedNavasanRates() {
  const [selected, setSelected] = useState<string[]>([]);
  const market = useSyncExternalStore(subscribeMarket, getMarketSnapshot);
  useEffect(() => {
    let alive = true;
    let revision = 0;
    const load = () => {
      const current = ++revision;
      void readExtraRates()
        .then((ids) => {
          if (alive && current === revision) setSelected(ids);
        })
        .catch(() => {});
    };
    load();
    const stop = watchWorkspaceValue(EXTRA_RATES_KEY, load);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  if (!selected.length) return null;
  const assets = assetsFromQuote(market.quote);
  return (
    <section aria-label="نرخ‌های تکمیلی نوسان" className="selected-navasan-rates">
      <h3 className="market-segment-title">منتخب نوسان</h3>
      {selected.map((id) => {
        const asset = assets.find((item) => item.id === id);
        return (
          <div key={id} className="selected-navasan-rate">
            <span>{asset?.name ?? id}</span>
            <strong dir="ltr">
              {asset ? `${formatPrice(asset.price, asset.unit)} ${unitLabel(asset.unit)}` : '—'}
            </strong>
            <small>{asset ? formatPercent(asset.percent) : 'فعلاً ناموجود'}</small>
          </div>
        );
      })}
    </section>
  );
}
