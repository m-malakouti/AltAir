import { Icon } from '@/components/ui/Icon';
import { googleDirectionsUrl, googleMapUrl } from '../google-map-url';

const configured: unknown = import.meta.env.WXT_GOOGLE_MAPS_EMBED_KEY;
const key = typeof configured === 'string' ? configured.trim() : '';
export const googleMapConfigured = Boolean(key);

export function GoogleMap({
  active,
  endpoints,
  revision,
}: {
  active: boolean;
  endpoints: { origin: string; destination: string } | null;
  revision: number;
}) {
  const src = googleMapUrl(key, endpoints);
  return (
    <div className="commute-map-frame" aria-label="نقشهٔ گوگل">
      {active && src ? (
        <iframe
          key={`${src}:${revision}`}
          className="commute-google-map"
          title="نقشه و مسیر رفت‌وآمد در Google Maps"
          src={src}
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      ) : (
        <div className="commute-map-placeholder">
          <Icon name="route" />
          <strong>{src ? 'Google Maps، همین‌جا' : 'مسیر در Google Maps'}</strong>
          <p>
            {src
              ? 'برای نمایش نقشه وارد بخش مسیر شو.'
              : endpoints
                ? 'مسیر آماده است؛ آن را در برگهٔ تازه باز کن.'
                : 'آدرس خانه و محل کار را ثبت کن تا مسیر را باز کنی.'}
          </p>
          <small>خانه ↔ محل کار</small>
        </div>
      )}
      {active && endpoints && (
        <div className="commute-map-external">
          <a href={googleDirectionsUrl(endpoints)} target="_blank" rel="noopener noreferrer">
            بازکردن مسیر در Google Maps ↗
          </a>
          <small>با بازکردن مسیر، مبدأ و مقصد به Google Maps ارسال می‌شوند.</small>
        </div>
      )}
    </div>
  );
}
