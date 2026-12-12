export const MAX_SIGNATURE_SOURCE_BYTES = 1_500_000;
export const MAX_SIGNATURE_PROCESSED_BYTES = 600_000;

const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/;

export function validateSignatureImageData(
  value: unknown,
  maxBytes: number,
  allowedMimeTypes: readonly string[],
): { mimeType: string; bytes: number } | null {
  if (typeof value !== "string") return null;
  const match = value.match(IMAGE_DATA_URL);
  if (!match || !allowedMimeTypes.includes(match[1])) return null;
  const padding = match[2].endsWith("==") ? 2 : match[2].endsWith("=") ? 1 : 0;
  const bytes = Math.floor((match[2].length * 3) / 4) - padding;
  if (bytes <= 0 || bytes > maxBytes) return null;
  return { mimeType: match[1], bytes };
}
