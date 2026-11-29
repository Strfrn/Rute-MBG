export const PLACES = [
  { id: 0, name: 'SPPG Cinere 2 Depok', short: 'SPPG', lat: -6.318258752645782, lng: 106.7975535594394 },
  { id: 1, name: 'SD Keluarga Widuri', short: 'Widuri', lat: -6.3043, lng: 106.7882 },
  { id: 2, name: 'SDN Pondok Labu 16 Pagi', short: 'PL 16', lat: -6.3045, lng: 106.7929 },
  { id: 3, name: 'SDN Pondok Labu 03', short: 'PL 03', lat: -6.3052, lng: 106.7908 },
  { id: 4, name: 'SDN Pondok Labu 02 Pagi', short: 'PL 02', lat: -6.3081, lng: 106.7955 },
  { id: 5, name: 'SD Islam Al-Izhar Pondok Labu', short: 'Al-Izhar', lat: -6.3101, lng: 106.7923 },
  { id: 6, name: 'SMP Negeri 85 Jakarta', short: 'SMPN 85', lat: -6.3126, lng: 106.7952 },
  { id: 7, name: 'SMA Negeri 34 Jakarta', short: 'SMAN 34', lat: -6.3134, lng: 106.7949 },
  { id: 8, name: 'SMK Negeri 41 Jakarta', short: 'SMKN 41', lat: -6.3138, lng: 106.8025 },
  { id: 9, name: 'SDN 12 Pondok Labu', short: 'SDN 12', lat: -6.3141, lng: 106.8047 },
  { id: 10, name: 'SD Negeri Cinere 1', short: 'Cinere 1', lat: -6.3363, lng: 106.7820 },
];

export function haversine(a, b) {
  const R = 6371000;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function buildDistanceMatrix(places) {
  const n = places.length;
  const matrix = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = haversine(places[i], places[j]);
      matrix[i][j] = d;
      matrix[j][i] = d;
    }
  }
  return matrix;
}

export function projectPoints(places, width, height, padding = 52) {
  if (!places.length) return [];
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const p of places) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }

  const meanLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const lngScale = Math.cos(meanLatRad) || 1;
  const spanX = (maxLng - minLng) * lngScale || 1e-4;
  const spanY = maxLat - minLat || 1e-4;

  const usableW = Math.max(1, width - padding * 2);
  const usableH = Math.max(1, height - padding * 2);
  const scale = Math.min(usableW / spanX, usableH / spanY);

  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;

  return places.map((p, index) => ({
    index,
    id: p.id,
    name: p.name,
    short: p.short,
    x: offsetX + (p.lng - minLng) * lngScale * scale,
    y: offsetY + (maxLat - p.lat) * scale,
  }));
}
