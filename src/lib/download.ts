// Save text or bytes as a file through the browser (no server round trip).
export function saveBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function saveText(filename: string, text: string, mime = 'text/plain') {
  saveBlob(filename, new Blob([text], { type: `${mime};charset=utf-8` }));
}

export function saveBytes(filename: string, bytes: Uint8Array, mime = 'application/octet-stream') {
  saveBlob(filename, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }));
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** "pbmc.h5ad" -> "pbmc" (base name for exported files). */
export const baseName = (name: string | undefined) => (name ?? 'dataset').replace(/\.(h5ad|h5|zarr)$/i, '') || 'dataset';
