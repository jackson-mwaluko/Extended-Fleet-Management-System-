import { baseURL, getAccessToken, getActingCompany, requestRefresh, setAccessToken } from '../api/client.js';

export function importAuthHeaders(extra = {}) {
  const headers = { Accept: 'application/x-ndjson, application/json', ...extra };
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const acting = getActingCompany();
  if (acting && acting !== 'ALL') headers['X-Acting-Company'] = acting;
  return headers;
}

/** Multipart upload with NDJSON progress when the API supports it. */
export async function postImportMultipart(url, file, { onProgress, excludeRows, formFields = {}, retried = false } = {}) {
  const fd = new FormData();
  fd.append('file', file);
  Object.entries(formFields).forEach(([key, val]) => {
    if (val != null) fd.append(key, String(val));
  });
  if (excludeRows?.length) fd.append('excludeRows', JSON.stringify(excludeRows));

  const res = await fetch(`${baseURL}${url}`, {
    method: 'POST',
    body: fd,
    headers: importAuthHeaders(),
    credentials: 'include',
  });

  if (res.status === 401 && !retried) {
    const newToken = await requestRefresh();
    setAccessToken(newToken);
    return postImportMultipart(url, file, { onProgress, excludeRows, retried: true });
  }
  if (!res.ok) {
    let message = `Import failed (${res.status})`;
    try { const body = await res.json(); message = body?.message || message; } catch { /* not JSON */ }
    throw new Error(message);
  }

  let finalData = null;
  let finalError = null;
  const applyLine = (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.type === 'start' || msg.type === 'progress') {
      onProgress?.({
        processed: msg.processed || 0,
        total: msg.total || 0,
        phase: msg.phase,
      });
    } else if (msg.type === 'done') finalData = msg.data;
    else if (msg.type === 'error') finalError = msg.message || 'Import failed';
    else if (msg.success !== undefined) finalData = msg.data;
  };

  if (res.body?.getReader) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        applyLine(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 1);
      }
    }
    applyLine(buffer);
  } else {
    applyLine(await res.text());
  }

  if (finalError) throw new Error(finalError);
  return finalData;
}
