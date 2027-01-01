import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  MAX_RECENT_SERVERS,
  readRecentServers,
  rememberServer,
  writeRecentServers,
} from "./recent-servers.js";

const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const remote = (name: string) => ({ mode: "remote" as const, serverUrl: `https://${name}` });

describe("recent servers", () => {
  test("keeps the newest first, without repeats, up to the limit, and never lists Lite", () => {
    let servers = rememberServer([], remote("a.example"));
    servers = rememberServer(servers, remote("b.example"));
    servers = rememberServer(servers, remote("a.example"));
    expect(servers).toEqual([remote("a.example"), remote("b.example")]);
    expect(rememberServer(servers, { mode: "lite" })).toBe(servers);
    for (let i = 0; i < 9; i += 1) servers = rememberServer(servers, remote(`n${i}.example`));
    expect(servers).toHaveLength(MAX_RECENT_SERVERS);
    expect(servers[0]).toEqual(remote("n8.example"));
  });

  test("round-trips through disk and drops damaged, unsafe, or credential-bearing entries", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "flowbots-recent-"));
    temps.push(dir);
    const file = path.join(dir, "nested", "recent.json");
    await expect(readRecentServers(file)).resolves.toEqual([]);
    await writeRecentServers(file, [remote("a.example")]);
    await expect(readRecentServers(file)).resolves.toEqual([remote("a.example")]);
    await writeFile(
      file,
      JSON.stringify([
        null,
        { mode: "lite" },
        { mode: "remote", serverUrl: "https://u:p@example.com" },
        { mode: "remote", serverUrl: "http://plain.example" },
        remote("b.example"),
      ]),
    );
    await expect(readRecentServers(file)).resolves.toEqual([remote("b.example")]);
    await writeFile(file, "{bad");
    await expect(readRecentServers(file)).resolves.toEqual([]);
  });
});
