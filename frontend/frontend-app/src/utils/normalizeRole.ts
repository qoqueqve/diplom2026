export function normalizeRole(role: string | null | undefined): string {
  return String(role || '').trim().toUpperCase();
}
