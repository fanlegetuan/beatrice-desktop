/**
 * [INPUT]:  -
 * [OUTPUT]: `myIssuesActiveScope`: whose issues "My issues" shows. It begins with those assigned to the user each time the page is gone to.
 * [POS]:    `src/state/`; changed by `chooseMyIssuesScope` (`teamPlaces.ts`), which reads them too.
 */
import { signal } from "nsh";

/** Of these, `involved` are those of the user's digital employees and squads. */
export type MyIssuesScope = "all" | "assigned" | "created" | "involved";
export const myIssuesActiveScope = signal<MyIssuesScope>("assigned");
