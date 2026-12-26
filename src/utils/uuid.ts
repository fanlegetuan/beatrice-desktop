/** A random UUID (version 4). */
export function uuid(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  const digit = (n: number) => Math.floor(Math.random() * n).toString(16);
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => (c === "x" ? digit(16) : (8 + Math.floor(Math.random() * 4)).toString(16)));
}
