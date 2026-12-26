/**
 * [INPUT]:  `src/state/models/appCommands.ts` (canonical L4 home).
 * [OUTPUT]: Compatibility re-export preserving existing import paths.
 * [POS]:    `src/components/new-chat/`, thin facade over `src/state/models/appCommands.ts`.
 */
export * from "../../state/models/appCommands";
