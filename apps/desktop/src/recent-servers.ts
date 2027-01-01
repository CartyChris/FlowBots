import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  parseRuntimeProfile,
  type RuntimeProfile,
  type ServerRuntimeProfile,
} from "./runtime-profile.js";

export const MAX_RECENT_SERVERS = 5;

function sanitize(value: unknown): ServerRuntimeProfile[] {
  if (!Array.isArray(value)) return [];
  const servers: ServerRuntimeProfile[] = [];
  for (const entry of value) {
    const profile = parseRuntimeProfile(entry);
    if (!profile || profile.mode === "lite") continue;
    if (servers.some((known) => sameServer(known, profile))) continue;
    servers.push(profile);
  }
  return servers.slice(0, MAX_RECENT_SERVERS);
}

function sameServer(a: ServerRuntimeProfile, b: ServerRuntimeProfile): boolean {
  return a.mode === b.mode && a.serverUrl === b.serverUrl;
}

/** Newest first, without duplicates. Lite has no address, so it is never listed. */
export function rememberServer(
  servers: ServerRuntimeProfile[],
  profile: RuntimeProfile,
): ServerRuntimeProfile[] {
  return profile.mode === "lite" ? servers : sanitize([profile, ...servers]);
}

export async function readRecentServers(filePath: string): Promise<ServerRuntimeProfile[]> {
  try {
    return sanitize(JSON.parse(await readFile(filePath, "utf8")));
  } catch {
    return [];
  }
}

export async function writeRecentServers(
  filePath: string,
  servers: ServerRuntimeProfile[],
): Promise<void> {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await mkdir(path.dirname(filePath), { recursive: true });
  try {
    await writeFile(tempPath, `${JSON.stringify(sanitize(servers), null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    await rename(tempPath, filePath);
  } finally {
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
}
