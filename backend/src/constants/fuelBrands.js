/** Украинские сети АЗС: id для API/UI, aliases — подстроки в name/vicinity Google Places. */
const FUEL_BRANDS = [
  { id: 'ukrnafta', label: 'Укрнафта', aliases: ['укрнафт', 'ukrnaft'] },
  { id: 'okko', label: 'OKKO', aliases: ['okko'] },
  { id: 'wog', label: 'WOG', aliases: ['wog'] },
  { id: 'brsm', label: 'БРСМ-Нафта', aliases: ['брсм-нафта', 'brsm-nafta', 'брсм', 'brsm'] },
  { id: 'upg', label: 'UPG', aliases: ['upg'] },
  { id: 'klo', label: 'KLO', aliases: ['klo'] },
  { id: 'socar', label: 'SOCAR', aliases: ['socar'] },
  { id: 'parallel', label: 'Parallel', aliases: ['parallel'] },
  { id: 'amic', label: 'AMIC Energy', aliases: ['amic energy', 'amic'] },
  { id: 'shell', label: 'Shell', aliases: ['shell'] },
  { id: 'ovis', label: 'Ovis', aliases: ['ovis'] },
  { id: 'avias', label: 'Avias / ANP', aliases: ['avias', 'anp'] },
  { id: 'motto', label: 'Motto', aliases: ['motto'] },
  { id: 'avantage7', label: 'Avantage 7', aliases: ['avantage 7', 'avantage7', 'avantage'] },
  { id: 'vst', label: 'VST', aliases: ['vst'] },
  { id: 'marshall', label: 'Marshall', aliases: ['marshall'] },
  { id: 'factor', label: 'Factor', aliases: ['factor'] },
  { id: 'bvs', label: 'BVS', aliases: ['bvs'] },
  { id: 'neon', label: 'Neon', aliases: ['neon'] },
  { id: 'energy_plus', label: 'Energy+', aliases: ['energy+', 'energy plus'] },
];

const DEFAULT_FUEL_BRAND_IDS = FUEL_BRANDS.map((b) => b.id);

const BRAND_BY_ID = new Map(FUEL_BRANDS.map((b) => [b.id, b]));

function normalizeSearchText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\+/g, ' plus ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** @param {string[]|undefined|null} input */
function normalizeAllowedBrandIds(input) {
  if (!Array.isArray(input) || input.length === 0) {
    return [...DEFAULT_FUEL_BRAND_IDS];
  }
  const allowed = new Set(DEFAULT_FUEL_BRAND_IDS);
  const out = [];
  for (const raw of input) {
    const id = String(raw || '').trim();
    if (id && allowed.has(id) && !out.includes(id)) out.push(id);
  }
  return out.length > 0 ? out : [...DEFAULT_FUEL_BRAND_IDS];
}

/**
 * @param {{ name?: string, vicinity?: string }} station
 * @param {string[]} allowedBrandIds
 */
function stationMatchesAllowedBrands(station, allowedBrandIds) {
  const ids = normalizeAllowedBrandIds(allowedBrandIds);
  const hay = `${normalizeSearchText(station?.name)} ${normalizeSearchText(station?.vicinity)}`;
  for (const id of ids) {
    const brand = BRAND_BY_ID.get(id);
    if (!brand) continue;
    for (const alias of brand.aliases) {
      const a = normalizeSearchText(alias);
      if (a.length >= 2 && hay.includes(a)) return true;
    }
  }
  return false;
}

function filterStationsByBrands(stations, allowedBrandIds) {
  if (!Array.isArray(stations)) return [];
  return stations.filter((s) => stationMatchesAllowedBrands(s, allowedBrandIds));
}

module.exports = {
  FUEL_BRANDS,
  DEFAULT_FUEL_BRAND_IDS,
  normalizeAllowedBrandIds,
  stationMatchesAllowedBrands,
  filterStationsByBrands,
};
