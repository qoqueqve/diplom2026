export type FuelBrandOption = {
  id: string;
  label: string;
};

export const FUEL_BRAND_OPTIONS: FuelBrandOption[] = [
  { id: 'ukrnafta', label: 'Укрнафта' },
  { id: 'okko', label: 'OKKO' },
  { id: 'wog', label: 'WOG' },
  { id: 'brsm', label: 'БРСМ-Нафта' },
  { id: 'upg', label: 'UPG' },
  { id: 'klo', label: 'KLO' },
  { id: 'socar', label: 'SOCAR' },
  { id: 'parallel', label: 'Parallel' },
  { id: 'amic', label: 'AMIC Energy' },
  { id: 'shell', label: 'Shell' },
  { id: 'ovis', label: 'Ovis' },
  { id: 'avias', label: 'Avias / ANP' },
  { id: 'motto', label: 'Motto' },
  { id: 'avantage7', label: 'Avantage 7' },
  { id: 'vst', label: 'VST' },
  { id: 'marshall', label: 'Marshall' },
  { id: 'factor', label: 'Factor' },
  { id: 'bvs', label: 'BVS' },
  { id: 'neon', label: 'Neon' },
  { id: 'energy_plus', label: 'Energy+' },
];

export const DEFAULT_FUEL_BRAND_IDS = FUEL_BRAND_OPTIONS.map((b) => b.id);

export function normalizeFuelBrandIds(input: string[] | undefined | null): string[] {
  if (!Array.isArray(input) || input.length === 0) return [...DEFAULT_FUEL_BRAND_IDS];
  const allowed = new Set(DEFAULT_FUEL_BRAND_IDS);
  const out: string[] = [];
  for (const raw of input) {
    const id = String(raw || '').trim();
    if (id && allowed.has(id) && !out.includes(id)) out.push(id);
  }
  return out.length > 0 ? out : [...DEFAULT_FUEL_BRAND_IDS];
}
