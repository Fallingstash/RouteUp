export function formatHistoryTimestamp(timestamp) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function getHistoryItemName(item) {
  const customName = typeof item?.name === 'string' ? item.name.trim() : '';
  if (customName) return customName;

  if (Number.isFinite(item?.timestamp)) {
    const timestampName = formatHistoryTimestamp(item.timestamp);
    if (timestampName) return timestampName;
  }

  const legacyTitle = typeof item?.title === 'string' ? item.title.trim() : '';
  const firstAddress = typeof item?.addresses === 'string'
    ? item.addresses.split(/\r?\n/).find((line) => line.trim())?.trim()
    : '';
  return legacyTitle || firstAddress || 'Маршрут без названия';
}

export function getHistoryItemKey(item, index) {
  if (typeof item?.historyId === 'string' && item.historyId) return item.historyId;
  if (Number.isFinite(item?.timestamp)) return `timestamp-${item.timestamp}`;
  return `legacy-${index}-${item?.addresses || ''}-${item?.startLocation || ''}`;
}
