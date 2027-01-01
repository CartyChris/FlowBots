import type { DetectedKey } from "@rakazo/contracts";
import { useEffect, useState } from "react";
import { rpc } from "../lib/rpc";

/**
 * Offers API keys that are already set on this computer. Nothing is saved until the press, and
 * the browser only ever learns their names. Shows nothing on a shared server.
 */
export function DetectedKeys({
  action,
  onImported,
}: {
  action: string;
  onImported: (labels: string[]) => void;
}) {
  const [found, setFound] = useState<DetectedKey[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void rpc.sync
      .scan()
      .then((scan) => setFound(scan.envKeys.filter((key) => !key.connected)))
      .catch(() => setFound([]));
  }, []);

  if (!found.length) return null;
  const picked = found.filter((key) => !skipped.includes(key.envVar));

  async function add() {
    setImporting(true);
    setError(null);
    try {
      const { imported } = await rpc.sync.importEnv({ envVars: picked.map((key) => key.envVar) });
      setFound((current) => current.filter((key) => !picked.includes(key)));
      onImported(imported.map((row) => row.label));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add these keys.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <section
      aria-label="Keys found on this computer"
      className="mt-6 rounded-[16px] border border-[#242428] bg-[#101012] p-5"
    >
      <h3 className="text-[15px] font-medium text-[#F1F1F2]">Keys found on this computer</h3>
      <p className="mt-1 text-[12.5px] leading-5 text-[#85858A]">
        Add the ones you want to use. They are saved encrypted, like a key you paste.
      </p>
      <div className="mt-3 flex flex-col gap-2">
        {found.map((key) => (
          <label key={key.envVar} className="flex items-center gap-2.5 text-[13.5px]">
            <input
              type="checkbox"
              checked={!skipped.includes(key.envVar)}
              onChange={(event) => {
                const keep = event.target.checked;
                setSkipped((current) =>
                  keep ? current.filter((row) => row !== key.envVar) : [...current, key.envVar],
                );
              }}
              className="h-4 w-4 accent-[#F1F1EF]"
            />
            <span className="text-[#ECECEE]">{key.label}</span>
            <span className="truncate font-mono text-[11.5px] text-[#85858A]">{key.envVar}</span>
          </label>
        ))}
      </div>
      <button
        type="button"
        disabled={importing || !picked.length}
        onClick={() => void add()}
        className="mt-4 rounded-[11px] bg-[#F1F1EF] px-4 py-2 text-[14px] text-[#17171A] disabled:opacity-40"
      >
        {importing ? "Adding…" : action}
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-[13px] text-[#F08A4B]">
          {error}
        </p>
      ) : null}
    </section>
  );
}
