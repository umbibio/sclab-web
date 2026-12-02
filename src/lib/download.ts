// Save text as a file through the browser (no server round trip).
export function saveText(filename: string, text: string, mime = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "pbmc.h5ad" -> "pbmc" (base name for exported files). */
export const baseName = (name: string | undefined) => (name ?? 'dataset').replace(/\.(h5ad|h5|zarr)$/i, '') || 'dataset';
