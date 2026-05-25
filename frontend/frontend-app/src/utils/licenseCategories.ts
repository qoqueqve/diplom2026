export const LICENSE_OPTIONS = [
  { id: 'B', label: 'B — до 3,5 т' },
  { id: 'C1', label: 'C1 — 3,5–7,5 т' },
  { id: 'C1E', label: 'C1E — C1 + причіп' },
  { id: 'C', label: 'C — вантажівка >3,5 т' },
  { id: 'CE', label: 'CE — тягач + причіп' },
] as const;

export type LicenseCategoryId = (typeof LICENSE_OPTIONS)[number]['id'];

export function formatLicenseCategories(cats: string[] | null | undefined): string {
  if (!cats?.length) return '—';
  return cats
    .map((c) => LICENSE_OPTIONS.find((o) => o.id === c)?.label || c)
    .join(', ');
}
