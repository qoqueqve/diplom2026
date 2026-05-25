/** Категории прав (укр./EU), доступные в системе */
const LICENSE_CATEGORY_IDS = ['B', 'C1', 'C1E', 'C', 'CE'];

const LICENSE_LABELS = {
  B: 'B — до 3,5 т',
  C1: 'C1 — 3,5–7,5 т',
  C1E: 'C1E — C1 + причіп',
  C: 'C — вантажівка >3,5 т',
  CE: 'CE — тягач + причіп',
};

/** Кто может управлять ТС, для которого нужна категория required */
const ALLOWED_TO_DRIVE = {
  B: new Set(['B', 'C1', 'C1E', 'C', 'CE']),
  C1: new Set(['C1', 'C1E', 'C', 'CE']),
  C1E: new Set(['C1E', 'CE']),
  C: new Set(['C', 'CE']),
  CE: new Set(['CE']),
};

function normalizeLicenseList(raw) {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : String(raw).split(/[,;\s]+/);
  return [...new Set(arr.map((c) => String(c).trim().toUpperCase()).filter((c) => LICENSE_CATEGORY_IDS.includes(c)))];
}

function driverMeetsLicense(driverCategories, required) {
  if (!required) return true;
  const allowed = ALLOWED_TO_DRIVE[required];
  if (!allowed) return true;
  const cats = normalizeLicenseList(driverCategories);
  return cats.some((c) => allowed.has(c));
}

/**
 * Минимальная категория прав для ТС по vehicle_category и грузоподъёмности (кг).
 */
function requiredLicenseForVehicle(vehicle) {
  if (!vehicle) return null;
  const cat = String(vehicle.vehicle_category || vehicle.type || '').trim().toUpperCase();
  const payload = Number(vehicle.payload_kg ?? vehicle.capacity_weight);
  const payloadKg = Number.isFinite(payload) ? payload : null;

  if (cat.startsWith('TRACTOR_')) return 'CE';
  if (cat === 'RIGID_TRUCK') return 'C';

  if (cat === 'VAN') {
    if (payloadKg != null && payloadKg <= 3500) return 'B';
    if (payloadKg != null && payloadKg <= 7500) return 'C1';
    return 'C';
  }

  if (cat === 'OTHER') {
    if (payloadKg != null && payloadKg <= 3500) return 'B';
    if (payloadKg != null && payloadKg <= 7500) return 'C1';
    return 'C';
  }

  if (payloadKg != null && payloadKg <= 3500) return 'B';
  if (payloadKg != null && payloadKg <= 7500) return 'C1';
  return 'C';
}

module.exports = {
  LICENSE_CATEGORY_IDS,
  LICENSE_LABELS,
  normalizeLicenseList,
  driverMeetsLicense,
  requiredLicenseForVehicle,
};
