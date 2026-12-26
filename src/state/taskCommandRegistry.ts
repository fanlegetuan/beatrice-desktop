/**
 * [INPUT]:  Commands that begin something beside the conversation, from whoever does it (`app/taskCommands.ts`, side chats).
 * [OUTPUT]: `taskCommand(name)` for the one place where messages are sent.
 * [POS]:    `src/state/`, a leaf.
 */
import type { ComposerAttachment, SoloSessionItem } from "../transport/types";

export type TaskCommand = (args: string, session: SoloSessionItem, attachments: readonly ComposerAttachment[]) => void;

const commands = new Map<string, TaskCommand>();

export const registerTaskCommand = (name: string, run: TaskCommand): void => void commands.set(name, run);
export const taskCommand = (name: string): TaskCommand | undefined => commands.get(name.toLowerCase());
