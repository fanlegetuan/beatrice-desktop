/**
 * [INPUT]:  A sync or async boolean predicate, optional timeoutMs (default 3000ms), and poll intervalMs (default 10ms).
 * [OUTPUT]: `waitUntil(predicate, opts?)` resolving as soon as `predicate()` becomes truthy, or throwing on timeout.
 * [POS]:    `src/protocol/fixtures/`, shared condition-based wait helper replacing brittle fixed sleeps in tests.
 */

export async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  options?: { timeoutMs?: number; intervalMs?: number; label?: string },
): Promise<void> {
  const timeoutMs = options?.timeoutMs ?? 3000;
  const intervalMs = options?.intervalMs ?? 10;
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() >= deadline) {
      throw new Error(
        options?.label
          ? `waitUntil timed out after ${timeoutMs}ms waiting for: ${options.label}`
          : `waitUntil timed out after ${timeoutMs}ms`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
