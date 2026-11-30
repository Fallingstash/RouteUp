import { useState } from 'react';

export default function AddressForm({
  addresses,
  setAddresses,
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
  geolocationCooldownSeconds,
  review,
  onConfirmReview,
  onChooseCandidate,
  onInputChange,
}) {
  const [formError, setFormError] = useState('');
  const addressLines = addresses.split('\n');

  function submit(event) {
    event.preventDefault();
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
    <form className="route-form panel" onSubmit={submit}>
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
        disabled={isBusy}
        aria-describedby={errorLine !== null ? 'address-error' : undefined}
      />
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
          placeholder="Адрес или долгота, широта"
          value={startLocation}
          onChange={(event) => {
            setStartLocation(event.target.value);
            setFormError('');
            onInputChange();
          }}
          disabled={isBusy}
        />
        <button className="button button-secondary location-button" type="button" onClick={onGeolocate} disabled={isBusy || geolocating || geolocationCooldownSeconds > 0}>
          <span aria-hidden="true">⌖</span> {geolocating ? 'Определяем…' : geolocationCooldownSeconds > 0 ? `Подождите ${geolocationCooldownSeconds} с` : 'Определить геолокацию'}
        </button>
      </div>
      <label className="field-label end-label" htmlFor="end-location">Конечная точка <span>опционально</span></label>
      <p className="field-hint">Если не указана, маршрут завершится на последней точке.</p>
      <input
        id="end-location"
        className="text-input"
        placeholder="Адрес или координаты, либо оставьте пустым"
        value={endLocation}
        onChange={(event) => {
          setEndLocation(event.target.value);
          setFormError('');
          onInputChange();
        }}
        disabled={isBusy}
      />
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
            disabled={isBusy || buildCooldownSeconds > 0 || review.some((item) => item.candidates && !item.selectedId)}
          >
            {isBusy ? 'Прокладываем маршрут…' : buildCooldownSeconds > 0 ? `Подождите ${buildCooldownSeconds} с` : 'Подтвердить адреса и построить маршрут'}
          </button>
        </section>
      )}

      {!review && (
        <button className="button button-primary build-button" type="submit" disabled={isBusy || buildCooldownSeconds > 0}>
          {isBusy ? 'Прокладываем маршрут…' : buildCooldownSeconds > 0 ? `Подождите ${buildCooldownSeconds} с` : 'Построить маршрут'} <span aria-hidden="true">→</span>
        </button>
      )}
    </form>
  );
}
