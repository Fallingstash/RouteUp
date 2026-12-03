import { useEffect, useRef, useState } from 'react';
import { suggestCities } from '../services/twoGis.js';
import { getHistoryItemKey, getHistoryItemName } from '../services/routeHistory.js';

const ESLAV_REC_MODEL_URL = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/eslav_PP-OCRv5_mobile_rec_onnx_infer.tar';
let paddleOcrPromise;

function getPaddleOcr() {
  if (!paddleOcrPromise) {
    paddleOcrPromise = import('@paddleocr/paddleocr-js')
      .then(({ PaddleOCR }) => PaddleOCR.create({
        textRecognitionModelName: 'eslav_PP-OCRv5_mobile_rec',
        textRecognitionModelAsset: { url: ESLAV_REC_MODEL_URL },
        worker: true,
        ortOptions: { backend: 'auto' },
      }))
      .catch((error) => {
        paddleOcrPromise = null;
        throw error;
      });
  }
  return paddleOcrPromise;
}

function parseOllamaJson(response) {
  const text = response.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const start = text.search(/[\[{]/);
  if (start < 0) throw new Error('Ollama returned an invalid address list.');

  const stack = [];
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
    } else if (character === '[' || character === '{') {
      stack.push(character);
    } else if (character === ']' || character === '}') {
      const opening = stack.pop();
      if ((character === ']' && opening !== '[') || (character === '}' && opening !== '{')) {
        throw new Error('Ollama returned an invalid address list.');
      }
      if (stack.length === 0) return JSON.parse(text.slice(start, index + 1));
    }
  }

  throw new Error('Ollama returned an invalid address list.');
}

export default function AddressForm({
  addresses,
  setAddresses,
  city,
  setCity,
  citySelection,
  setCitySelection,
  mode,
  onModeChange,
  history,
  onSelectHistory,
  onRecalculateHistory,
  onRenameHistory,
  startLocation,
  setStartLocation,
  endLocation,
  setEndLocation,
  onSubmit,
  isBusy,
  errorLine,
  onGeolocate,
  geolocating,
  buildCooldownSeconds,
  buildCooldownMessage,
  geolocationCooldownSeconds,
  review,
  onConfirmReview,
  onChooseCandidate,
  onClearForm,
  onInputChange,
}) {
  const [formError, setFormError] = useState('');
  const [isOcrProcessing, setIsOcrProcessing] = useState(false);
  const [recognitionStep, setRecognitionStep] = useState('');
  const [citySuggestions, setCitySuggestions] = useState([]);
  const [citySearchError, setCitySearchError] = useState('');
  const [selectedHistoryKey, setSelectedHistoryKey] = useState('');
  const [renamingHistory, setRenamingHistory] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [historyNameError, setHistoryNameError] = useState('');
  const fileInputRef = useRef(null);
  const addressLines = addresses.split('\n');
  const selectedHistoryIndex = history.findIndex(
    (item, index) => getHistoryItemKey(item, index) === selectedHistoryKey,
  );

  useEffect(() => {
    const query = city.trim();
    if (query.length < 2 || citySelection || isBusy || isOcrProcessing) {
      setCitySuggestions([]);
      return undefined;
    }

    let active = true;
    const timeoutId = window.setTimeout(async () => {
      try {
        const suggestions = await suggestCities(query);
        if (active) {
          setCitySuggestions(suggestions);
          setCitySearchError('');
        }
      } catch {
        if (active) {
          setCitySuggestions([]);
          setCitySearchError('Не удалось загрузить подсказки городов. Проверьте соединение и продолжите ввод вручную.');
        }
      }
    }, 300);

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
    };
  }, [city, citySelection, isBusy, isOcrProcessing]);

  async function handleImageUpload(event) {
    const [file] = event.target.files || [];
    if (!file) return;

    setFormError('');
    setIsOcrProcessing(true);
    try {
      setRecognitionStep('PaddleOCR распознаёт текст…');
      const ocr = await getPaddleOcr();
      const [ocrResult] = await ocr.predict(file);
      const recognizedText = ocrResult?.items
        ?.map((item) => item.text?.trim())
        .filter(Boolean)
        .join('\n');
      if (!recognizedText) {
        setFormError('На фотографии не удалось распознать текст. Попробуйте другое фото.');
        return;
      }

      setRecognitionStep('Нейросеть выделяет адреса…');
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 120000);
            try {
        const response = await fetch('/api/ollama/api/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            model: 'qwen2.5vl:7b',
            prompt: [
              'Ты извлекаешь адреса доставки из текста маршрутного листа, полученного после OCR.',
              'Правила:',
              '1. Извлеки ТОЛЬКО адреса доставки (населенный пункт, улица, дом, корпус, литера).',
              '2. Если один адрес разбит на две строки (например, "Новогорелово п," и "ул. Современников, д. 11"), объедини его в одну строку.',
              '3. Игнорируй имена, названия компаний ("Бирвайн", "Костин ИП" и т.д.), заголовки, вес, комментарии ("Нужен пропуск") и номера строк.',
              '4. Исправь явные опечатки OCR в словах (например, "ш" -> "ш.", "дер" -> "дер."), но не выдумывай несуществующие адреса.',
              '',
              'Текст распознавания:',
              recognizedText,
            ].join('\n'),
            stream: false,
            // Жесткая JSON-схема гарантирует, что Ollama вернет объект { "addresses": ["..."] }
            format: {
              type: 'object',
              properties: {
                addresses: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['addresses'],
            },
            options: {
              temperature: 0, // убираем случайность, чтобы модель не фантазировала
              num_predict: 1024,
              num_ctx: 4096,
            },
          }),
        });

        if (response.status === 403) {
          throw new Error('Ошибка доступа к Ollama (403). Убедитесь, что переменная OLLAMA_ORIGINS="*" установлена и Ollama перезапущена.');
        }
        if (!response.ok) {
          throw new Error(`Ошибка сервера Ollama (HTTP ${response.status}).`);
        }

        const result = await response.json();
        const rawResponse = typeof result.response === 'string' ? result.response.trim() : '';
        if (!rawResponse) {
          throw new Error('Нейросеть вернула пустой ответ. Попробуйте другое фото.');
        }

        const parsed = parseOllamaJson(rawResponse);

        // Универсально достаем массив строк: поддерживаем и { addresses: [...] }, и [...], и [{ address: "..." }]
        const rawList = Array.isArray(parsed)
          ? parsed
          : parsed && typeof parsed === 'object'
            ? (Object.values(parsed).find(Array.isArray) ?? Object.values(parsed))
            : [];

        const lines = rawList
          .map((item) => {
            if (typeof item === 'string') return item;
            if (item && typeof item === 'object') {
              return Object.values(item).find((v) => typeof v === 'string') ?? '';
            }
            return '';
          })
          .map((address) => address.replace(/\s+/g, ' ').trim())
          .filter(Boolean);

        if (!lines.length) {
          setFormError('На фото не найдены адреса. Попробуйте другое изображение.');
          return;
        }

        if (lines.length > 20) {
          throw new Error('Найдено слишком много адресов (больше 20). Проверьте качество фото.');
        }

        setAddresses(lines.join('\n'));
        onInputChange();
      } finally {
        window.clearTimeout(timeoutId);
      }
    } catch (err) {
      console.error('Ошибка распознавания маршрутного листа:', err);
      if (err.name === 'AbortError') {
        setFormError('Превышено время ожидания ответа от нейросети (120 сек).');
      } else if (
        err.message?.startsWith('Нейросеть') ||
        err.message?.startsWith('Ошибка сервера') ||
        err.message?.startsWith('Ошибка доступа к Ollama') ||
        err.message?.startsWith('Найдено слишком')
      ) {
        setFormError(err.message);
      } else {
        setFormError('Не удалось распознать фото. Проверьте доступность PaddleOCR и Ollama.');
      }
    } finally {
      setIsOcrProcessing(false);
      setRecognitionStep('');
      event.target.value = '';
    }
  }

  function beginHistoryRename() {
    if (selectedHistoryIndex < 0) return;
    setRenameValue(getHistoryItemName(history[selectedHistoryIndex]));
    setHistoryNameError('');
    setRenamingHistory(true);
  }

  function saveHistoryName() {
    const name = renameValue.trim();
    if (!name) {
      setHistoryNameError('Введите непустое название.');
      return;
    }

    if (onRenameHistory(selectedHistoryIndex, name)) {
      setRenamingHistory(false);
      setHistoryNameError('');
    } else {
      setHistoryNameError('Не удалось сохранить название. Попробуйте ещё раз.');
    }
  }

  function submit(event) {
    event.preventDefault();
    if (isBusy || isOcrProcessing) return;
    const validLines = addressLines.map((line) => line.trim()).filter(Boolean);
    if (!validLines.length) {
      setFormError('Добавьте хотя бы один адрес — каждый с новой строки.');
      return;
    }
    if (!startLocation.trim()) {
      setFormError('Укажите текущее местоположение или определите его автоматически.');
      return;
    }
    if (validLines.length > 13) {
      setFormError('В MVP можно добавить не более 13 адресов.');
      return;
    }
    setFormError('');
    onSubmit(validLines);
  }

  return (
    <form className="route-form panel" onSubmit={submit} aria-busy={isOcrProcessing}>
      {isOcrProcessing && (
        <div className="ocr-loading-overlay" role="status" aria-live="polite">
          <span className="ocr-spinner" aria-hidden="true" />
          <strong>ИИ читает маршрутный лист... Пожалуйста, подождите</strong>
          <span>{recognitionStep}</span>
        </div>
      )}
      <label className="field-label" htmlFor="city">Город поиска</label>
      <div className="city-field">
        <input
          id="city"
          className="text-input city-input"
          placeholder="Например, Санкт-Петербург"
          value={city}
          autoComplete="off"
          onChange={(event) => {
            setCity(event.target.value);
            setCitySelection(null);
            setCitySearchError('');
            setFormError('');
            onInputChange();
          }}
          disabled={isBusy || isOcrProcessing}
          aria-autocomplete="list"
          aria-expanded={citySuggestions.length > 0}
          aria-controls="city-suggestions"
        />
        {citySuggestions.length > 0 && (
          <ul className="city-suggestions" id="city-suggestions" role="listbox">
            {citySuggestions.map((suggestion) => (
              <li key={suggestion.id}>
                <button
                  type="button"
                  role="option"
                  className="city-suggestion"
                  onClick={() => {
                    setCity(suggestion.label);
                    setCitySelection(suggestion);
                    setCitySuggestions([]);
                    setCitySearchError('');
                    setFormError('');
                    onInputChange();
                  }}
                >
                  {suggestion.label}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {citySelection && <p className="field-hint">Поиск адресов ограничен выбранным городом.</p>}
      {citySearchError && <p className="inline-error">{citySearchError}</p>}
      <label className="field-label history-label" htmlFor="route-history">История маршрутов</label>
      {history.length ? (
        <div className="route-history-controls">
          <select
            id="route-history"
            className="route-history-select"
            value={selectedHistoryKey}
            onChange={(event) => {
              const nextKey = event.target.value;
              setSelectedHistoryKey(nextKey);
              setRenamingHistory(false);
              setHistoryNameError('');
              setFormError('');
              const index = history.findIndex(
                (item, itemIndex) => getHistoryItemKey(item, itemIndex) === nextKey,
              );
              if (index >= 0) onSelectHistory(index);
            }}
            disabled={isBusy || isOcrProcessing}
          >
            <option value="">Выберите сохранённый маршрут</option>
            {history.map((item, index) => (
              <option value={getHistoryItemKey(item, index)} key={getHistoryItemKey(item, index)}>
                {getHistoryItemName(item)}{item.city ? ` · ${item.city}` : ''}
              </option>
            ))}
          </select>
          <div className="route-history-actions">
            <button
              className="button button-secondary"
              type="button"
              onClick={() => onRecalculateHistory(selectedHistoryIndex)}
              disabled={selectedHistoryIndex < 0 || isBusy || isOcrProcessing || buildCooldownSeconds > 0}
            >
              Пересчитать
            </button>
            <button
              className="button button-secondary"
              type="button"
              onClick={beginHistoryRename}
              disabled={selectedHistoryIndex < 0 || isBusy || isOcrProcessing}
            >
              Переименовать
            </button>
          </div>
          {renamingHistory && selectedHistoryIndex >= 0 && (
            <div className="history-rename">
              <input
                className="text-input"
                aria-label="Новое название маршрута"
                value={renameValue}
                onChange={(event) => {
                  setRenameValue(event.target.value);
                  setHistoryNameError('');
                }}
                maxLength={80}
                autoFocus
              />
              <button
                className="button button-primary"
                type="button"
                onClick={saveHistoryName}
                disabled={!renameValue.trim() || isBusy}
              >
                Сохранить
              </button>
              <button
                className="button button-secondary"
                type="button"
                onClick={() => {
                  setRenamingHistory(false);
                  setHistoryNameError('');
                }}
              >
                Отмена
              </button>
            </div>
          )}
          {historyNameError && <p className="inline-error">{historyNameError}</p>}
        </div>
      ) : (
        <p className="field-hint">Здесь появятся маршруты, которые вы успешно построите.</p>
      )}
      <label className="field-label" htmlFor="addresses">Адреса доставки <span>до 13 точек</span></label>
      <textarea
        id="addresses"
        className={`address-input ${errorLine !== null ? 'has-error' : ''}`}
        rows="5"
        placeholder={'г Кемерово ул Ленина д 82В\nг Кемерово пр-т Октябрьский д 15'}
        value={addresses}
        onChange={(event) => {
          setAddresses(event.target.value);
          setFormError('');
          onInputChange();
        }}
        disabled={isBusy || isOcrProcessing}
        aria-describedby={errorLine !== null ? 'address-error' : undefined}
      />
      <input
        ref={fileInputRef}
        className="visually-hidden"
        hidden
        type="file"
        accept="image/*"
        onChange={handleImageUpload}
        disabled={isBusy || isOcrProcessing}
      />
      <button
        className="button button-secondary upload-button"
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={isBusy || isOcrProcessing}
      >
        {isOcrProcessing ? 'Нейросеть читает фото...' : 'Загрузить фото'}
      </button>
      {isOcrProcessing && <p className="field-hint" aria-live="polite">{recognitionStep}</p>}
      {errorLine !== null && (
        <p className="inline-error" id="address-error">
          Строка {errorLine + 1}: {addressLines[errorLine]?.trim() || 'адрес'} — проверьте написание.
        </p>
      )}
      <label className="field-label start-label" htmlFor="start-location">Текущее местоположение <span>обязательно</span></label>
      <div className="location-row">
        <input
          id="start-location"
          className="text-input"
          placeholder="Координаты (широта, долгота) или адрес"
          value={startLocation}
          onChange={(event) => {
            setStartLocation(event.target.value);
            setFormError('');
            onInputChange();
          }}
          disabled={isBusy || isOcrProcessing}
        />
        <button className="button button-secondary location-button" type="button" onClick={onGeolocate} disabled={isBusy || isOcrProcessing || geolocating || geolocationCooldownSeconds > 0}>
          <span aria-hidden="true">⌖</span> {geolocating ? 'Определяем…' : geolocationCooldownSeconds > 0 ? `Подождите ${geolocationCooldownSeconds} с` : 'Определить геолокацию'}
        </button>
      </div>
      <label className="field-label end-label" htmlFor="end-location">Конечная точка <span>опционально</span></label>
      <p className="field-hint">Если не указана, маршрут завершится на последней точке.</p>
      <input
        id="end-location"
        className="text-input"
        placeholder="Координаты (широта, долгота) или адрес"
        value={endLocation}
        onChange={(event) => {
          setEndLocation(event.target.value);
          setFormError('');
          onInputChange();
        }}
        disabled={isBusy || isOcrProcessing}
      />
      <fieldset className="route-mode">
        <legend>Тип маршрута</legend>
        <label>
          <input
            type="radio"
            name="route-mode"
            value="fastest"
            checked={mode === 'fastest'}
            onChange={() => onModeChange('fastest')}
            disabled={isBusy || isOcrProcessing}
          />
          Самый быстрый (с пробками)
        </label>
        <label>
          <input
            type="radio"
            name="route-mode"
            value="shortest"
            checked={mode === 'shortest'}
            onChange={() => onModeChange('shortest')}
            disabled={isBusy || isOcrProcessing}
          />
          Самый короткий (по км)
        </label>
      </fieldset>
      <button
        className="button button-secondary clear-form-button"
        type="button"
        onClick={onClearForm}
        disabled={isBusy || isOcrProcessing}
      >
        Очистить форму
      </button>
      {formError && <p className="inline-error">{formError}</p>}

      {review && (
        <section className="review-box" aria-label="Подтверждение адресов">
          <h3>Уточните найденные адреса</h3>
          <p>Некоторые адреса распознаны неточно. Выберите правильный вариант перед построением маршрута.</p>
          {review.map((item) => item.candidates && (
            <label className="candidate-row" key={item.id}>
              <span>{item.label}</span>
              <select value={item.selectedId || ''} onChange={(event) => onChooseCandidate(item.id, event.target.value)}>
                <option value="" disabled>Выберите адрес</option>
                {item.candidates.map((candidate) => (
                  <option value={candidate.id} key={candidate.id}>{candidate.label}</option>
                ))}
              </select>
            </label>
          ))}
          <button
            className="button button-primary review-button"
            type="button"
            onClick={onConfirmReview}
            disabled={isBusy || isOcrProcessing || buildCooldownSeconds > 0 || review.some((item) => item.candidates && !item.selectedId)}
          >
            {isBusy ? 'Прокладываем маршрут…' : buildCooldownSeconds > 0 ? buildCooldownMessage : 'Подтвердить адреса и построить маршрут'}
          </button>
        </section>
      )}

      {!review && (
        <button className="button button-primary build-button" type="submit" disabled={isBusy || isOcrProcessing || buildCooldownSeconds > 0}>
          {isBusy ? 'Прокладываем маршрут…' : buildCooldownSeconds > 0 ? buildCooldownMessage : 'Построить маршрут'} <span aria-hidden="true">→</span>
        </button>
      )}
    </form>
  );
}
