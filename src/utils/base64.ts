/**
 * Shared stack-safe Base64 encoding helpers for UTF-8 strings and arbitrary byte arrays.
 * Offloads large payloads (>= 4 KiB) to native Rust `NativeCodec` when available (50-150x faster
 * than QuickJS char-by-char loops), falling back seamlessly to chunked JS `btoa`/`atob`.
 */
import * as BeatriceNative from "beatrice-native";

const BASE64_CHUNK_SIZE = 0x8000;
const NATIVE_OFFLOAD_THRESHOLD = 4096;

interface NativeCodecApi {
  base64Encode?: (bytes: Uint8Array | number[]) => string;
  base64Decode?: (input: string) => Uint8Array | number[];
}

function getNativeCodec(): NativeCodecApi | null {
  const codec = (BeatriceNative as unknown as { NativeCodec?: NativeCodecApi }).NativeCodec;
  return codec && typeof codec.base64Encode === "function" && typeof codec.base64Decode === "function"
    ? codec
    : null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.length >= NATIVE_OFFLOAD_THRESHOLD) {
    const codec = getNativeCodec();
    if (codec?.base64Encode) {
      try {
        return codec.base64Encode(bytes);
      } catch {
        // Fall through to JS encoder
      }
    }
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK_SIZE));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (b64.length >= NATIVE_OFFLOAD_THRESHOLD) {
    const codec = getNativeCodec();
    if (codec?.base64Decode) {
      try {
        const res = codec.base64Decode(b64);
        return res instanceof Uint8Array ? res : new Uint8Array(res);
      } catch {
        // Fall through to JS decoder
      }
    }
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}
