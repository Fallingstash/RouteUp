function formatDuration(seconds) {
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${minutes} мин`;
  return minutes ? `${hours} ч ${minutes} мин` : `${hours} ч`;
}

function formatDistance(meters) {
  if (meters < 1000) return `${Math.round(meters)} м`;
  return `${(meters / 1000).toFixed(1).replace('.', ',')} км`;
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
        {points.map((point, index) => (
          <li
            className={index === 0 ? 'stop-item stop-start' : index === points.length - 1 && point.id === points[0].id ? 'stop-item stop-finish' : 'stop-item'}
            key={`${point.id}-${index}`}
          >
            <span className="stop-number">{index === 0 ? 'S' : index === points.length - 1 && point.id === points[0].id ? 'F' : index}</span>
            <div className="stop-copy">
              <strong>{index === 0 ? 'Старт' : index === points.length - 1 && point.id === points[0].id ? 'Финиш · возврат к старту' : point.label}</strong>
              {(index === 0 || index === points.length - 1 && point.id === points[0].id) && <span>{point.label}</span>}
              <small>{point.coordinates[0].toFixed(6)}, {point.coordinates[1].toFixed(6)}</small>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
