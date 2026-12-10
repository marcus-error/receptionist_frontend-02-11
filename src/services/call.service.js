import api from "./api.js";

const BASE = "/calls";

export const callService = {
  getAll: (orgId) => api.get(BASE, { params: orgId ? { organization_id: orgId } : {} }).then((res) => res.data),
  getLatest: (type, orgId) => {
    const params = {};
    if (type) params.call_type = type;
    if (orgId) params.organization_id = orgId;
    return api.get(`${BASE}/latest`, { params }).then((res) => res.data);
  },
  getActive: (type, orgId) => {
    const params = {};
    if (type) params.call_type = type;
    if (orgId) params.organization_id = orgId;
    return api.get(`${BASE}/active`, { params }).then((res) => res.data);
  },
  saveNote: (callId, note, orgId) =>
    api.post(`${BASE}/${callId}/note`, { note }, { params: orgId ? { organization_id: orgId } : {} }).then((res) => res.data),
  toggleHold: (callId, orgId) =>
    api.post(`${BASE}/${callId}/hold`, {}, { params: orgId ? { organization_id: orgId } : {} }).then((res) => res.data),
  toggleMute: (callId, orgId) =>
    api.post(`${BASE}/${callId}/mute`, {}, { params: orgId ? { organization_id: orgId } : {} }).then((res) => res.data),
  create: (payload) => api.post(BASE, payload).then((res) => res.data)
};

export default callService;
