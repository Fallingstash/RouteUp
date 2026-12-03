import { useCallback, useEffect, useRef, useState } from 'react';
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
import { formatHistoryTimestamp } from './services/routeHistory.js';

const STEPS = ['Геокодирование адресов', 'Оптимизация порядка', 'Построение маршрута'];
const BUILD_WINDOW_MS = 60000;
const MAX_BUILDS_PER_WINDOW = 3;
const BUILD_RETRY_DELAY_MS = 2500;
const GEOLOCATION_COOLDOWN_MS = 5000;
const ROUTE_HISTORY_KEY = 'routeup-route-history';
const BUILD_ATTEMPTS_KEY = 'routeup-build-attempts';
const FORM_DRAFT_KEY = 'routeup-form-draft';
const DEFAULT_FORM_DRAFT = {
  addresses: '',
  startLocation: '',
  endLocation: '',
  city: 'Санкт-Петербург',
  citySelection: null,
  mode: 'fastest',
};

function hasResolvedPoints(points) {
  if (!Array.isArray(points) || points.length < 2) return false;
  if (!points.every((point) => (
    typeof point?.id === 'string'
    && typeof point?.label === 'string'
    && point?.exact === true
    && Array.isArray(point?.coordinates)
    && point.coordinates.length === 2
    && point.coordinates.every(Number.isFinite)
  ))) return false;

  const starts = points.filter((point) => point.isStart);
  const ends = points.filter((point) => point.isEnd);
  return starts.length === 1 && points[0].isStart === true && ends.length <= 1
    && (!ends.length || points[points.length - 1].isEnd === true);
}

function hasValidRoute(route) {
  return Array.isArray(route?.coordinates)
    && route.coordinates.length >= 2
    && route.coordinates.every((coordinate) => (
      Array.isArray(coordinate)
      && coordinate.length === 2
      && coordinate.every(Number.isFinite)
    ))
    && Number.isFinite(route.distance)
    && Number.isFinite(route.duration);
}

function hasValidCitySelection(selection) {
  return selection == null || (
    typeof selection.id === 'string'
    && typeof selection.label === 'string'
    && Array.isArray(selection.center)
    && selection.center.length === 2
    && selection.center.every(Number.isFinite)
  );
}

function readFormDraft() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(FORM_DRAFT_KEY) || 'null');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return DEFAULT_FORM_DRAFT;
    return {
      addresses: typeof saved.addresses === 'string' ? saved.addresses : DEFAULT_FORM_DRAFT.addresses,
      startLocation: typeof saved.startLocation === 'string' ? saved.startLocation : DEFAULT_FORM_DRAFT.startLocation,
      endLocation: typeof saved.endLocation === 'string' ? saved.endLocation : DEFAULT_FORM_DRAFT.endLocation,
      city: typeof saved.city === 'string' ? saved.city : DEFAULT_FORM_DRAFT.city,
      citySelection: hasValidCitySelection(saved.citySelection) ? saved.citySelection : null,
      mode: saved.mode === 'shortest' ? 'shortest' : 'fastest',
    };
  } catch (error) {
    console.error('Не удалось восстановить введённые поля формы.', error);
    return DEFAULT_FORM_DRAFT;
  }
}

function hasRouteSnapshot(item) {
  return hasResolvedPoints(item?.routePoints) && hasValidRoute(item?.route);
}

function readRouteHistory() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(ROUTE_HISTORY_KEY) || '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter((item) => (
      typeof item?.addresses === 'string'
      && typeof item?.startLocation === 'string'
      && typeof item?.endLocation === 'string'
      && typeof item?.city === 'string'
      && (item?.mode === 'fastest' || item?.mode === 'shortest')
      && (item?.timestamp === undefined || item?.timestamp === null || Number.isFinite(item.timestamp))
      && (item?.name === undefined || typeof item.name === 'string')
      && hasValidCitySelection(item?.citySelection)
      && (item?.resolvedPoints === undefined || hasResolvedPoints(item.resolvedPoints))
      && (item?.routePoints === undefined || hasResolvedPoints(item.routePoints))
      && (item?.route === undefined || hasValidRoute(item.route))
    )).slice(0, 5).map((item, index) => ({
      ...item,
      historyId: typeof item.historyId === 'string' && item.historyId
        ? item.historyId
        : `legacy-${item.timestamp ?? 'undated'}-${index}`,
    }));
  } catch {
    return [];
  }
}

function readBuildAttempts() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(BUILD_ATTEMPTS_KEY) || '[]');
    const cutoff = Date.now() - BUILD_WINDOW_MS;
    return Array.isArray(saved)
      ? saved.filter((timestamp) => Number.isFinite(timestamp) && timestamp > cutoff && timestamp <= Date.now()).slice(-MAX_BUILDS_PER_WINDOW)
      : [];
  } catch {
    return [];
  }
}

function acceptSingleCandidate(result) {
  if (!result.exact && result.candidates?.length === 1) {
    return { ...result.candidates[0], exact: true, warning: true };
  }
  return result;
}

export default function App() {
  const [initialFormDraft] = useState(readFormDraft);
  const [addresses, setAddresses] = useState(initialFormDraft.addresses);
  const [city, setCity] = useState(initialFormDraft.city);
  const [citySelection, setCitySelection] = useState(initialFormDraft.citySelection);
  const [mode, setMode] = useState(initialFormDraft.mode);
  const [startLocation, setStartLocation] = useState(initialFormDraft.startLocation);
  const [endLocation, setEndLocation] = useState(initialFormDraft.endLocation);
  const [history, setHistory] = useState(readRouteHistory);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(-1);
  const [error, setError] = useState('');
  const [errorLine, setErrorLine] = useState(null);
  const [review, setReview] = useState(null);
  const [routePoints, setRoutePoints] = useState([]);
  const [route, setRoute] = useState(null);
  const [geolocating, setGeolocating] = useState(false);
  const [mapError, setMapError] = useState('');
  const [buildAttempts, setBuildAttempts] = useState(readBuildAttempts);
  const [retryAfterUntil, setRetryAfterUntil] = useState(0);
  const [geolocationCooldownUntil, setGeolocationCooldownUntil] = useState(0);
  const [clock, setClock] = useState(Date.now());
  const pendingRouteInput = useRef(null);

  const onMapError = useCallback((message) => setMapError(message), []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      try {
        window.localStorage.setItem(FORM_DRAFT_KEY, JSON.stringify({
          addresses,
          startLocation,
          endLocation,
          city,
          citySelection,
          mode,
        }));
      } catch (error) {
        console.error('Не удалось сохранить введённые поля формы.', error);
      }
    }, 500);
    return () => window.clearTimeout(timeoutId);
  }, [addresses, startLocation, endLocation, city, citySelection, mode]);
  const recentBuildAttempts = buildAttempts.filter((timestamp) => timestamp > clock - BUILD_WINDOW_MS && timestamp <= clock);
  const rateLimitUntil = recentBuildAttempts.length >= MAX_BUILDS_PER_WINDOW
    ? recentBuildAttempts[0] + BUILD_WINDOW_MS
    : 0;
  const buildCooldownUntil = Math.max(rateLimitUntil, retryAfterUntil);
  const buildCooldownSeconds = Math.max(0, Math.ceil((buildCooldownUntil - clock) / 1000));
  const buildCooldownMessage = rateLimitUntil > clock
    ? `Слишком много запросов. Подождите ${buildCooldownSeconds} сек.`
    : `Подождите ${buildCooldownSeconds} с`;
  const geolocationCooldownSeconds = Math.max(0, Math.ceil((geolocationCooldownUntil - clock) / 1000));

  useEffect(() => {
    const until = Math.max(buildCooldownUntil, geolocationCooldownUntil);
    if (until <= Date.now()) return undefined;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (now >= until) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [buildCooldownUntil, geolocationCooldownUntil]);

  function startBuildRetryDelay() {
    const now = Date.now();
    setRetryAfterUntil(now + BUILD_RETRY_DELAY_MS);
    setClock(now);
  }

  function recordSuccessfulBuild() {
    const now = Date.now();
    const nextAttempts = [
      ...buildAttempts.filter((timestamp) => timestamp > now - BUILD_WINDOW_MS),
      now,
    ].slice(-MAX_BUILDS_PER_WINDOW);
    setBuildAttempts(nextAttempts);
    setRetryAfterUntil(0);
    setClock(now);
    try {
      window.localStorage.setItem(BUILD_ATTEMPTS_KEY, JSON.stringify(nextAttempts));
    } catch (storageError) {
      console.error('Не удалось сохранить лимит построения маршрутов.', storageError);
    }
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
        setStartLocation(`${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}`);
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

  function clearForm() {
    setAddresses(DEFAULT_FORM_DRAFT.addresses);
    setStartLocation(DEFAULT_FORM_DRAFT.startLocation);
    setEndLocation(DEFAULT_FORM_DRAFT.endLocation);
    setCity(DEFAULT_FORM_DRAFT.city);
    setCitySelection(DEFAULT_FORM_DRAFT.citySelection);
    setMode(DEFAULT_FORM_DRAFT.mode);
    setReview(null);
    setError('');
    setErrorLine(null);
    pendingRouteInput.current = null;
  }

  async function handleSubmit(lines, savedInput = null) {
    if (busy || Date.now() < buildCooldownUntil) return;
    const routeInput = savedInput || {
      addresses: lines.join('\n'),
      startLocation,
      endLocation,
      city,
      citySelection,
      mode,
    };
    pendingRouteInput.current = routeInput;
    setBusy(true);
    setError('');
    setErrorLine(null);
    setReview(null);
    try {
      setStep(0);
      const start = acceptSingleCandidate(await resolveStartLocation(
        routeInput.startLocation.trim(),
        'Текущее местоположение',
        routeInput.city,
        routeInput.citySelection,
      ));
      const stops = [];
      for (let index = 0; index < lines.length; index += 1) {
        try {
          const result = acceptSingleCandidate(await geocodeAddress(
            lines[index],
            routeInput.city,
            routeInput.citySelection,
          ));
          stops.push({
            id: `stop-${index}`,
            label: result.exact ? result.label : lines[index],
            candidates: result.exact ? undefined : result.candidates,
            selectedId: result.exact ? result.id : '',
            coordinates: result.exact ? result.coordinates : undefined,
            warning: result.warning === true,
            originalIndex: index,
          });
        } catch (geocodeError) {
          if (geocodeError.kind === 'not-found') {
            setError(geocodeError.message);
            setErrorLine(index);
            startBuildRetryDelay();
            return;
          }
          throw geocodeError;
        }
      }
      const end = routeInput.endLocation.trim()
        ? acceptSingleCandidate(await resolveStartLocation(
          routeInput.endLocation.trim(),
          'Конечная точка',
          routeInput.city,
          routeInput.citySelection,
        ))
        : null;

      const startItem = {
        id: 'start',
        label: start.exact ? start.label : routeInput.startLocation.trim(),
        candidates: start.exact ? undefined : start.candidates,
        selectedId: start.exact ? start.id : '',
        coordinates: start.exact ? start.coordinates : undefined,
        warning: start.warning === true,
        originalIndex: -1,
        isStart: true,
      };
      const endItem = end && {
        id: 'end',
        label: end.exact ? end.label : routeInput.endLocation.trim(),
        candidates: end.exact ? undefined : end.candidates,
        selectedId: end.exact ? end.id : '',
        coordinates: end.exact ? end.coordinates : undefined,
        warning: end.warning === true,
        originalIndex: lines.length,
        isEnd: true,
      };
      const items = [startItem, ...stops, ...(endItem ? [endItem] : [])];
      if (items.some((item) => item.candidates)) {
        setReview(items);
        setStep(-1);
        return;
      }
      await buildRoute(items, routeInput);
    } catch (caught) {
      setError(toHumanError(caught));
      startBuildRetryDelay();
    } finally {
      setBusy(false);
      setStep(-1);
    }
  }

  async function buildRoute(items, routeInput = pendingRouteInput.current) {
    setBusy(true);
    setError('');
    try {
      const start = items.find((item) => item.isStart);
      const end = items.find((item) => item.isEnd);
      const stops = items
        .filter((item) => !item.isStart && !item.isEnd)
        .sort((left, right) => left.label.localeCompare(right.label, 'ru'));
      const selectedMode = routeInput?.mode === 'shortest' ? 'shortest' : 'fastest';
      debugRouteOrder('Исходный порядок точек для TSP', [start, ...stops, ...(end ? [end] : [])]);
      setStep(1);
      const orderedStops = await optimizeRoute(start, stops, end, selectedMode);
      const orderedPoints = [start, ...orderedStops, ...(end ? [end] : [])];
      debugRouteOrder('Порядок, полученный от TSP', orderedPoints);
      const routingPoints = orderedPoints;
      debugRouteOrder('Порядок точек, переданный в Routing', routingPoints);
      setStep(2);
      const drivingRoute = await buildDrivingRoute(routingPoints, selectedMode);
      setRoutePoints(routingPoints);
      setRoute(drivingRoute);
      setReview(null);
      if (routeInput) {
        const timestamp = Date.now();
        const customName = typeof routeInput.name === 'string' ? routeInput.name.trim() : '';
        const savedRoute = {
          ...routeInput,
          addresses: routeInput.addresses || stops.map((stop) => stop.label).join('\n'),
          mode: selectedMode,
          historyId: routeInput.historyId || `route-${timestamp}`,
          name: customName || formatHistoryTimestamp(timestamp),
          timestamp,
          citySelection: hasValidCitySelection(routeInput.citySelection) && routeInput.citySelection
            ? { ...routeInput.citySelection, center: [...routeInput.citySelection.center] }
            : null,
          resolvedPoints: orderedPoints.map((point) => ({
            id: point.id,
            label: point.label,
            coordinates: [...point.coordinates],
            exact: true,
            ...(point.warning ? { warning: true } : {}),
            ...(point.isStart ? { isStart: true } : {}),
            ...(point.isEnd ? { isEnd: true } : {}),
          })),
          routePoints: orderedPoints.map((point) => ({
            id: point.id,
            label: point.label,
            coordinates: [...point.coordinates],
            exact: true,
            ...(point.warning ? { warning: true } : {}),
            ...(point.isStart ? { isStart: true } : {}),
            ...(point.isEnd ? { isEnd: true } : {}),
          })),
          route: {
            ...drivingRoute,
            coordinates: drivingRoute.coordinates.map((coordinate) => [...coordinate]),
          },
        };
        const nextHistory = [
          savedRoute,
          ...history.filter((item) => !(
            item.addresses === savedRoute.addresses
            && item.startLocation === savedRoute.startLocation
            && item.endLocation === savedRoute.endLocation
            && item.city === savedRoute.city
            && item.citySelection?.id === savedRoute.citySelection?.id
            && item.mode === savedRoute.mode
          )),
        ].slice(0, 5);
        setHistory(nextHistory);
        try {
          window.localStorage.setItem(ROUTE_HISTORY_KEY, JSON.stringify(nextHistory));
        } catch {
          setError('Маршрут построен, но не удалось сохранить историю на этом устройстве.');
        }
      }
      pendingRouteInput.current = null;
      recordSuccessfulBuild();
    } catch (caught) {
      setError(toHumanError(caught));
      startBuildRetryDelay();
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
      || Date.now() < buildCooldownUntil
      || !review
      || review.some((item) => item.candidates && !item.selectedId)
    ) return;
    buildRoute(review, pendingRouteInput.current);
  }

  function applyHistoryForm(savedRoute) {
    setAddresses(savedRoute.addresses);
    setStartLocation(savedRoute.startLocation);
    setEndLocation(savedRoute.endLocation);
    setCity(savedRoute.city);
    setCitySelection(savedRoute.citySelection || null);
    setMode(savedRoute.mode);
    setErrorLine(null);
    setReview(null);
    pendingRouteInput.current = null;
  }

  function renameHistory(index, name) {
    const normalizedName = name.trim();
    if (!history[index] || !normalizedName) return false;

    const nextHistory = history.map((item, itemIndex) => (
      itemIndex === index ? { ...item, name: normalizedName } : item
    ));
    try {
      window.localStorage.setItem(ROUTE_HISTORY_KEY, JSON.stringify(nextHistory));
      setHistory(nextHistory);
      return true;
    } catch (storageError) {
      console.error('Не удалось сохранить название маршрута.', storageError);
      return false;
    }
  }

  function selectHistory(index) {
    const savedRoute = history[index];
    if (!savedRoute || busy) return;
    applyHistoryForm(savedRoute);
    if (!hasRouteSnapshot(savedRoute)) {
      setError('Эта запись не содержит сохранённую карту. Нажмите «Пересчитать», чтобы восстановить маршрут.');
      return;
    }

    setError('');
    setRoutePoints(savedRoute.routePoints);
    setRoute({
      ...savedRoute.route,
      coordinates: savedRoute.route.coordinates.map((coordinate) => [...coordinate]),
    });
  }

  function recalculateHistory(index) {
    const savedRoute = history[index];
    if (!savedRoute || busy || Date.now() < buildCooldownUntil) return;
    applyHistoryForm(savedRoute);
    setError('');
    pendingRouteInput.current = savedRoute;
    if (hasResolvedPoints(savedRoute.resolvedPoints)) {
      buildRoute(savedRoute.resolvedPoints, savedRoute);
      return;
    }
    handleSubmit(
      savedRoute.addresses.split('\n').map((line) => line.trim()).filter(Boolean),
      savedRoute,
    );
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
        city={city}
        setCity={setCity}
        citySelection={citySelection}
        setCitySelection={setCitySelection}
        mode={mode}
        onModeChange={(value) => {
          setMode(value);
          if (review) setReview(null);
        }}
        history={history}
        onSelectHistory={selectHistory}
        onRecalculateHistory={recalculateHistory}
        onRenameHistory={renameHistory}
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
        buildCooldownMessage={buildCooldownMessage}
        geolocationCooldownSeconds={geolocationCooldownSeconds}
        review={review}
        onConfirmReview={confirmReview}
        onChooseCandidate={chooseCandidate}
        onClearForm={clearForm}
        onInputChange={() => {
          if (review) setReview(null);
          pendingRouteInput.current = null;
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
              {buildCooldownSeconds > 0 ? buildCooldownMessage : 'Повторить'}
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
        <p className="route-variability-note">Порядок точек может незначительно меняться из-за актуальной дорожной обстановки.</p>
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
