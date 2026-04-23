/**
 * Lightweight API client for the new JSX pages.
 * Calls go to /api/* which Vite proxies to http://localhost:3000.
 */

async function request(method, path, body, signal) {
  const opts = { method, signal, headers: {} };
  if (body) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); msg = j.error ?? j.message ?? msg; } catch {}
    const err = new Error(msg);
    err.statusCode = res.status;
    throw err;
  }
  return res.json();
}

export const api = {
  /** POST /api/pipeline/ingest — accepts multipart/form-data with actual file */
  ingestFile: (params, signal) => {
    const form = new FormData();
    // Support single or dual file upload
    if (params.ledgerFile) form.append('ledgerFile', params.ledgerFile);
    if (params.bankFile) form.append('bankFile', params.bankFile);
    // Legacy single-file fields
    if (params.file) form.append('file', params.file);
    form.append('fileName', params.fileName ?? (params.ledgerFile?.name ?? ''));
    form.append('fileSize', String(params.fileSize ?? (params.ledgerFile?.size ?? 0)));
    form.append('sourceIdentifier', params.sourceIdentifier ?? 'ledger');
    if (params.ingestionId) form.append('ingestionId', params.ingestionId);
    return fetch('/api/pipeline/ingest', { method: 'POST', body: form, signal })
      .then(async res => {
        if (!res.ok) {
          let msg = `HTTP ${res.status}`;
          try { const j = await res.json(); msg = j.error ?? j.message ?? msg; } catch {}
          const err = new Error(msg); err.statusCode = res.status; throw err;
        }
        return res.json();
      });
  },

  /** GET /api/dashboard/stats */
  getDashboardStats: (signal) =>
    request('GET', '/api/dashboard/stats', null, signal),

  /** GET /api/pipeline/:id/status */
  getStatus: (ingestionId, signal) =>
    request('GET', `/api/pipeline/${ingestionId}/status`, null, signal),

  /** GET /api/pipeline/:id/step/:n */
  getStepDetail: (ingestionId, stepNumber, signal) =>
    request('GET', `/api/pipeline/${ingestionId}/step/${stepNumber}`, null, signal),

  /** GET /api/pipeline/:id/hitl/:n */
  getHITLPayload: (ingestionId, stepNumber, signal) =>
    request('GET', `/api/pipeline/${ingestionId}/hitl/${stepNumber}`, null, signal),

  /** POST /api/pipeline/:id/hitl/:n/resolve */
  resolveHITL: (ingestionId, stepNumber, body, signal) =>
    request('POST', `/api/pipeline/${ingestionId}/hitl/${stepNumber}/resolve`, body, signal),

  /** GET /api/pipeline/:id/draft */
  getDraft: (ingestionId, signal) =>
    request('GET', `/api/pipeline/${ingestionId}/draft`, null, signal),

  /** GET /api/pipeline/:id/audit */
  getAuditTrail: (ingestionId, signal) =>
    request('GET', `/api/pipeline/${ingestionId}/audit`, null, signal),

  /** POST /api/pipeline/:id/abandon */
  abandonPipeline: (ingestionId, reason, signal) =>
    request('POST', `/api/pipeline/${ingestionId}/abandon`, { reason }, signal),

  /** POST /api/pipeline/:id/amend/:step */
  amendStep: (ingestionId, stepNumber, reason, signal) =>
    request('POST', `/api/pipeline/${ingestionId}/amend/${stepNumber}`, { reason }, signal),

  /** GET /api/pipeline/:id/data */
  getData: (ingestionId, side, view, page, signal) =>
    request('GET', `/api/pipeline/${ingestionId}/data?side=${side}&view=${view}&page=${page ?? 0}`, null, signal),

  /** POST /api/pipeline/:id/transform/interpret */
  interpretTransform: (ingestionId, instruction, signal) =>
    request('POST', `/api/pipeline/${ingestionId}/transform/interpret`, { instruction }, signal),

  /** POST /api/pipeline/:id/transform/confirm */
  confirmTransform: (ingestionId, rules, signal) =>
    request('POST', `/api/pipeline/${ingestionId}/transform/confirm`, { rules }, signal),
};
