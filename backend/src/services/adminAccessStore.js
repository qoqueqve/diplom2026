/** Ожидание/одобрение входа админа в компанию (дублирует socket для надёжности). */
const store = new Map();

function uid(adminId) {
  const n = Number(adminId);
  return Number.isFinite(n) ? n : null;
}

function setPending(adminId, companyId) {
  const id = uid(adminId);
  if (id == null) return;
  store.set(id, {
    companyId: Number(companyId),
    approved: false,
    updatedAt: Date.now(),
  });
}

function setApproved(adminId, companyId) {
  const id = uid(adminId);
  if (id == null) return;
  store.set(id, {
    companyId: Number(companyId),
    approved: true,
    updatedAt: Date.now(),
  });
}

function setDenied(adminId) {
  const id = uid(adminId);
  if (id == null) return;
  const prev = store.get(id);
  if (prev) {
    store.set(id, { ...prev, approved: false, denied: true, updatedAt: Date.now() });
  }
}

function getStatus(adminId) {
  const id = uid(adminId);
  if (id == null) return null;
  return store.get(id) || null;
}

function clear(adminId) {
  const id = uid(adminId);
  if (id != null) store.delete(id);
}

module.exports = {
  setPending,
  setApproved,
  setDenied,
  getStatus,
  clear,
};
