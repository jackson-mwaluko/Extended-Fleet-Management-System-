export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function blobErrorMessage(error, fallback = 'Could not download the file') {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed = JSON.parse(text);
      return parsed?.message || parsed?.error || fallback;
    } catch {
      try {
        const text = await data.text();
        if (text?.trim()) return text.slice(0, 300);
      } catch { /* ignore */ }
    }
  }
  return error?.response?.data?.message || error?.message || fallback;
}
