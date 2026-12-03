const GEOCODER_URL = 'https://catalog.api.2gis.com/3.0/items/geocode';
const SUGGEST_URL = 'https://catalog.api.2gis.com/3.0/suggests';
const ROUTING_URL = 'https://routing.api.2gis.com/routing/7.0.0/global';
const TSP_URL = 'https://routing.api.2gis.com/logistics/vrp/2.0';

const DEPOT_TIME_WINDOW = '08:00-20:00'; // 2ГИС не строит маршрут, если время работы депо не задано

export class TwoGisError extends Error {
  constructor(message, kind = 'general') {
    super(message);
    this.name = 'TwoGisError';
    this.kind = kind;
  }
}

export function getApiKey() {
  // Before public deployment, move this demo key to VITE2GISKEY and restrict allowed Referer domains in the 2GIS console.
  const key = "9cb59e0c-f66f-4337-b6d8-ff32777fb55d"; // DEMO KEY, NOT AFRAID TO USE IN PUBLIC REPOS
  if (!key || key === 'yourkeyhere') {
    throw new TwoGisError('Добавьте ключ 2ГИС.', 'config');
  }
  return key;
}

async function requestJson(url, options = {}) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 30000);
  let response;
  try {
    response = await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    window.clearTimeout(timeoutId);
    if (error?.name === 'AbortError') {
      throw new TwoGisError('Запрос к 2ГИС занял слишком много времени. Проверьте соединение и повторите попытку.', 'timeout');
    }
    throw new TwoGisError('Не удалось подключиться к сервису 2ГИС. Проверьте интернет и повторите попытку.', 'network');
  }

  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new TwoGisError('Запрос к 2ГИС занял слишком много времени. Проверьте соединение и повторите попытку.', 'timeout');
    }
    throw new TwoGisError('Сервис 2ГИС вернул некорректный ответ. Попробуйте позже.');
  } finally {
    window.clearTimeout(timeoutId);
  }

  if (response.status === 429) {
    throw new TwoGisError('Лимит запросов API исчерпан, попробуйте позже.', 'limit');
  }
  if (!response.ok || data?.type === 'error' || data?.error) {
    const message = data?.message || data?.error?.message;
    throw new TwoGisError(message || 'Не удалось обработать запрос. Попробуйте ещё раз.');
  }
  return data;
}

export function parseCoordinates(value) {
  const match = value.trim().match(/^(-?\d+(?:[.,]\d+)?)\s*,\s*(-?\d+(?:[.,]\d+)?)$/);
  if (!match) return null;

  const first = Number(match[1].replace(',', '.'));
  const second = Number(match[2].replace(',', '.'));
  if (!Number.isFinite(first) || !Number.isFinite(second)) {
    throw new TwoGisError('Введите координаты в формате «широта, долгота», например 59.85, 30.30.', 'validation');
  }
  if (Math.abs(first) > 180 || Math.abs(second) > 180) {
    throw new TwoGisError('Координаты должны быть в диапазоне широты от -90 до 90 и долготы от -180 до 180.', 'validation');
  }

  const [latitude, longitude] = Math.abs(first) > 90
    ? [second, first]
    : [first, second];
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new TwoGisError('Координаты должны быть в диапазоне широты от -90 до 90 и долготы от -180 до 180.', 'validation');
  }
  return [longitude, latitude];
}

export async function suggestCities(query) {
  const search = query.trim();
  if (search.length < 2) return [];

  const url = new URL(SUGGEST_URL);
  url.searchParams.set('q', search);
  url.searchParams.set('key', getApiKey());
  url.searchParams.set('locale', 'ru_RU');
  url.searchParams.set('suggest_type', 'city_selector');
  url.searchParams.set('type', 'adm_div.city');
  url.searchParams.set('fields', 'items.point,items.full_address_name,items.full_name,items.name,items.region_id,items.type');
  url.searchParams.set('page_size', '6');

  const data = await requestJson(url);
  return (data?.result?.items || []).flatMap((item) => {
    const lon = Number(item?.point?.lon ?? item?.geometry?.centroid?.lon);
    const lat = Number(item?.point?.lat ?? item?.geometry?.centroid?.lat);
    const id = item?.id;
    const label = item?.name || item?.full_address_name || item?.full_name;
    if (
      id === undefined
      || !label
      || !Number.isFinite(lon)
      || !Number.isFinite(lat)
      || Math.abs(lon) > 180
      || Math.abs(lat) > 90
    ) return [];

    return [{
      id: String(id),
      label,
      center: [lon, lat],
      regionId: item.region_id ? String(item.region_id) : '',
    }];
  });
}

function pointFromItem(item) {
  const lon = Number(item?.point?.lon);
  const lat = Number(item?.point?.lat);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  return [lon, lat];
}

function isExactResult(item) {
  const precision = String(item?.precision || item?.search_attributes?.precision || '').toLowerCase();
  if (precision) return precision === 'exact' || precision === 'building';
  return item?.type === 'building';
}

function candidateFromItem(item) {
  const coordinates = pointFromItem(item);
  if (!coordinates) return null;
  return {
    id: item.id || `${coordinates[0]}-${coordinates[1]}`,
    label: item.full_address_name || item.full_name || item.address_name || item.name || 'Найденный адрес',
    coordinates,
    type: item.type || '',
  };
}

function getAddressContext(address, city) {
  const streetIndex = address.search(/(?:^|[\s,])(?:ул(?:ица)?|пр(?:оспект)?|пр-т|шоссе|наб(?:ережная)?|пер(?:еулок)?|пл(?:ощадь)?)\.?/i);
  const explicitContext = streetIndex > 0
    ? address.slice(0, streetIndex).split(/[;,]/)[0].trim()
    : '';
  const context = explicitContext || city.trim();
  return context.replace(/^(?:г(?:ород)?|пгт|пос(?:ёлок)?|д(?:еревня)?|с(?:ело)?)\.?\s+/i, '').trim();
}

function hasAddressContext(item, context) {
  if (!context) return true;
  const address = [
    item?.full_address_name,
    item?.full_name,
    item?.address_name,
    item?.name,
    ...(Array.isArray(item?.address) ? item.address.map((part) => part?.name || part?.value || '') : []),
  ].filter(Boolean).join(' ').toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
  const normalizedContext = context.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
  const escapedContext = normalizedContext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapedContext}(?=$|[^\\p{L}\\p{N}])`, 'iu').test(address);
}

function getAddressKeywords(address) {
  const streetMatch = address.match(
    /(?:^|[\s,])(?:ул(?:ица)?|проспект|пр-т|пр-кт|шоссе|наб(?:ережная)?|пер(?:еулок)?|пл(?:ощадь)?|б-р|бул(?:ьвар)?|линия)\.?\s+(.+)/iu,
  );
  if (!streetMatch) return [];

  const streetName = streetMatch[1]
    .split(/[;,]/)[0]
    .replace(/\s+(?:д(?:ом)?|кор(?:пус)?|лит(?:ера)?|строен(?:ие)?)\.?\s+.*$/iu, '')
    .trim();
  return streetName
    .toLocaleLowerCase('ru-RU')
    .replace(/ё/g, 'е')
    .match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) || [];
}

function hasAddressKeywords(item, keywords) {
  if (!keywords.length) return true;
  const resultAddress = [
    item?.full_address_name,
    item?.full_name,
    item?.address_name,
    item?.name,
    ...(Array.isArray(item?.address) ? item.address.map((part) => part?.name || part?.value || '') : []),
  ].filter(Boolean).join(' ').toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
  const resultWords = new Set(resultAddress.match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) || []);
  return keywords.every((keyword) => resultWords.has(keyword));
}

export async function geocodeAddress(address, city = '', citySelection = null) {
  const url = new URL(GEOCODER_URL);
  url.searchParams.set('q', city.trim() ? `${city.trim()}, ${address}` : address);
  url.searchParams.set('key', getApiKey());
  url.searchParams.set('locale', 'ru_RU');
  url.searchParams.set('fields', 'items.point,items.full_address_name,items.full_name,items.address_name,items.name,items.address,items.geometry.centroid,items.type,items.search_attributes');
  url.searchParams.set('page_size', '5');
  if (Array.isArray(citySelection?.center) && citySelection.center.length === 2) {
    url.searchParams.set('point', citySelection.center.join(','));
    url.searchParams.set('radius', '50000');
  }

  const data = await requestJson(url);
  const items = data?.result?.items || [];
  if (!items.length) {
    throw new TwoGisError(`Не удалось найти адрес: ${address}`, 'not-found');
  }
  const candidates = items.map(candidateFromItem).filter(Boolean);
  if (!candidates.length) {
    throw new TwoGisError(`Для адреса не удалось определить координаты: ${address}`, 'not-found');
  }

  const context = getAddressContext(address, city);
  const keywords = getAddressKeywords(address);
  const exactItems = items.filter(isExactResult);
  const exact = exactItems.find((item) => {
    const resultAddress = item.full_name || item.full_address_name || item.address_name;
    if (import.meta.env?.DEV) {
      console.log('Запрос:', address, '-> Ответ 2ГИС:', resultAddress);
    }
    return hasAddressContext(item, context) && hasAddressKeywords(item, keywords);
  });
  if (exact) {
    const candidate = candidateFromItem(exact);
    return { ...candidate, exact: true };
  }
  if (exactItems.length) {
    return { exact: false, candidates };
  }

  return { exact: false, candidates };
}

export async function resolveStartLocation(
  location,
  coordinateLabel = 'Текущее местоположение',
  city = '',
  citySelection = null,
) {
  const coordinates = parseCoordinates(location);
  if (coordinates) return { label: coordinateLabel, coordinates, exact: true };
  const result = await geocodeAddress(location, city, citySelection);
  if (result.exact) return result;
  return { ...result, label: location };
}

function tspPoint(id, coordinates, depotId) {
  return {
    id,
    point: { lon: coordinates[0], lat: coordinates[1], type: 'stop' },
    type: 'delivery',
    service_duration_s: 0,
    depot_ids: [depotId],
  };
}

async function waitForTsp(taskId) {
  const key = getApiKey();
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, 1200));
    const url = new URL(`${TSP_URL}/status`);
    url.searchParams.set('task_id', taskId);
    url.searchParams.set('key', key);
    const result = await requestJson(url);
    const status = result?.status?.status;
    if (status === 'Done' || status === 'Partial') return result;
    if (status === 'Fail') {
      throw new TwoGisError('Не удалось подобрать порядок остановок. Проверьте адреса и попробуйте снова.');
    }
  }
  throw new TwoGisError('Оптимизация занимает слишком много времени. Попробуйте повторить запрос.');
}

export async function optimizeRoute(start, stops, end = null, mode = 'fastest') {
  const key = getApiKey();
  const depotId = 'routeup-start';
  const endDepotId = 'routeup-end';
  const depots = [{
    id: depotId,
    point: { lon: start.coordinates[0], lat: start.coordinates[1], type: 'stop' },
    service_duration_s: 0,
    time_window: {
      time_window: DEPOT_TIME_WINDOW,       // "08:00-20:00"
      hard_time_window: DEPOT_TIME_WINDOW,  // "08:00-20:00"
    },
  }];
  if (end) {
    depots.push({
      id: endDepotId,
      point: { lon: end.coordinates[0], lat: end.coordinates[1], type: 'stop' },
      service_duration_s: 0,
      time_window: { ...depots[0].time_window },
    });
  }

  const agent = {
    id: 'routeup-driver',
    start_at: depotId,
    capacity: { weight_kg: 1000 },
    cost: { fixed: 0, hour: 0, km: 0 },
  };
  if (end) agent.finish_at = endDepotId;

  const body = {
    depots,
    waypoints: stops.map((stop) => tspPoint(stop.id, stop.coordinates, depotId)),
    agents: [agent],
    options: {
      routing_type: 'driving',
      route_type: mode === 'shortest' ? 'shortest' : 'jam',
      need_altitudes: false,
    },
  };

  const createUrl = new URL(`${TSP_URL}/create`);
  createUrl.searchParams.set('key', key);
  const created = await requestJson(createUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!created.task_id) throw new TwoGisError('Не удалось запустить оптимизацию маршрута.');
  const completed = created.result ? created : await waitForTsp(created.task_id);
  const result = completed.result;
  if (!result?.routes?.length) throw new TwoGisError('2ГИС не смог построить маршрут для этих точек.');
  if (result.dropped_waypoints?.length) {
    throw new TwoGisError('Одна или несколько точек недоступны для маршрута. Проверьте адреса.');
  }

  const visitIds = result.routes
    .flatMap((route) => route.route || [])
    .map((visit) => visit?.node?.value?.waypoint_id)
    .filter((id) => id && stops.some((stop) => stop.id === id));
  const orderedIds = [...new Set(visitIds)];
  if (orderedIds.length !== stops.length) {
    throw new TwoGisError('Не удалось определить полный порядок остановок из ответа 2ГИС.');
  }
  return orderedIds.map((id) => stops.find((stop) => stop.id === id));
}

function selectionCoordinates(wkt) {
  const match = String(wkt || '').match(/LINESTRING(?:\s+Z)?\s*\((.*)\)/i);
  if (!match) return [];
  return match[1].split(',').map((pair) => {
    const values = pair.trim().split(/\s+/).map(Number);
    return values.length >= 2 && values.slice(0, 2).every(Number.isFinite)
      ? [values[0], values[1]]
      : null;
  }).filter(Boolean);
}

function getGeometryLines(route) {
  const lines = [];
  const addGeometry = (geometry) => {
    if (!geometry) return;
    if (typeof geometry.selection === 'string') {
      const points = selectionCoordinates(geometry.selection);
      if (points.length) lines.push(points);
      return;
    }
    Object.values(geometry).forEach((segment) => {
      const points = selectionCoordinates(segment?.selection);
      if (points.length) lines.push(points);
    });
  };
  addGeometry(route.begin_pedestrian_path?.geometry);
  Object.values(route.maneuvers || {}).forEach((maneuver) => {
    addGeometry(maneuver.outcoming_path?.geometry);
  });
  addGeometry(route.end_pedestrian_path?.geometry);
  return lines;
}

function getRouteMetric(route, metric, totalKey, fallbackKey) {
  for (const key of [totalKey, fallbackKey]) {
    const value = route?.[key];
    if (value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0) {
      return Number(value);
    }
  }

  const paths = [
    route.begin_pedestrian_path,
    ...Object.values(route.maneuvers || {}).map((maneuver) => maneuver?.outcoming_path),
    route.end_pedestrian_path,
  ];
  const segmentValues = paths
    .map((path) => path?.[metric])
    .filter((value) => value !== undefined && value !== null && value !== '')
    .map(Number)
    .filter((value) => Number.isFinite(value) && value >= 0);

  if (!segmentValues.length) {
    throw new TwoGisError('В ответе 2ГИС нет данных о расстоянии и времени маршрута.');
  }
  return segmentValues.reduce((sum, value) => sum + value, 0);
}

export async function buildDrivingRoute(points, mode = 'fastest') {
  const url = new URL(ROUTING_URL);
  url.searchParams.set('key', getApiKey());
  const body = {
    points: points.map((point, index) => ({
      lon: point.coordinates[0],
      lat: point.coordinates[1],
      type: 'driving',
      start: index === 0,
    })),
    transport: 'driving',
    route_mode: mode === 'shortest' ? 'shortest' : 'fastest',
    traffic_mode: 'jam',
    output: 'detailed',
    locale: 'ru',
  };
  const data = await requestJson(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const route = data?.result?.[0];
  if (data?.status !== 'OK' || !route) {
    throw new TwoGisError('Не удалось построить автомобильный маршрут между точками.');
  }

  const coordinates = [];
  getGeometryLines(route).flat().forEach((coordinate) => {
    const previous = coordinates[coordinates.length - 1];
    if (!previous || previous[0] !== coordinate[0] || previous[1] !== coordinate[1]) {
      coordinates.push(coordinate);
    }
  });
  if (!coordinates.length) {
    throw new TwoGisError('Маршрут построен, но его линия не пришла от 2ГИС. Попробуйте ещё раз.');
  }

  const distance = getRouteMetric(route, 'distance', 'total_distance', 'distance');
  const duration = getRouteMetric(route, 'duration', 'total_duration', 'duration');
  return { coordinates, distance, duration };
}
