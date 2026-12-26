/** The files Git names when it refuses to switch because their changes would be lost. Upstream: `switchOps.ts`. */
export function overwrittenPaths(stderr: string): string[] {
  const paths: string[] = [];
  let listing = false;
  for (const line of stderr.split(/\r?\n/)) {
    if (/would be overwritten by (checkout|switch)/i.test(line)) listing = true;
    else if (listing && /^\s+\S/.test(line)) paths.push(line.trim());
    else listing = false;
  }
  return paths;
}
