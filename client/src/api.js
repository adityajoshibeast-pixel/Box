const BASE = "/api";

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    credentials: "include",
    headers: options.body instanceof FormData ? {} : { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) {
    let msg = "Something went wrong";
    try {
      msg = (await res.json()).error || msg;
    } catch {
      /* ignore */
    }
    const error = new Error(msg);
    error.status = res.status;
    throw error;
  }
  if (res.status === 204) return null;
  return res.json();
}

export const api = {
  // public
  getSections: (options) => request("/sections", options),
  getSection: (id) => request(`/sections/${id}`),
  getSubsections: (sectionId, options) => request(`/sections/${sectionId}/subsections`, options),
  getSubsection: (id) => request(`/subsections/${id}`),
  getItems: (subsectionId) => request(`/subsections/${subsectionId}/items`),
  getItem: (id) => request(`/items/${id}`),
  // { url, size }: the signed address of the file, for reading it in ranges.
  getItemViewUrl: (id) => request(`/items/${id}/view-url`, { cache: "no-store" }),
  subscribe: (email, website = "") =>
    request("/subscribe", { method: "POST", body: JSON.stringify({ email, website }) }),
  unsubscribe: (token) =>
    request("/unsubscribe", { method: "POST", body: JSON.stringify({ token }) }),
  askUs: ({ name, email, message, website = "" }) =>
    request("/ask-us", {
      method: "POST",
      body: JSON.stringify({ name, email, message, website }),
    }),

  // visitor account
  getAccount: () => request("/auth/me", { cache: "no-store" }),
  signInWithGoogle: (credential) =>
    request("/auth/google", { method: "POST", body: JSON.stringify({ credential }) }),
  startEmailSignIn: (name, email) =>
    request("/auth/email/start", { method: "POST", body: JSON.stringify({ name, email }) }),
  finishEmailSignIn: (email, code) =>
    request("/auth/email/verify", { method: "POST", body: JSON.stringify({ email, code }) }),
  signOut: () => request("/auth/logout", { method: "POST" }),

  // admin auth
  login: (password) => request("/admin/login", { method: "POST", body: JSON.stringify({ password }) }),
  logout: () => request("/admin/logout", { method: "POST" }),
  checkAuth: () => request("/admin/check"),

  // admin sections
  createSection: (title) => request("/admin/sections", { method: "POST", body: JSON.stringify({ title }) }),
  updateSection: (id, title) => request(`/admin/sections/${id}`, { method: "PUT", body: JSON.stringify({ title }) }),
  deleteSection: (id) => request(`/admin/sections/${id}`, { method: "DELETE" }),
  reorderSection: (id, direction) =>
    request(`/admin/sections/${id}/reorder`, { method: "POST", body: JSON.stringify({ direction }) }),

  // admin subsections
  createSubsection: (sectionId, title) =>
    request(`/admin/sections/${sectionId}/subsections`, { method: "POST", body: JSON.stringify({ title }) }),
  updateSubsection: (id, title) =>
    request(`/admin/subsections/${id}`, { method: "PUT", body: JSON.stringify({ title }) }),
  deleteSubsection: (id) => request(`/admin/subsections/${id}`, { method: "DELETE" }),
  reorderSubsection: (id, direction) =>
    request(`/admin/subsections/${id}/reorder`, { method: "POST", body: JSON.stringify({ direction }) }),

  // admin items
  getAdminItems: (subsectionId) => request(`/admin/subsections/${subsectionId}/items`),
  createItem: (subsectionId, fields) =>
    request(`/admin/subsections/${subsectionId}/items`, { method: "POST", body: JSON.stringify(fields) }),
  updateItem: (id, fields) => request(`/admin/items/${id}`, { method: "PUT", body: JSON.stringify(fields) }),
  setItemVisibility: (id, visibility) =>
    request(`/admin/items/${id}/visibility`, {
      method: "PUT",
      body: JSON.stringify({ visibility }),
    }),
  getScheduledItems: () => request("/admin/scheduled-items", { cache: "no-store" }),
  getAdminItemPreviewUrl: (id) => `/api/admin/items/${id}/open`,
  scheduleItem: (id, schedule) =>
    request(`/admin/items/${id}/schedule`, {
      method: "PUT",
      body: JSON.stringify(
        schedule === null || typeof schedule === "number"
          ? { days: schedule }
          : schedule
      ),
    }),
  deleteItem: (id) => request(`/admin/items/${id}`, { method: "DELETE" }),
  reorderItem: (id, direction) =>
    request(`/admin/items/${id}/reorder`, { method: "POST", body: JSON.stringify({ direction }) }),
  // Private storage (browser PUTs directly to the selected provider).
  getStorageUsage: () => request("/admin/storage/usage", { cache: "no-store" }),
  getStorageUploadUrl: (storage, filename, contentType) =>
    request("/admin/storage/presign", { method: "POST", body: JSON.stringify({ storage, filename, contentType }) }),

  // { downloadUrl }: needs a signed-in visitor (401 otherwise)
  startDownload: (id) => request(`/items/${id}/download`, { method: "POST" }),
};
