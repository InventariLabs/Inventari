let lastUrl: string | null = null;

/**
 * Hands a Blob to the browser as a file with this name.
 *
 * The file's address stays good until the next file is saved: Safari on a phone
 * asks first and reads the file only once the person agrees, so an address
 * withdrawn right after the press leaves it with nothing to save.
 */
export const downloadBlob = (blob: Blob, filename: string): void => {
  if (lastUrl) window.URL.revokeObjectURL(lastUrl);
  lastUrl = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = lastUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
};
