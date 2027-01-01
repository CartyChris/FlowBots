import { Button } from "@rakazo/ui-web";
import { useEffect, useMemo, useRef, useState } from "react";
import { rpc } from "../lib/rpc";
import { DetectedKeys } from "./DetectedKeys";
import { ModelBackupSection } from "./ModelBackupSection";

type CatalogEntry = Awaited<ReturnType<typeof rpc.models.list>>[number];
type Credential = Awaited<ReturnType<typeof rpc.models.credentials>>[number];

type OAuthAttempt = {
  loginId: string;
  verificationUri: string;
  userCode: string;
};

export function ModelSettingsOverlay({ onClose }: { onClose: () => void }) {
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState("");
  const [modelId, setModelId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [customProvider, setCustomProvider] = useState("");
  const [customModelId, setCustomModelId] = useState("");
  const [customLabel, setCustomLabel] = useState("");
  const [customApiKey, setCustomApiKey] = useState("");
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [current, setCurrent] = useState<{ provider: string | null; model: string | null }>({
    provider: null,
    model: null,
  });
  const [oauth, setOauth] = useState<OAuthAttempt | null>(null);
  const authRun = useRef(0);

  async function refresh(refreshCatalog = false) {
    const [models, connected, me] = await Promise.all([
      rpc.models.list({ refresh: refreshCatalog }),
      rpc.models.credentials(),
      rpc.me(),
    ]);
    setCatalog(models);
    setCredentials(connected);
    setCurrent({ provider: me.defaultProvider, model: me.defaultModel });
    const nextProvider =
      (provider && models.some((entry) => entry.provider === provider) ? provider : "") ||
      (me.defaultProvider && models.some((entry) => entry.provider === me.defaultProvider)
        ? me.defaultProvider
        : "") ||
      models[0]?.provider ||
      "";
    setProvider(nextProvider);
    const preferredModel = models.find(
      (entry) => entry.provider === nextProvider && entry.id === me.defaultModel,
    );
    const nextModel = preferredModel ?? models.find((entry) => entry.provider === nextProvider);
    setModelId(nextModel?.id ?? "");
  }

  useEffect(() => {
    void refresh(true)
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Could not load model settings"),
      )
      .finally(() => setLoading(false));
    return () => {
      authRun.current += 1;
    };
  }, []);

  const providers = useMemo(() => {
    const seen = new Set<string>();
    const rows: Array<{ id: string; name: string }> = [];
    for (const entry of catalog) {
      if (seen.has(entry.provider)) continue;
      seen.add(entry.provider);
      rows.push({ id: entry.provider, name: entry.providerName ?? entry.provider });
    }
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter(
      (row) => row.name.toLowerCase().includes(needle) || row.id.toLowerCase().includes(needle),
    );
  }, [catalog, query]);

  const providerModels = catalog.filter((entry) => entry.provider === provider);
  const selected = providerModels.find((entry) => entry.id === modelId) ?? providerModels[0];
  const providerCredential = credentials.find((row) => row.provider === provider && row.hasKey);
  const providerName =
    selected?.providerName ?? providers.find((row) => row.id === provider)?.name ?? provider;

  async function connectWithKey() {
    if (!selected || apiKey.trim().length < 8) return;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      await rpc.models.connect({
        provider: selected.provider,
        apiKey: apiKey.trim(),
        label: providerName || selected.provider,
        modelId: selected.id,
      });
      setApiKey("");
      setNotice(`${providerName} connected and set as the default.`);
      await refresh(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect model provider");
    } finally {
      setPending(false);
    }
  }

  async function addCustomModel() {
    const nextProvider = customProvider.trim();
    const nextModel = customModelId.trim();
    const key = customApiKey.trim();
    const label = customLabel.trim() || nextProvider;
    if (!nextProvider || !nextModel) {
      setError("Type both a custom provider ID and model ID.");
      return;
    }
    if (key.length < 8) {
      setError("Custom hosted providers require an API key of at least 8 characters.");
      return;
    }
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      await rpc.models.connect({
        provider: nextProvider,
        apiKey: key,
        label,
        modelId: nextModel,
      });
      await rpc.models.setDefault({ provider: nextProvider, modelId: nextModel });
      setCustomApiKey("");
      setNotice(`${label} · ${nextModel} connected and set as the workspace default.`);
      await refresh(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the custom model");
    } finally {
      setPending(false);
    }
  }

  async function makeDefault() {
    if (!selected || (!providerCredential && selected.provider !== "ollama")) return;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      await rpc.models.setDefault({ provider: selected.provider, modelId: selected.id });
      setNotice(`${selected.label} is now the default model.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the default model");
    } finally {
      setPending(false);
    }
  }

  async function beginDeviceSignIn() {
    if (!selected) return;
    const run = ++authRun.current;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const started = await rpc.models.beginOAuth({
        provider: selected.provider,
        modelId: selected.id,
        label: providerName || selected.provider,
      });
      setOauth(started);
      window.open(started.verificationUri, "_blank", "noopener,noreferrer");
      for (let i = 0; i < 90 && authRun.current === run; i += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000));
        if (authRun.current !== run) return;
        const result = await rpc.models.completeOAuth({ loginId: started.loginId });
        if (result.status === "pending") continue;
        if (result.status === "error") throw new Error(result.error || "Model sign-in failed");
        if (result.status === "connected") {
          await rpc.models.setDefault({ provider: selected.provider, modelId: selected.id });
          setOauth(null);
          setNotice(`${providerName} connected and set as the default.`);
          await refresh(true);
          return;
        }
      }
      if (authRun.current === run) throw new Error("Model sign-in timed out. Try again.");
    } catch (err) {
      if (authRun.current === run) {
        setError(err instanceof Error ? err.message : "Could not sign in to model provider");
      }
    } finally {
      if (authRun.current === run) setPending(false);
    }
  }

  function close() {
    authRun.current += 1;
    onClose();
  }

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-[rgba(4,4,5,.68)] md:p-8">
      <div className="flex h-full w-full md:h-[760px] md:max-h-full md:w-[980px] max-w-full flex-col overflow-hidden md:flex-row md:rounded-[26px] md:border border-[#232326] bg-[#141416] shadow-[0_40px_90px_rgba(0,0,0,.55)]">
        <aside className="flex shrink-0 flex-col border-[#202023] p-4 pt-[max(16px,env(safe-area-inset-top))] max-md:border-b md:w-[300px] md:border-r md:p-6">
          <div className="mb-3 flex items-center justify-between md:mb-5">
            <h2 className="font-medium text-2xl text-[#F1F1F2]">Models</h2>
            <button
              type="button"
              aria-label="Close model settings"
              onClick={close}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] text-[#9A9AA0] hover:bg-[#232327] hover:text-white"
            >
              ✕
            </button>
          </div>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search providers"
            className="mb-3 w-full rounded-[11px] border border-[#29292D] bg-[#0E0E10] px-3.5 py-2.5 text-[14px] text-[#ECECEE] outline-none"
          />
          <div className="rk-scroll min-h-0 flex-1 overflow-y-auto max-md:max-h-[150px]">
            {providers.map((row) => {
              const connected = credentials.some(
                (credential) => credential.provider === row.id && credential.hasKey,
              );
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => {
                    setProvider(row.id);
                    const first = catalog.find((entry) => entry.provider === row.id);
                    setModelId(first?.id ?? "");
                    setError(null);
                    setNotice(null);
                  }}
                  className={`mb-1 flex w-full items-center justify-between rounded-[11px] px-3 py-2.5 text-left ${
                    provider === row.id ? "bg-[#252529]" : "hover:bg-[#1D1D20]"
                  }`}
                >
                  <span className="truncate text-[14.5px] text-[#ECECEE]">{row.name}</span>
                  {connected ? <span className="text-[#63D27B] text-[11px]">connected</span> : null}
                </button>
              );
            })}
          </div>
        </aside>

        <section className="rk-scroll min-w-0 flex-1 overflow-y-auto p-5 pb-[max(24px,env(safe-area-inset-bottom))] md:p-8">
          {loading ? <p className="text-[#85858A]">Loading model catalog…</p> : null}
          {!loading && !selected ? (
            <p className="text-[#85858A]">
              No catalog model is selected. You can still add one manually below.
            </p>
          ) : null}
          {selected ? (
            <>
              <div className="mb-6">
                <div className="text-[#8A8A90] text-[13px]">Provider</div>
                <div className="mt-1 font-medium text-[#F1F1F2] text-xl">{providerName}</div>
                <div className="mt-1 text-[#8A8A90] text-[13px]">
                  Current default:{" "}
                  {current.provider && current.model
                    ? `${current.provider} · ${current.model}`
                    : "none"}
                </div>
              </div>

              <label className="block text-[#85858A] text-[13px]">
                Model
                <select
                  value={selected.id}
                  onChange={(event) => setModelId(event.target.value)}
                  className="mt-2 w-full rounded-[11px] border border-[#29292D] bg-[#0E0E10] px-3.5 py-3 text-[14px] text-[#ECECEE]"
                >
                  {providerModels.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="mt-6 rounded-[16px] border border-[#242428] bg-[#101012] p-5">
                {providerCredential ? (
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[14.5px] text-[#ECECEE]">{providerCredential.label}</div>
                      <div className="mt-1 text-[#8A8A90] text-[12.5px]">
                        Credential is encrypted and never displayed after saving.
                      </div>
                    </div>
                    <Button type="button" disabled={pending} onClick={() => void makeDefault()}>
                      {current.provider === selected.provider && current.model === selected.id
                        ? "Default"
                        : "Set default"}
                    </Button>
                  </div>
                ) : selected.signIn === "device-code" ? (
                  <div>
                    <Button
                      type="button"
                      disabled={pending}
                      onClick={() => void beginDeviceSignIn()}
                    >
                      {pending
                        ? "Waiting for sign-in…"
                        : selected.oauthLabel || `Sign in to ${providerName}`}
                    </Button>
                    {oauth ? (
                      <div className="mt-4 rounded-[12px] bg-[#19191C] p-4 text-[#B8B8BD] text-[13px]">
                        Open {oauth.verificationUri} and enter code{" "}
                        <strong className="font-mono text-[#ECECEE]">{oauth.userCode}</strong>.
                      </div>
                    ) : null}
                  </div>
                ) : selected.provider === "ollama" ? (
                  <div>
                    <p className="text-[13.5px] text-[#8C8C92] leading-6">
                      Ollama runs locally and does not need an API key. Refresh discovers the tags
                      installed on this computer, and the selected local model is stored as this
                      workspace's default without creating a secret.
                    </p>
                    <Button
                      type="button"
                      className="mt-3"
                      disabled={pending}
                      onClick={() => void makeDefault()}
                    >
                      {current.provider === "ollama" && current.model === selected.id
                        ? "Default"
                        : "Set default"}
                    </Button>
                  </div>
                ) : (
                  <div>
                    <label className="block text-[#85858A] text-[13px]">
                      API key
                      <input
                        type="password"
                        value={apiKey}
                        onChange={(event) => setApiKey(event.target.value)}
                        placeholder="Paste provider API key"
                        autoComplete="off"
                        className="mt-2 w-full rounded-[11px] border border-[#29292D] bg-[#0B0B0D] px-3.5 py-3 font-mono text-[13px] text-[#ECECEE] outline-none"
                      />
                    </label>
                    <Button
                      type="button"
                      className="mt-3"
                      disabled={pending || apiKey.trim().length < 8}
                      onClick={() => void connectWithKey()}
                    >
                      {pending ? "Saving…" : `Connect ${providerName}`}
                    </Button>
                  </div>
                )}
              </div>

              <Button
                type="button"
                variant="outline"
                className="mt-5"
                disabled={pending}
                onClick={() => void refresh(true)}
              >
                Refresh model catalog
              </Button>
            </>
          ) : null}
          {notice ? (
            <p role="status" className="mt-5 text-[#63D27B] text-[13.5px]">
              {notice}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="mt-5 text-[#D66B6D] text-[13.5px]">
              {error}
            </p>
          ) : null}
          <DetectedKeys
            action="Add keys"
            onImported={(labels) => {
              if (labels.length) setNotice(`Added ${labels.join(", ")}.`);
              void refresh(true).catch(() => undefined);
            }}
          />
          <ModelBackupSection
            credentials={credentials}
            currentProvider={current.provider}
            loading={loading}
          />
          <div className="mt-7 rounded-[18px] border border-[#242428] bg-[#101012] p-5">
            <h3 className="font-medium text-lg text-[#F1F1F2]">Add custom model</h3>
            <p className="mt-1 text-[#85858A] text-[12.5px] leading-5">
              Type any hosted provider/model identifier even when it is not in the discovered
              catalog. FlowBots persists the credential through the same encrypted model connection
              path.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5 text-[#85858A] text-[12px]">
                Custom provider ID
                <input
                  aria-label="Custom provider ID"
                  value={customProvider}
                  onChange={(event) => setCustomProvider(event.target.value)}
                  placeholder="openrouter"
                  className="rounded-[11px] border border-[#303136] bg-[#0B0B0D] px-3.5 py-3 font-mono text-[#ECECEE] text-[13px] outline-none"
                />
              </label>
              <label className="grid gap-1.5 text-[#85858A] text-[12px]">
                Custom model ID
                <input
                  aria-label="Custom model ID"
                  value={customModelId}
                  onChange={(event) => setCustomModelId(event.target.value)}
                  placeholder="vendor/model-name"
                  className="rounded-[11px] border border-[#303136] bg-[#0B0B0D] px-3.5 py-3 font-mono text-[#ECECEE] text-[13px] outline-none"
                />
              </label>
              <label className="grid gap-1.5 text-[#85858A] text-[12px]">
                Custom provider label
                <input
                  aria-label="Custom provider label"
                  value={customLabel}
                  onChange={(event) => setCustomLabel(event.target.value)}
                  placeholder="My provider (optional)"
                  className="rounded-[11px] border border-[#303136] bg-[#0B0B0D] px-3.5 py-3 text-[#ECECEE] text-[13px] outline-none"
                />
              </label>
              <label className="grid gap-1.5 text-[#85858A] text-[12px]">
                Custom provider API key
                <input
                  aria-label="Custom provider API key"
                  type="password"
                  value={customApiKey}
                  onChange={(event) => setCustomApiKey(event.target.value)}
                  placeholder="Provider API key"
                  autoComplete="off"
                  className="rounded-[11px] border border-[#303136] bg-[#0B0B0D] px-3.5 py-3 font-mono text-[#ECECEE] text-[13px] outline-none"
                />
              </label>
            </div>
            <Button
              type="button"
              className="mt-4"
              disabled={
                pending ||
                !customProvider.trim() ||
                !customModelId.trim() ||
                customApiKey.trim().length < 8
              }
              onClick={() => void addCustomModel()}
            >
              {pending ? "Saving…" : "Add custom model"}
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
