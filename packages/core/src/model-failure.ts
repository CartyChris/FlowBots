/**
 * Why a model call failed, in terms of what can be done about it.
 *
 * - `busy`: the provider is overloaded, rate limited, or unreachable. Worth another try.
 * - `limit`: the account is out of quota or credit.
 * - `auth`: the key or sign-in was not accepted.
 * - `missing`: the model does not exist for this account.
 * - `context`: the conversation no longer fits the model.
 * - `refused`: the provider declined the content. Never retried or rerouted.
 * - `other`: anything else.
 */
export type ModelFailureKind =
  | "busy"
  | "limit"
  | "auth"
  | "missing"
  | "context"
  | "refused"
  | "other";

const REFUSED =
  /content.?(?:policy|filter|management)|safety (?:system|policy)|flagged (?:as|for|by)|moderation|usage polic|prohibited.?content|\brefus(?:al|ed to (?:answer|respond))/i;
const CONTEXT =
  /context.?(?:length|window|size)|maximum context|too many (?:input )?tokens|prompt is too long|input is too long|exceeds? the (?:model'?s )?(?:context|maximum)|request_too_large/i;
const LIMIT =
  /insufficient.?(?:quota|credits?|balance|funds)|quota exceeded|exceeded your current quota|out of (?:budget|credits?)|billing|payment required|\b402\b|credit balance|usage limit|spending limit|available balance/i;
const AUTH =
  /\b401\b|\b403\b|unauthori[sz]ed|forbidden|invalid.?(?:x-)?api.?key|incorrect api key|no api key|missing api key|authentication|permission.?denied|expired.?(?:token|key|credential)|invalid.?(?:token|credential)|not logged in|no auth credentials|missing encrypted credential/i;
const MISSING =
  /\b404\b|unknown model|model.{0,80}(?:not found|does not exist|not available|unavailable|not supported|decommissioned|deprecated)|no endpoints found|not a valid model|try pulling it/i;
const BUSY =
  /\b(?:408|409|425|429|500|502|503|504|520|521|522|523|524|529)\b|overloaded|rate.?limit|too many requests|service.?unavailable|server.?error|internal.?error|provider.?returned.?error|network.?error|connection.?(?:error|refused|lost|reset)|other side closed|fetch failed|getaddrinfo|ENOTFOUND|ECONN|EAI_AGAIN|socket|upstream|timed? ?out|terminated|ended (?:without|before)|websocket|resource.?exhausted|temporarily/i;

/** Order matters: a 429 that says "quota exceeded" is a limit, not a busy provider. */
export function classifyModelFailure(message: string | null | undefined): ModelFailureKind {
  const text = message ?? "";
  if (REFUSED.test(text)) return "refused";
  if (CONTEXT.test(text)) return "context";
  if (LIMIT.test(text)) return "limit";
  if (AUTH.test(text)) return "auth";
  if (MISSING.test(text)) return "missing";
  if (BUSY.test(text)) return "busy";
  return "other";
}

/** A short clause that follows "because", used in the chat when another model steps in. */
export function modelFailureReason(kind: ModelFailureKind): string {
  switch (kind) {
    case "busy":
      return "was busy or unreachable";
    case "limit":
      return "has reached its usage limit";
    case "auth":
      return "did not accept its key";
    case "missing":
      return "is not available to this account";
    case "context":
      return "could not fit this conversation";
    case "refused":
      return "declined the request";
    default:
      return "returned an error";
  }
}

const NEXT_STEP: Record<ModelFailureKind, string> = {
  busy: "Try again in a moment, or pick another model in Models.",
  limit: "Add credit with that provider, or pick another model in Models.",
  auth: "Open Models and connect that provider again.",
  missing: "Open Models and choose a different model.",
  context: "Start a new bot for this topic, or pick a model with a larger context in Models.",
  refused: "Rephrase the request, or choose a different model yourself in Models.",
  other: "Try again, or pick another model in Models.",
};

const MAX_DETAIL = 400;

/** Starts the sentence that offers a paid backup, so clients can put a button next to it. */
const BACKUP_OFFER = "Turn on backup models to let a bot finish there.";

/**
 * The message a person reads when no model could answer.
 * It always starts with "I hit a problem:" so clients can offer a retry next to it.
 */
export const MODEL_FAILURE_PREFIX = "I hit a problem:";

export function describeModelFailure(input: {
  kind: ModelFailureKind;
  model: string;
  detail: string;
  tried?: readonly string[];
  /** Connected providers that could have answered, had the person allowed it. */
  offer?: { providers: readonly string[]; leavesComputer: boolean };
}): string {
  const tried = (input.tried ?? []).filter((name) => name !== input.model);
  const detail = input.detail.replace(/\s+/g, " ").trim();
  const clipped = detail.length > MAX_DETAIL ? `${detail.slice(0, MAX_DETAIL)}…` : detail;
  return [
    `${MODEL_FAILURE_PREFIX} ${input.model} ${modelFailureReason(input.kind)}.`,
    tried.length ? `I also tried ${tried.join(", ")}.` : "",
    input.kind === "busy" && input.model.startsWith("ollama/")
      ? "Check that Ollama is running on this computer, or pick another model in Models."
      : NEXT_STEP[input.kind],
    input.offer?.providers.length && input.kind !== "refused"
      ? `You also connected ${input.offer.providers.join(" and ")}. ${BACKUP_OFFER} It uses that provider's credit${input.offer.leavesComputer ? ", and the chat leaves this computer" : ""}.`
      : "",
    clipped ? `\n\n> ${clipped}` : "",
  ]
    .filter(Boolean)
    .join(" ")
    .replace(/ \n/g, "\n");
}

export function isModelFailureText(text: string): boolean {
  return text.includes(MODEL_FAILURE_PREFIX);
}

export function offersModelBackup(text: string): boolean {
  return isModelFailureText(text) && text.includes(BACKUP_OFFER);
}

/** Where a person's backup-model choice is stored (an ordinary workspace plugin record). */
export const MODEL_BACKUP_SOURCE = "flowbots://model-backup";

export interface ModelBackupSettings {
  /**
   * Use another provider when the default cannot answer. Off until the person turns it on, because
   * it spends that provider's credit. A model on this computer is free and steps in either way.
   */
  enabled: boolean;
  /** Let a model that runs on this computer fall back to a hosted provider. */
  localToCloud: boolean;
}

export const DEFAULT_MODEL_BACKUP: ModelBackupSettings = { enabled: false, localToCloud: false };

export function parseModelBackupSettings(config: unknown): ModelBackupSettings {
  if (!config || typeof config !== "object") return { ...DEFAULT_MODEL_BACKUP };
  const row = config as Record<string, unknown>;
  return {
    enabled: typeof row.enabled === "boolean" ? row.enabled : DEFAULT_MODEL_BACKUP.enabled,
    localToCloud: row.localToCloud === true,
  };
}

/** Providers that run on the person's own machine, so their prompts never leave it. */
const LOCAL_PROVIDERS = new Set(["ollama", "g0dm0d3"]);

export function isLocalModelProvider(provider: string): boolean {
  return LOCAL_PROVIDERS.has(provider);
}

/** Ollama also lists models that run on its paid service; their names end in "cloud". */
function runsOnThisComputer(candidate: BackupCandidate): boolean {
  return (
    isLocalModelProvider(candidate.provider) && !/[:-]cloud$/i.test(candidate.defaultModel ?? "")
  );
}

export interface BackupCandidate {
  id: string;
  provider: string;
  defaultModel: string | null;
}

/**
 * Which connected models may stand in for `primary`, best first.
 * One per provider. A paid provider needs the person's permission, a local model is never replaced
 * by a hosted one unless they allowed that too,
 * and G0DM0D3 is only ever used when a prompt asks for it.
 */
export function backupModelsFor<T extends BackupCandidate>(
  primary: { id?: string; provider: string },
  candidates: readonly T[],
  settings: ModelBackupSettings,
  limit = 3,
): T[] {
  const hosted =
    settings.enabled && (!isLocalModelProvider(primary.provider) || settings.localToCloud);
  const seen = new Set([primary.provider]);
  const picked: T[] = [];
  for (const candidate of candidates) {
    if (candidate.id === primary.id || !candidate.defaultModel) continue;
    if (seen.has(candidate.provider) || candidate.provider === "g0dm0d3") continue;
    if (candidate.provider === "scripted") continue;
    if (!hosted && !runsOnThisComputer(candidate)) continue;
    seen.add(candidate.provider);
    picked.push(candidate);
  }
  // A hosted model is usually the closer stand-in for a hosted one.
  picked.sort(
    (a, b) =>
      Number(isLocalModelProvider(a.provider)) - Number(isLocalModelProvider(b.provider)) || 0,
  );
  return picked.slice(0, limit);
}
