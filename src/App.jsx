import { useCallback, useEffect, useState } from 'react';
import AddressForm from './components/AddressForm.jsx';
import ExportButtons from './components/ExportButtons.jsx';
import RouteList from './components/RouteList.jsx';
import RouteMap from './components/RouteMap.jsx';
import {
  TwoGisError,
  geocodeAddress,
  optimizeRoute,
  resolveStartLocation,
  buildDrivingRoute,
} from './services/twoGis.js';

const STEPS = ['Геокодирование адресов', 'Оптимизация порядка', 'Построение маршрута'];
const BUILD_COOLDOWN_MS = 30000;
const GEOLOCATION_COOLDOWN_MS = 5000;

export default function App() {
  const [addresses, setAddresses] = useState('');
  const [startLocation, setStartLocation] = useState('');
  const [endLocation, setEndLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(-1);
  const [error, setError] = useState('');
  const [errorLine, setErrorLine] = useState(null);
  const [review, setReview] = useState(null);
  const [routePoints, setRoutePoints] = useState([]);
  const [route, setRoute] = useState(null);
  const [geolocating, setGeolocating] = useState(false);
  const [mapError, setMapError] = useState('');
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [geolocationCooldownUntil, setGeolocationCooldownUntil] = useState(0);
  const [clock, setClock] = useState(Date.now());

  const onMapError = useCallback((message) => setMapError(message), []);
  const buildCooldownSeconds = Math.max(0, Math.ceil((cooldownUntil - clock) / 1000));
  const geolocationCooldownSeconds = Math.max(0, Math.ceil((geolocationCooldownUntil - clock) / 1000));

  useEffect(() => {
    const until = Math.max(cooldownUntil, geolocationCooldownUntil);
    if (until <= Date.now()) return undefined;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (now >= until) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil, geolocationCooldownUntil]);

  function startBuildCooldown() {
    const now = Date.now();
    setCooldownUntil(now + BUILD_COOLDOWN_MS);
    setClock(now);
  }

  function geolocate() {
    if (geolocating || Date.now() < geolocationCooldownUntil) return;
    setError('');
    if (!navigator.geolocation) {
      setError('Геолокация не поддерживается этим браузером. Введите адрес или координаты вручную.');
      return;
    }
    const now = Date.now();
    setGeolocationCooldownUntil(now + GEOLOCATION_COOLDOWN_MS);
    setClock(now);
    setGeolocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setStartLocation(`${coords.longitude.toFixed(6)}, ${coords.latitude.toFixed(6)}`);
        if (review) setReview(null);
        setGeolocating(false);
      },
      () => {
        setGeolocating(false);
        setError('Не удалось определить местоположение. Разрешите доступ к геолокации или введите адрес вручную.');
      },
      { enableHighAccuracy: true, timeout: 12000 },
    );
  }

  async function handleSubmit(lines) {
    if (busy || Date.now() < cooldownUntil) return;
    startBuildCooldown();
    setBusy(true);
    setError('');
    setErrorLine(null);
    setReview(null);
    setRoute(null);
    setRoutePoints([]);
    try {
      setStep(0);
      const start = await resolveStartLocation(startLocation.trim());
      const stops = [];
      for (let index = 0; index < lines.length; index += 1) {
        try {
          const result = await geocodeAddress(lines[index]);
          stops.push({
            id: `stop-${index}`,
            label: result.exact ? result.label : lines[index],
            candidates: result.exact ? undefined : result.candidates,
            selectedId: result.exact ? result.id : '',
            coordinates: result.exact ? result.coordinates : undefined,
            originalIndex: index,
          });
        } catch (geocodeError) {
          if (geocodeError.kind === 'not-found') {
            setError(geocodeError.message);
            setErrorLine(index);
            return;
          }
          throw geocodeError;
        }
      }
      const end = endLocation.trim()
        ? await resolveStartLocation(endLocation.trim(), 'Конечная точка')
        : null;

      const startItem = {
        id: 'start',
        label: start.exact ? start.label : startLocation.trim(),
        candidates: start.exact ? undefined : start.candidates,
        selectedId: start.exact ? start.id : '',
        coordinates: start.exact ? start.coordinates : undefined,
        originalIndex: -1,
        isStart: true,
      };
      const endItem = end && {
        id: 'end',
        label: end.exact ? end.label : endLocation.trim(),
        candidates: end.exact ? undefined : end.candidates,
        selectedId: end.exact ? end.id : '',
        coordinates: end.exact ? end.coordinates : undefined,
        originalIndex: lines.length,
        isEnd: true,
      };
      const items = [startItem, ...stops, ...(endItem ? [endItem] : [])];
      if (items.some((item) => item.candidates)) {
        setReview(items);
        setStep(-1);
        return;
      }
      await buildRoute(items);
    } catch (caught) {
      setError(toHumanError(caught));
    } finally {
      setBusy(false);
      setStep(-1);
    }
  }

  async function buildRoute(items) {
    setBusy(true);
    setError('');
    try {
      const start = items.find((item) => item.isStart);
      const end = items.find((item) => item.isEnd);
      const stops = items.filter((item) => !item.isStart && !item.isEnd);
      debugRouteOrder('Исходный порядок точек для TSP', items);
      setStep(1);
      const orderedStops = await optimizeRoute(start, stops, end);
      const orderedPoints = [start, ...orderedStops, ...(end ? [end] : [])];
      debugRouteOrder('Порядок, полученный от TSP', orderedPoints);
      const routingPoints = orderedPoints;
      debugRouteOrder('Порядок точек, переданный в Routing', routingPoints);
      setStep(2);
      const drivingRoute = await buildDrivingRoute(routingPoints);
      setRoutePoints(routingPoints);
      setRoute(drivingRoute);
      setReview(null);
    } catch (caught) {
      setError(toHumanError(caught));
    } finally {
      setBusy(false);
      setStep(-1);
    }
  }

  function chooseCandidate(itemId, candidateId) {
    setReview((current) => current.map((item) => {
      if (item.id !== itemId) return item;
      const candidate = item.candidates.find((entry) => entry.id === candidateId);
      return candidate
        ? { ...item, selectedId: candidateId, coordinates: candidate.coordinates, label: candidate.label }
        : item;
    }));
  }

  function confirmReview() {
    if (
      busy
      || Date.now() < cooldownUntil
      || !review
      || review.some((item) => item.candidates && !item.selectedId)
    ) return;
    startBuildCooldown();
    buildRoute(review);
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="RouteUp — главная">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <span>route<span>up</span></span>
        </a>
        <span className="topbar-note"><span className="status-dot" /> Умный маршрут за пару минут</span>
      </header>

      <section className="intro">
        <div className="intro-copy">
          <p className="eyebrow">МАРШРУТНЫЙ ЛИСТ, ТОЛЬКО УМНЕЕ</p>
          <h1>Все адреса.<br /><span>Один лучший маршрут.</span></h1>
          <p className="intro-text">Добавьте точки доставки — мы выстроим их в удобном порядке и покажем путь на карте.</p>
        </div>
        <div className="intro-decoration" aria-hidden="true">
          <span className="decor-line" />
          <span className="decor-node node-one">1</span>
          <span className="decor-node node-two">2</span>
          <span className="decor-node node-three">3</span>
          <span className="decor-car">↗</span>
        </div>
      </section>

      <AddressForm
        addresses={addresses}
        setAddresses={setAddresses}
        startLocation={startLocation}
        setStartLocation={setStartLocation}
        endLocation={endLocation}
        setEndLocation={setEndLocation}
        onSubmit={handleSubmit}
        isBusy={busy}
        errorLine={errorLine}
        onGeolocate={geolocate}
        geolocating={geolocating}
        buildCooldownSeconds={buildCooldownSeconds}
        geolocationCooldownSeconds={geolocationCooldownSeconds}
        review={review}
        onConfirmReview={confirmReview}
        onChooseCandidate={chooseCandidate}
        onInputChange={() => {
          if (review) setReview(null);
        }}
      />

      {error && (
        <div className="error-banner" role="alert">
          <span aria-hidden="true">!</span>
          <div><strong>Не получилось построить маршрут</strong><p>{error}</p></div>
          {!busy && !review && (
            <button
              type="button"
              onClick={() => handleSubmit(addresses.split('\n').map((line) => line.trim()).filter(Boolean))}
              disabled={buildCooldownSeconds > 0}
            >
              {buildCooldownSeconds > 0 ? `Подождите ${buildCooldownSeconds} с` : 'Повторить'}
            </button>
          )}
        </div>
      )}

      {busy && (
        <section className="progress-panel panel" aria-live="polite">
          <div className="progress-head"><span className="spinner" /><strong>{STEPS[step] || 'Подождите немного…'}</strong></div>
          <ol className="progress-steps">
            {STEPS.map((label, index) => (
              <li className={index < step ? 'step-done' : index === step ? 'step-active' : ''} key={label}>
                <span>{index < step ? '✓' : `0${index + 1}`}</span>{label}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="map-section">
        <div className="section-heading">
          <div><p className="eyebrow">НАВИГАЦИЯ</p><h2>Карта маршрута</h2></div>
          {routePoints.length > 0 && (
            <span className="map-badge">
              {routePoints.filter((point, index) => (
                index > 0 && !point.isEnd && point.id !== routePoints[0].id
              )).length} остановок
            </span>
          )}
        </div>
        <RouteMap points={routePoints} route={route} onMapError={onMapError} />
        {mapError && <p className="map-warning">{mapError} Проверьте ключ MapGL и доступ к картам.</p>}
      </section>

      <RouteList points={routePoints} route={route} />
      <ExportButtons points={routePoints} route={route} />

      <footer className="footer">
        <span>RouteUp</span><span>Маршрут построен с помощью 2ГИС</span>
      </footer>
    </main>
  );
}

function toHumanError(error) {
  if (error instanceof TwoGisError) return error.message;
  if (error?.kind === 'validation') return error.message;
  return error?.message || 'Что-то пошло не так. Проверьте данные и попробуйте ещё раз.';
}

function debugRouteOrder(stage, points) {
  if (!import.meta.env.DEV) return;
  console.debug(`[RouteUp] ${stage}`, points.map(({ id, coordinates }) => ({
    id,
    coordinates: [...coordinates],
  })));
}
