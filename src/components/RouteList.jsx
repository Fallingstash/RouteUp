function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${minutes} мин`;
  return minutes ? `${hours} ч ${minutes} мин` : `${hours} ч`;
}

function formatDistance(meters) {
  if (!Number.isFinite(meters) || meters < 0) return '—';
  const roundedMeters = Math.round(meters);
  if (roundedMeters < 1000) return `${roundedMeters} м`;
  return `${(roundedMeters / 1000).toFixed(1).replace('.', ',')} км`;
}

export default function RouteList({ points, route }) {
  if (!points.length) return null;
  return (
    <section className="route-results panel">
      <div className="results-heading">
        <div>
          <p className="eyebrow">ВАШ МАРШРУТ</p>
          <h2>Порядок остановок</h2>
        </div>
        {route && (
          <div className="route-stats">
            <span><strong>{formatDuration(route.duration)}</strong> в пути</span>
            <i />
            <span><strong>{formatDistance(route.distance)}</strong> всего</span>
          </div>
        )}
      </div>
      <ol className="stop-list">
        {points.map((point, index) => {
          const isStart = index === 0;
          const returnsToStart = index === points.length - 1 && point.id === points[0].id;
          const isFinish = Boolean(point.isEnd || returnsToStart);
          return (
            <li
              className={`stop-item${isStart ? ' stop-start' : ''}${isFinish ? ' stop-finish' : ''}`}
              key={`${point.id}-${index}`}
            >
              <span className="stop-number">{isStart ? 'S' : isFinish ? 'F' : index}</span>
              <div className="stop-copy">
                <strong>
                  {isStart ? 'Старт' : returnsToStart ? 'Финиш · возврат к старту' : point.isEnd ? 'Финиш' : point.label}
                </strong>
                {(isStart || isFinish) && <span>{point.label}</span>}
                <small>{point.coordinates[0].toFixed(6)}, {point.coordinates[1].toFixed(6)}</small>
                {point.warning && (
                  <span className="stop-warning">
                    <span aria-hidden="true">!</span>
                    Подставлено с погрешностью. Проверьте точку
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
