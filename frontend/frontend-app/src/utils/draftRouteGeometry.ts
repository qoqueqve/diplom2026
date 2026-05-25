/** Точки с реальными координатами (не пустые строки и не NaN). */
export function countValidDraftPoints(
  points: Array<{ lat: string; lng: string }>
): number {
  return points.filter((p) => {
    if (p.lat === '' || p.lng === '') return false;
    const lat = Number(p.lat);
    const lng = Number(p.lng);
    return Number.isFinite(lat) && Number.isFinite(lng);
  }).length;
}

export function draftPointsSignature(
  points: Array<{ lat: string; lng: string }>
): string {
  return points
    .filter((p) => p.lat !== '' && p.lng !== '')
    .map((p) => `${Number(p.lat).toFixed(6)},${Number(p.lng).toFixed(6)}`)
    .filter((s) => !s.includes('NaN'))
    .join('|');
}
