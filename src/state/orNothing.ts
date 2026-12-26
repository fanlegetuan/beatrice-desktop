/**
 * [INPUT]:  A request whose answer refreshes what is already shown.
 * [OUTPUT]: The answer, or `undefined` when it failed: the caller then leaves what is shown as it is. A list that
 *           could not be read is not an empty list.
 * [POS]:    `src/state/`, a leaf for the stores that refresh in the background.
 */
import { reportSilentError } from "./diagnosticsStore";

export function orNothing<T>(request: Promise<T>, name: string): Promise<T | undefined> {
  return request.catch((err) => {
    reportSilentError(name, err);
    return undefined;
  });
}
