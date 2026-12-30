import { gzipSync } from "node:zlib";

export const MAX_USER_DATA_BYTES = 16384;

export function compressUserData(script: string): string {
  const compressed = gzipSync(script, { level: 9 });
  if (compressed.length > MAX_USER_DATA_BYTES) {
    throw new Error(`사용자 데이터가 ${MAX_USER_DATA_BYTES}바이트를 초과했습니다: ${compressed.length}`);
  }
  return compressed.toString("base64");
}
