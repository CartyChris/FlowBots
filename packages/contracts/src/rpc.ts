import { eventIterator, oc } from "@orpc/contract";
import * as z from "zod";
import { ActionApprovalSchema, ActionPolicySchema } from "./approvals.js";
import {
  ArtifactSchema,
  BotSchema,
  BotSocialPresenceSchema,
  BuzzItemSchema,
  CapabilityInstallSchema,
  ComputerStatusSchema,
  ConnectionCatalogItemSchema,
  ConnectionSchema,
  CreateBotInput,
  CreateRoutineInput,
  DeploymentSettingsSchema,
  DetectedKeySchema,
  ExportManifestSchema,
  GroupChatSnapshotSchema,
  GroupChatSummarySchema,
  LoungeSessionSchema,
  MemoryDocumentSchema,
  MeSchema,
  ModelCredentialSchema,
  PersonaPresetSchema,
  RoutineSchema,
  ThreadMessagePageSchema,
  ThreadSnapshotSchema,
  UpdateBotInput,
  UsageRecordSchema,
} from "./domain.js";
import { ProductEventSchema } from "./events.js";
import { Id } from "./ids.js";
import { MissionDetailSchema, MissionListSchema } from "./missions.js";

const botId = z.object({ botId: Id });

export const appContract = {
  health: oc.output(z.object({ ok: z.literal(true), version: z.string() })),
  me: oc.output(MeSchema),
  deployment: {
    get: oc.output(DeploymentSettingsSchema),
    update: oc
      .input(
        z.object({
          signupsEnabled: z.boolean().optional(),
          signupAllowlist: z.array(z.string()).optional(),
          computerHost: z.enum(["docker", "this-mac"]).nullable().optional(),
        }),
      )
      .output(DeploymentSettingsSchema),
  },
  models: {
    list: oc.input(z.object({ refresh: z.boolean().optional() }).optional()).output(
      z.array(
        z.object({
          provider: z.string(),
          providerName: z.string().optional(),
          id: z.string(),
          label: z.string(),
          billing: z.string(),
          auth: z.enum(["api-key", "oauth", "both"]).optional(),
          oauthLabel: z.string().optional(),
          subscription: z.boolean().optional(),
          signIn: z.enum(["device-code"]).optional(),
        }),
      ),
    ),
    credentials: oc.output(z.array(ModelCredentialSchema)),
    connect: oc
      .input(
        z.object({
          provider: z.string(),
          apiKey: z.string().min(8),
          label: z.string().optional(),
          modelId: z.string().optional(),
        }),
      )
      .output(ModelCredentialSchema),
    beginOAuth: oc
      .input(
        z.object({
          provider: z.string(),
          label: z.string().optional(),
          modelId: z.string().optional(),
        }),
      )
      .output(
        z.object({
          loginId: z.string(),
          verificationUri: z.string().url(),
          userCode: z.string(),
          expiresInSeconds: z.number().int(),
        }),
      ),
    completeOAuth: oc
      .input(z.object({ loginId: z.string() }))
      .output(
        z.discriminatedUnion("status", [
          z.object({ status: z.literal("pending") }),
          z.object({ status: z.literal("connected"), credential: ModelCredentialSchema }),
          z.object({ status: z.literal("error"), error: z.string() }),
        ]),
      ),
    setDefault: oc
      .input(z.object({ provider: z.string(), modelId: z.string() }))
      .output(z.object({ ok: z.literal(true) })),
  },
  harnesses: {
    list: oc.output(
      z.array(
        z.object({
          id: z.string(),
          label: z.string(),
          kind: z.enum(["cli", "rpc", "acp", "agent-server", "api", "mcp"]),
          interactions: z.array(z.enum(["chat", "headless", "rpc", "acp", "http", "mcp"])),
          workspacePolicies: z.array(
            z.enum(["read-only", "workspace-write", "full-host", "container"]),
          ),
          scheduleable: z.boolean(),
          resident: z.boolean(),
          outerVerificationRequired: z.boolean(),
          available: z.boolean(),
          version: z.string().optional(),
          detail: z.string().optional(),
        }),
      ),
    ),
    probeCustom: oc
      .input(
        z.object({
          executable: z.string().trim().min(1).max(512),
          args: z.array(z.string().max(2048)).max(64).default([]),
        }),
      )
      .output(
        z.object({
          available: z.boolean(),
          version: z.string().optional(),
          detail: z.string().optional(),
        }),
      ),
  },
  bots: {
    list: oc.output(z.array(BotSchema)),
    get: oc.input(botId).output(BotSchema),
    create: oc.input(CreateBotInput).output(BotSchema),
    update: oc.input(UpdateBotInput).output(BotSchema),
    remove: oc.input(botId).output(z.object({ ok: z.literal(true) })),
  },
  approvals: {
    list: oc
      .input(z.object({ botId: Id.optional() }).optional())
      .output(z.array(ActionApprovalSchema)),
    policy: oc.input(botId).output(ActionPolicySchema),
    savePolicy: oc
      .input(z.object({ botId: Id, policy: ActionPolicySchema }))
      .output(ActionPolicySchema),
    resolve: oc
      .input(
        z.object({
          approvalId: Id,
          decision: z.enum(["allow-once", "allow-exact", "deny"]),
        }),
      )
      .output(z.object({ ok: z.literal(true) })),
  },
  missions: {
    list: oc.output(MissionListSchema),
    get: oc.input(z.object({ taskId: Id })).output(MissionDetailSchema),
    stop: oc.input(z.object({ taskId: Id })).output(z.object({ ok: z.literal(true) })),
  },
  groupChats: {
    list: oc.output(z.array(GroupChatSummarySchema)),
    get: oc.input(z.object({ groupChatId: Id })).output(GroupChatSnapshotSchema),
    create: oc
      .input(
        z.object({ name: z.string().trim().min(1).max(80), botIds: z.array(Id).min(2).max(12) }),
      )
      .output(GroupChatSnapshotSchema),
    update: oc
      .input(
        z.object({
          groupChatId: Id,
          name: z.string().trim().min(1).max(80).optional(),
          botIds: z.array(Id).min(2).max(12).optional(),
        }),
      )
      .output(GroupChatSnapshotSchema),
    remove: oc.input(z.object({ groupChatId: Id })).output(z.object({ ok: z.literal(true) })),
    send: oc
      .input(
        z.object({
          groupChatId: Id,
          text: z.string().min(1),
          clientNonce: z.string().max(160).optional(),
        }),
      )
      .output(
        z.object({
          messageSeq: z.number().int().nonnegative(),
          responderBotIds: z.array(Id),
          busyBotIds: z.array(Id),
          runIds: z.array(Id),
        }),
      ),
    stop: oc.input(z.object({ groupChatId: Id })).output(z.object({ ok: z.literal(true) })),
  },
  threads: {
    get: oc.input(z.object({ botId: Id })).output(ThreadSnapshotSchema),
    messages: oc
      .input(z.object({ botId: Id, before: z.number().int().nonnegative() }))
      .output(ThreadMessagePageSchema),
    subscribe: oc
      .input(z.object({ botId: Id, cursor: z.number().int().min(-1) }))
      .output(eventIterator(ProductEventSchema)),
    send: oc
      .input(
        z.object({
          botId: Id,
          text: z.string().min(1),
          clientNonce: z.string().optional(),
        }),
      )
      .output(z.object({ taskId: Id, runId: Id, seq: z.number().int() })),
    stop: oc.input(botId).output(z.object({ ok: z.literal(true) })),
    followUp: oc
      .input(z.object({ botId: Id, text: z.string().min(1) }))
      .output(z.object({ ok: z.literal(true) })),
    answer: oc
      .input(z.object({ botId: Id, runId: Id, answer: z.string().min(1) }))
      .output(z.object({ ok: z.literal(true) })),
  },
  computer: {
    status: oc.input(botId).output(ComputerStatusSchema),
    boot: oc.input(botId).output(ComputerStatusSchema),
    stop: oc.input(botId).output(ComputerStatusSchema),
    takeover: oc.input(botId).output(z.object({ leaseId: Id, expiresAt: z.string() })),
    release: oc.input(botId).output(z.object({ ok: z.literal(true) })),
    input: oc
      .input(
        z.object({
          botId: Id,
          kind: z.enum(["key", "pointer", "clipboard"]),
          payload: z.record(z.string(), z.unknown()),
        }),
      )
      .output(z.object({ ok: z.literal(true) })),
    files: oc
      .input(z.object({ botId: Id, path: z.string().default("/") }))
      .output(
        z.array(z.object({ path: z.string(), kind: z.enum(["file", "dir"]), size: z.number() })),
      ),
    readFile: oc
      .input(z.object({ botId: Id, path: z.string() }))
      .output(z.object({ path: z.string(), content: z.string() })),
    screenUrl: oc.input(botId).output(z.object({ url: z.string().nullable() })),
    heartbeat: oc.input(botId).output(z.object({ ok: z.literal(true) })),
  },
  memory: {
    list: oc
      .input(z.object({ botId: Id.optional(), scope: z.enum(["bot", "user"]).optional() }))
      .output(z.array(MemoryDocumentSchema)),
    update: oc
      .input(z.object({ documentId: Id, content: z.string() }))
      .output(MemoryDocumentSchema),
    exportMarkdown: oc.input(z.object({ botId: Id.optional() })).output(z.string()),
  },
  routines: {
    list: oc.input(botId).output(z.array(RoutineSchema)),
    create: oc.input(CreateRoutineInput).output(RoutineSchema),
    update: oc
      .input(
        z.object({
          routineId: Id,
          name: z.string().optional(),
          prompt: z.string().optional(),
          cron: z.string().optional(),
          timezone: z.string().optional(),
          active: z.boolean().optional(),
          notify: z.boolean().optional(),
        }),
      )
      .output(RoutineSchema),
    remove: oc.input(z.object({ routineId: Id })).output(z.object({ ok: z.literal(true) })),
    testRun: oc.input(z.object({ routineId: Id })).output(z.object({ runId: Id })),
  },
  capabilities: {
    list: oc.output(z.array(CapabilityInstallSchema)),
    install: oc
      .input(
        z.object({
          kind: z.enum(["skill", "plugin", "mcp"]),
          name: z.string(),
          source: z.string(),
          config: z.record(z.string(), z.unknown()).default({}),
        }),
      )
      .output(CapabilityInstallSchema),
    remove: oc.input(z.object({ id: Id })).output(z.object({ ok: z.literal(true) })),
  },
  connections: {
    composioStatus: oc.output(
      z.object({
        configured: z.boolean(),
        source: z.enum(["local", "environment", "none"]),
      }),
    ),
    configureComposio: oc
      .input(z.object({ apiKey: z.string().trim().min(8).max(4096) }))
      .output(z.object({ configured: z.literal(true) })),
    clearComposio: oc.output(z.object({ ok: z.literal(true) })),
    catalog: oc
      .input(z.object({ query: z.string().optional() }))
      .output(z.array(ConnectionCatalogItemSchema)),
    list: oc.output(z.array(ConnectionSchema)),
    begin: oc
      .input(z.object({ provider: z.string(), displayName: z.string() }))
      .output(z.object({ connectionId: Id, authorizationUrl: z.string().nullable() })),
    complete: oc
      .input(z.object({ connectionId: Id, code: z.string().optional() }))
      .output(ConnectionSchema),
    revoke: oc.input(z.object({ connectionId: Id })).output(z.object({ ok: z.literal(true) })),
  },
  artifacts: {
    list: oc.input(botId).output(z.array(ArtifactSchema)),
  },
  usage: {
    list: oc.output(z.array(UsageRecordSchema)),
    summary: oc.output(
      z.object({
        inputTokens: z.number(),
        outputTokens: z.number(),
        runs: z.number(),
      }),
    ),
  },
  export: {
    bot: oc.input(botId).output(ExportManifestSchema),
  },
  personas: {
    list: oc.output(z.array(PersonaPresetSchema)),
  },
  social: {
    presence: oc.output(z.array(BotSocialPresenceSchema)),
    buzz: oc
      .input(z.object({ limit: z.number().int().min(1).max(100).default(40) }))
      .output(z.array(BuzzItemSchema)),
    nudge: oc.input(botId).output(z.object({ ok: z.literal(true), text: z.string() })),
  },
  lounge: {
    topics: oc.output(z.array(z.object({ id: z.string(), label: z.string(), prompt: z.string() }))),
    start: oc
      .input(
        z.object({
          topicId: z.string().min(1).max(80),
          botIds: z.array(Id).min(2).max(4),
          rounds: z.number().int().min(1).max(2).default(1),
        }),
      )
      .output(LoungeSessionSchema),
    list: oc
      .input(z.object({ limit: z.number().int().min(1).max(50).default(10) }))
      .output(z.array(LoungeSessionSchema)),
  },
  sync: {
    scan: oc.output(z.object({ envKeys: z.array(DetectedKeySchema) })),
    importEnv: oc
      .input(z.object({ envVars: z.array(z.string().min(1).max(80)).min(1).max(24) }))
      .output(
        z.object({ imported: z.array(z.object({ provider: z.string(), label: z.string() })) }),
      ),
  },
  notifications: {
    registerPush: oc
      .input(z.object({ token: z.string().min(8).max(512) }))
      .output(z.object({ ok: z.literal(true) })),
  },
};

export type AppContract = typeof appContract;
