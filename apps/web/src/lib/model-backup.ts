import type { CapabilityInstall } from "@rakazo/contracts";
import {
  isLocalModelProvider,
  MODEL_BACKUP_SOURCE,
  type ModelBackupSettings,
  parseModelBackupSettings,
} from "@rakazo/core";
import { rpc } from "./rpc";

function backupInstalls(installs: readonly CapabilityInstall[]) {
  return installs
    .filter((install) => install.source === MODEL_BACKUP_SOURCE)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function modelBackupFrom(installs: readonly CapabilityInstall[]): ModelBackupSettings {
  return parseModelBackupSettings(backupInstalls(installs)[0]?.config);
}

export async function loadModelBackup(): Promise<ModelBackupSettings> {
  return modelBackupFrom(await rpc.capabilities.list());
}

/** The new record is saved before the old ones go, so a failure never loses the choice. */
export async function saveModelBackup(settings: ModelBackupSettings) {
  const older = backupInstalls(await rpc.capabilities.list());
  await rpc.capabilities.install({
    kind: "plugin",
    name: "Backup models",
    source: MODEL_BACKUP_SOURCE,
    config: { ...settings },
  });
  await Promise.all(
    older.map((install) => rpc.capabilities.remove({ id: install.id }).catch(() => undefined)),
  );
}

/** Accepts the offer shown after a failure, which already names the provider and what it means. */
export async function allowModelBackup() {
  const credentials = await rpc.models.credentials();
  const primary = credentials.find((row) => row.isDefault);
  await saveModelBackup({
    enabled: true,
    localToCloud: isLocalModelProvider(primary?.provider ?? ""),
  });
}
