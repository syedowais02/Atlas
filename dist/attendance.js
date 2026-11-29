const remoteLabel = /^(?:(?:fully|entirely|100%)\s+)?(?:online|virtual|remote)(?:[- ]only)?(?:\s+(?:event|conference|summit|meetup|workshop|program(?:me)?|only))?[.!]?$/i;

export function isRemoteLabel(value) {
  return remoteLabel.test(String(value ?? '').trim());
}

export function isOnlineOnly(row) {
  if (isRemoteLabel(row.place) || isRemoteLabel(row.format)) return true;
  if (/\b(?:online[- ]only|virtual[- ]only|fully virtual|fully online|webinar)\b/i.test(row.event)) return true;
  if (/\b(?:virtual|online)\s+(?:conference|summit|meetup)\b/i.test(row.event) &&
      !/\b(?:hybrid|in[- ]person)\b/i.test([row.format,row.place,row.event].join(' '))) return true;
  if (row.region !== 'online') return false;
  return !/\b(?:hybrid|in[- ]person)\b/i.test([row.place,row.format].join(' ')) &&
    (!row.place || /^(?:online|remote|virtual)\b/i.test(row.place));
}

export function directorySnapshot(data) {
  return {...data, opportunities: data.opportunities.filter(row => !isOnlineOnly(row))};
}
