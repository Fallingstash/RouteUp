function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, (character) => ({
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    "'": '&apos;',
    '"': '&quot;',
  })[character]);
}

export function createGpx(points, routeCoordinates) {
  const waypoints = points.map((point) => (
    `  <wpt lat="${point.coordinates[1]}" lon="${point.coordinates[0]}"><name>${escapeXml(point.label)}</name></wpt>`
  )).join('\n');
  const trackPoints = routeCoordinates.map(([lon, lat]) => (
    `      <trkpt lat="${lat}" lon="${lon}" />`
  )).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="RouteUp" xmlns="http://www.topografix.com/GPX/1/1">
${waypoints}
  <trk><name>RouteUp route</name><trkseg>
${trackPoints}
  </trkseg></trk>
</gpx>`;
}

export function downloadGpx(points, routeCoordinates) {
  const blob = new Blob([createGpx(points, routeCoordinates)], {
    type: 'application/gpx+xml;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'routeup-route.gpx';
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
