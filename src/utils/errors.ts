/** What a failure says, for showing or noting it; anything can be thrown. */
export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The code the server or the system gave a failure, "" when it has none. */
export function codeOf(err: unknown): string {
  return String((err as { code?: unknown } | null)?.code ?? "");
}
