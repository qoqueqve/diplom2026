function distanceKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(Number(b.lat) - Number(a.lat));
  const dLng = toRad(Number(b.lng) - Number(a.lng));
  const lat1 = toRad(Number(a.lat));
  const lat2 = toRad(Number(b.lat));
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Фиксируем точки [0..startIndex] включительно, остальные упорядочиваем жадно (nearest neighbor).
 * @param {object[]} points — объекты с lat, lng и любыми другими полями
 * @param {number} [startIndex=0] — последний «закреплённый» индекс; оптимизируется хвост
 */
function nearestNeighborTail(points, startIndex = 0) {
  if (!Array.isArray(points) || points.length === 0) {
    return [];
  }
  const idx = Math.min(Math.max(0, startIndex), points.length - 1);
  const head = points.slice(0, idx + 1);
  const tail = points.slice(idx + 1);
  if (tail.length === 0) {
    return [...head];
  }
  let pivot = {
    lat: Number(head[head.length - 1].lat),
    lng: Number(head[head.length - 1].lng),
  };
  const unvisited = [...tail];
  const orderedTail = [];
  while (unvisited.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < unvisited.length; i += 1) {
      const d = distanceKm(pivot, unvisited[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const [next] = unvisited.splice(bestIdx, 1);
    orderedTail.push(next);
    pivot = { lat: Number(next.lat), lng: Number(next.lng) };
  }
  return [...head, ...orderedTail];
}

function haversineRouteLengthKm(orderedPoints) {
  if (orderedPoints.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < orderedPoints.length; i += 1) {
    sum += distanceKm(orderedPoints[i - 1], orderedPoints[i]);
  }
  return sum;
}

module.exports = {
  nearestNeighborTail,
  haversineRouteLengthKm,
  distanceKm,
};
