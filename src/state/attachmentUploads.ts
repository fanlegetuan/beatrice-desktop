/**
 * [INPUT]:  Files that go with a message, on their way to the folder of the project.
 * [OUTPUT]: `sendFile` sends one under the place it will have there; `onTheWay` whether some are not there yet; `allSent` waits
 *           for them and tries those again that failed; `forgetUploads` with the account.
 * [POS]:    `src/state/`, a leaf. A file is shown at once and the message can be written and sent meanwhile: only the agent
 *           has to wait for it (`app/soloTurnActions.ts`).
 */
interface Upload {
  run: () => Promise<unknown>;
  /** `null` after it failed. */
  going: Promise<void> | null;
}

const uploads = new Map<string, Upload>();

function start(place: string, upload: Upload): Promise<void> {
  const going = upload.run().then(
    () => {
      if (uploads.get(place) === upload) uploads.delete(place);
    },
    (err: unknown) => {
      upload.going = null;
      throw err;
    },
  );
  upload.going = going;
  return going;
}

export function sendFile(place: string, run: () => Promise<unknown>): Promise<void> {
  const upload: Upload = { run, going: null };
  uploads.set(place, upload);
  return start(place, upload);
}

export const onTheWay = (places: readonly string[]): boolean => places.some((place) => uploads.has(place));

export async function allSent(places: readonly string[]): Promise<void> {
  await Promise.all(
    places.map((place) => {
      const upload = uploads.get(place);
      return upload && (upload.going ?? start(place, upload));
    }),
  );
}

export const forgetUploads = (): void => uploads.clear();
