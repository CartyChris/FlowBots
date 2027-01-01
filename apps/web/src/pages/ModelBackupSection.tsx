import {
  backupModelsFor,
  DEFAULT_MODEL_BACKUP,
  isLocalModelProvider,
  type ModelBackupSettings,
} from "@rakazo/core";
import { useEffect, useState } from "react";
import { loadModelBackup, saveModelBackup } from "../lib/model-backup";
import type { rpc } from "../lib/rpc";

type Credential = Awaited<ReturnType<typeof rpc.models.credentials>>[number];

/** Explains and controls what happens when the default model cannot answer. */
export function ModelBackupSection({
  credentials,
  currentProvider,
  loading,
}: {
  credentials: readonly Credential[];
  currentProvider: string | null;
  loading: boolean;
}) {
  const [settings, setSettings] = useState<ModelBackupSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadModelBackup()
      .then(setSettings)
      .catch(() => setSettings({ ...DEFAULT_MODEL_BACKUP }));
  }, []);

  if (loading || !settings) return null;
  const primary = credentials.find((row) => row.isDefault);
  const local = isLocalModelProvider(currentProvider ?? "");
  // The list only needs to know that a model is set; the server picks the exact one.
  const backups = backupModelsFor(
    { id: primary?.id, provider: currentProvider ?? "" },
    credentials.map((row) => ({ ...row, defaultModel: "set" })),
    settings,
  );

  async function change(next: ModelBackupSettings) {
    const previous = settings;
    setSettings(next);
    setError(null);
    try {
      await saveModelBackup(next);
    } catch (cause) {
      setSettings(previous);
      setError(cause instanceof Error ? cause.message : "Could not save this choice.");
    }
  }

  return (
    <div className="mt-7 rounded-[18px] border border-[#242428] bg-[#101012] p-5">
      <h3 className="font-medium text-[#F1F1F2] text-lg">Backup models</h3>
      <p className="mt-1 text-[#9A9AA0] text-[13px] leading-5">
        When the default model is busy, out of credit or not accepting its key, a bot can finish
        with another provider you connected. That uses the other provider's credit, so it is off
        until you turn it on. Another model on this computer is free and steps in by itself. The
        chat says which one answered.
      </p>
      <label className="mt-4 flex cursor-pointer items-center gap-3 text-[#ECECEE] text-[14px]">
        <input
          type="checkbox"
          checked={settings.enabled}
          onChange={(event) => void change({ ...settings, enabled: event.currentTarget.checked })}
          className="h-4 w-4 accent-[#BDF268]"
        />
        Use backup models
      </label>
      {local ? (
        <label className="mt-3 flex cursor-pointer items-start gap-3 text-[#ECECEE] text-[14px]">
          <input
            type="checkbox"
            disabled={!settings.enabled}
            checked={settings.localToCloud}
            onChange={(event) =>
              void change({ ...settings, localToCloud: event.currentTarget.checked })
            }
            className="mt-0.5 h-4 w-4 accent-[#BDF268]"
          />
          <span>
            Allow hosted models too
            <span className="mt-0.5 block text-[#9A9AA0] text-[12.5px]">
              Your default runs on this computer. Leave this off to keep every chat here.
            </span>
          </span>
        </label>
      ) : null}
      {settings.enabled || backups.length ? (
        <p className="mt-3 text-[#9A9AA0] text-[13px]">
          {backups.length
            ? `Next in line: ${backups.map((row) => row.label).join(", then ")}.`
            : local && !settings.localToCloud
              ? "No other model on this computer is connected."
              : "Connect a second provider to have a backup."}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-[#F08A4B] text-[13px]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
