/**
 * @file encoding.ts
 * @description Encodes GitHub blob bytes without requiring Node or browser globals.
 * @author Gurkirat Singh
 * @license MIT
 */

const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function encodeBytes(bytes: Uint8Array): string {
  const chunks: string[] = [];
  let chunk = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const packed =
      (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    chunk +=
      alphabet[packed >> 18] +
      alphabet[(packed >> 12) & 63] +
      (i + 1 < bytes.length ? alphabet[(packed >> 6) & 63] : "=") +
      (i + 2 < bytes.length ? alphabet[packed & 63] : "=");
    if (chunk.length >= 8192) {
      chunks.push(chunk);
      chunk = "";
    }
  }
  chunks.push(chunk);
  return chunks.join("");
}

export function decodeBytes(value: string): Uint8Array {
  if (value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value))
    throw new Error("Invalid base64.");
  const bytes = new Uint8Array(
    (value.length / 4) * 3 -
      (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0),
  );
  for (let i = 0, out = 0; i < value.length; i += 4) {
    const packed =
      (alphabet.indexOf(value[i]) << 18) |
      (alphabet.indexOf(value[i + 1]) << 12) |
      (Math.max(0, alphabet.indexOf(value[i + 2])) << 6) |
      Math.max(0, alphabet.indexOf(value[i + 3]));
    if (out < bytes.length) bytes[out++] = packed >> 16;
    if (out < bytes.length) bytes[out++] = packed >> 8;
    if (out < bytes.length) bytes[out++] = packed;
  }
  return bytes;
}

export const encodeText = (value: string) =>
  encodeBytes(new TextEncoder().encode(value));
export function decodeText(value: string) {
  const bytes = decodeBytes(value);
  if (typeof TextDecoder !== "undefined")
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const escaped = Array.from(
    bytes,
    (byte) => `%${byte.toString(16).padStart(2, "0")}`,
  ).join("");
  return decodeURIComponent(escaped);
}
