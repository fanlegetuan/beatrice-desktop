/** How many bytes a text takes when it is sent or stored. */
export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** A single line break shows as one; Markdown would take it for a space. */
export const keepLineBreaks = (text: string): string => text.replace(/([^\n])\n(?=[^\n])/g, "$1  \n");

/** A name every system accepts for a file on this computer. */
export function localFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "").slice(-120) || "file";
}
