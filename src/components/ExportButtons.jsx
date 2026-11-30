import {
  createYandexMapsUrl,
  createYandexNavigatorUrl,
  MAX_YANDEX_NAVIGATOR_POINTS,
} from '../services/yandexNavi.js';
import { downloadGpx } from '../services/gpx.js';

export default function ExportButtons({ points, route }) {
  if (!points.length || !route) return null;
  const navigatorUrl = createYandexNavigatorUrl(points);
  const mapsUrl = createYandexMapsUrl(points);
  const navigatorDisabled = points.length > MAX_YANDEX_NAVIGATOR_POINTS;

  return (
    <section className="export-actions" aria-label="Экспорт маршрута">
      <a
        className={`button button-primary export-button ${navigatorDisabled ? 'is-disabled' : ''}`}
        href={navigatorDisabled ? undefined : navigatorUrl}
        aria-disabled={navigatorDisabled}
        tabIndex={navigatorDisabled ? -1 : undefined}
        title={navigatorDisabled ? 'Используйте GPX: безопасный лимит Навигатора — 10 точек' : undefined}
      >
        <span aria-hidden="true">↗</span> Открыть в Яндекс.Навигаторе
      </a>
      <a className="button button-secondary export-button" href={mapsUrl} target="_blank" rel="noreferrer">
        <span aria-hidden="true">↗</span> Открыть в Яндекс.Картах
      </a>
      <button className="button button-secondary export-button" type="button" onClick={() => downloadGpx(points, route.coordinates)}>
        <span aria-hidden="true">↓</span> Скачать GPX
      </button>
      {navigatorDisabled && <p className="export-note">Используйте GPX: для Яндекс.Навигатора установлен консервативный лимит 10 точек.</p>}
    </section>
  );
}
