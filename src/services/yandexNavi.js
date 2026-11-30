export const MAX_YANDEX_NAVIGATOR_POINTS = 10;

function makeRouteUrl(scheme, points) {
  if (points.length < 2) return '';
  const params = new URLSearchParams();
  params.set('lat_from', String(points[0].coordinates[1]));
  params.set('lon_from', String(points[0].coordinates[0]));
  params.set('lat_to', String(points[points.length - 1].coordinates[1]));
  params.set('lon_to', String(points[points.length - 1].coordinates[0]));
  points.slice(1, -1).forEach((point, index) => {
    params.set(`lat_via_${index}`, String(point.coordinates[1]));
    params.set(`lon_via_${index}`, String(point.coordinates[0]));
  });
  return `${scheme}?${params.toString()}`;
}

export function createYandexNavigatorUrl(points) {
  return makeRouteUrl('yandexnavi://build_route_on_map', points);
}

export function createYandexMapsUrl(points) {
  if (points.length < 2) return '';
  const routeText = points.map((point) => `${point.coordinates[1]},${point.coordinates[0]}`).join('~');
  return `https://yandex.ru/maps/?rtext=${encodeURIComponent(routeText)}&rtt=auto`;
}
