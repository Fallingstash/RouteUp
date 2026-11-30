import { useEffect, useRef, useState } from 'react';
import { getApiKey } from '../services/twoGis.js';

const MAP_SCRIPT = 'https://mapgl.2gis.com/api/js/v1';

function debugMap(...values) {
  if (import.meta.env.DEV) console.debug('[RouteUp MapGL]', ...values);
}

function loadMapGl(key) {
  if (window.mapgl) return Promise.resolve(window.mapgl);
  if (window.__routeUpMapGlPromise) return window.__routeUpMapGlPromise;

  window.__routeUpMapGlPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `${MAP_SCRIPT}?key=${encodeURIComponent(key)}`;
    script.async = true;
    script.onload = () => window.mapgl
      ? resolve(window.mapgl)
      : reject(new Error('MapGL API не загрузился.'));
    script.onerror = () => reject(new Error('Не удалось загрузить карту 2ГИС.'));
    document.head.append(script);
  }).catch((error) => {
    window.__routeUpMapGlPromise = null;
    throw error;
  });
  return window.__routeUpMapGlPromise;
}

export default function RouteMap({ points, route, onMapError }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    let key;
    try {
      key = getApiKey();
    } catch (error) {
      onMapError(error.message);
      return undefined;
    }

    let active = true;
    let map;
    let resizeObserver;
    const resizeFrames = [];
    const scheduleResize = () => {
      const frame = window.requestAnimationFrame(() => {
        resizeFrames.splice(resizeFrames.indexOf(frame), 1);
        resizeMap();
      });
      resizeFrames.push(frame);
    };
    const resizeMap = () => {
      if (!map || !active) return;
      const { offsetWidth, offsetHeight } = container;
      debugMap(`размеры контейнера: ${offsetWidth}x${offsetHeight}`);
      if (offsetWidth > 0 && offsetHeight > 0 && typeof map.invalidateSize === 'function') {
        map.invalidateSize();
      }
    };

    debugMap('контейнер найден', `размеры: ${container.offsetWidth}x${container.offsetHeight}`);
    loadMapGl(key).then((mapgl) => {
      if (!active || !containerRef.current) return;
      map = new mapgl.Map(container, {
        center: points[0]?.coordinates || [30.3158, 59.9391],
        zoom: points.length ? 11 : 10,
        pitch: 45,
        rotation: 0,
        key,
      });
      mapRef.current = map;
      debugMap('карта создана');

      map.once('styleload', () => {
        if (!active) return;
        debugMap('styleload произошёл');
        setMapReady(true);
        scheduleResize();
      });
      map.on('error', (event) => {
        const message = event?.error?.message || event?.message || 'Неизвестная ошибка MapGL';
        debugMap('ошибка карты или тайлов:', message);
        if (active) onMapError(message);
      });

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(resizeMap);
        resizeObserver.observe(container);
      } else {
        window.addEventListener('resize', resizeMap);
      }
      scheduleResize();
    }).catch((error) => {
      if (active) {
        debugMap('ошибка инициализации:', error.message);
        onMapError(error.message);
      }
    });

    return () => {
      active = false;
      resizeObserver?.disconnect();
      window.removeEventListener('resize', resizeMap);
      resizeFrames.forEach((frame) => window.cancelAnimationFrame(frame));
      map?.destroy();
      if (mapRef.current === map) mapRef.current = null;
      debugMap('карта уничтожена');
    };
  }, [onMapError]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;

    const markers = [];
    let polyline;
    let popupMarker;

    points.forEach((point, index) => {
      const isStart = index === 0;
      const returnsToStart = index === points.length - 1 && index > 0 && point.id === points[0].id;
      if (returnsToStart) return;
      const isFinish = Boolean(point.isEnd);
      const element = document.createElement('div');
      element.className = `map-marker${isStart ? ' map-marker-start' : ''}${isFinish ? ' map-marker-finish' : ''}`;
      element.textContent = isStart ? 'S' : isFinish ? 'F' : String(index);
      const onClick = () => {
        popupMarker?.destroy();
        const popupElement = document.createElement('div');
        popupElement.className = 'map-popup';
        popupElement.textContent = point.label;
        popupMarker = new window.mapgl.HtmlMarker(map, {
          coordinates: point.coordinates,
          html: popupElement,
          anchor: [0, 0],
          interactive: false,
          zIndex: 100,
        });
      };
      element.addEventListener('click', onClick);
      const marker = new window.mapgl.HtmlMarker(map, {
        coordinates: point.coordinates,
        html: element,
        anchor: [17, 17],
        interactive: true,
      });
      markers.push({ marker, element, onClick });
    });
    debugMap('маркеры добавлены', markers.length);

    if (route?.coordinates?.length) {
      polyline = new window.mapgl.Polyline(map, {
        coordinates: route.coordinates,
        color: '#2367f2',
        width: 5,
      });
    }

    if (points.length > 1) {
      const bounds = points.reduce((result, point) => {
        const [lon, lat] = point.coordinates;
        result.southWest[0] = Math.min(result.southWest[0], lon);
        result.southWest[1] = Math.min(result.southWest[1], lat);
        result.northEast[0] = Math.max(result.northEast[0], lon);
        result.northEast[1] = Math.max(result.northEast[1], lat);
        return result;
      }, {
        southWest: [Infinity, Infinity],
        northEast: [-Infinity, -Infinity],
      });
      const lngLatBounds = new window.mapgl.LngLatBoundsClass(bounds);
      map.fitBounds(lngLatBounds, { padding: { top: 48, right: 48, bottom: 48, left: 48 } });
    }

    return () => {
      popupMarker?.destroy();
      markers.forEach(({ marker, element, onClick }) => {
        element.removeEventListener('click', onClick);
        marker.destroy();
      });
      polyline?.destroy();
    };
  }, [mapReady, points, route]);

  return (
    <div className="map-frame">
      <div className="map-canvas" ref={containerRef} />
      {!points.length && !mapReady && (
        <div className="map-empty">
          <div className="map-empty-grid" aria-hidden="true" />
          <div className="map-empty-card">
            <span className="map-pin" aria-hidden="true">⌖</span>
            <strong>Ваша карта маршрута</strong>
            <span>Введите адреса, чтобы увидеть путь</span>
          </div>
          <span className="map-label map-label-one">Санкт-Петербург</span>
          <span className="map-label map-label-two">Невский проспект</span>
        </div>
      )}
    </div>
  );
}
