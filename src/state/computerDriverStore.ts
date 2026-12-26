/**
 * [INPUT]:  The program that reads the screen and moves the mouse for an agent (cua-driver, open source), if it is on
 *           this computer.
 * [OUTPUT]: `computerDriver` with where it is and which version, `checkComputerDriver`, `installComputerDriver`.
 * [POS]:    `src/state/`, for its page in the settings and for `src/desktop-tools/computerTools.ts`. Upstream:
 *           `mcp-integrations/computer.ts`.
 */
import { platform, signal } from "nsh";
import { HostTools } from "beatrice-native";
import { messageOf } from "../utils/errors";

export interface ComputerDriver {
  checked: boolean;
  path: string | null;
  version: string | null;
  installing: boolean;
  /** What the installation said when it did not work. */
  problem: string | null;
}

const PLACES = [
  "%LOCALAPPDATA%\\Programs\\Cua\\cua-driver\\bin\\cua-driver.exe",
  "~/.local/bin/cua-driver",
  "/opt/homebrew/bin/cua-driver",
  "/usr/local/bin/cua-driver",
];
const SCRIPTS = "https://raw.githubusercontent.com/trycua/cua/main/libs/cua-driver/scripts";
const INSTALL_MS = 540_000;
/** A shell of its own, which no conversation closes. */
const SETUP = "computer-setup";

export const computerDriver = signal<ComputerDriver>({ checked: false, path: null, version: null, installing: false, problem: null });

interface Ran {
  ok: boolean;
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  data?: { hint?: string };
}

async function run(command: string, timeoutMs: number): Promise<Ran> {
  return JSON.parse(await HostTools.callJson(SETUP, "host_exec", JSON.stringify({ command, timeoutMs }))) as Ran;
}

/** A path as one word for the shell commands run in: PowerShell on Windows, `sh` elsewhere. */
const quoted = (path: string): string => (platform.os === "windows" ? `& '${path.replaceAll("'", "''")}'` : `'${path.replaceAll("'", "'\\''")}'`);

export async function checkComputerDriver(): Promise<ComputerDriver> {
  const path = HostTools.findProgram("cua-driver", PLACES) ?? null;
  const version = path ? (/\d+\.\d+\.\d+/.exec((await run(`${quoted(path)} --version`, 15_000)).stdout ?? "")?.[0] ?? null) : null;
  computerDriver.set({ ...computerDriver(), checked: true, path, version });
  return computerDriver();
}

/** The project's own script, told to leave the user's other agents alone. */
export function installCommand(): string {
  return platform.os === "windows"
    ? `$env:CUA_DRIVER_NO_CONNECT = '1'; $env:CUA_DRIVER_NO_TEST = '1'; irm ${SCRIPTS}/install.ps1 | iex`
    : `CUA_DRIVER_NO_CONNECT=1 CUA_DRIVER_NO_TEST=1 /bin/bash -c "$(curl -fsSL ${SCRIPTS}/install.sh)"`;
}

export async function installComputerDriver(): Promise<boolean> {
  if (computerDriver().installing) return false;
  computerDriver.set({ ...computerDriver(), installing: true, problem: null });
  let problem: string | null = null;
  try {
    const ran = await run(installCommand(), INSTALL_MS);
    const said = [ran.stderr, ran.stdout, ran.data?.hint].map((part) => part?.trim()).find(Boolean) ?? "";
    await checkComputerDriver();
    if (!computerDriver().path) problem = said.slice(-600) || `exit ${String(ran.exitCode)}`;
  } catch (err) {
    problem = messageOf(err);
  }
  computerDriver.set({ ...computerDriver(), installing: false, problem });
  return problem === null;
}
