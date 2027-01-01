import type { Bot, PersonaConfigInput } from "@rakazo/contracts";
import {
  applyBotRoleInstructions,
  BOT_ROLE_PRESETS,
  type BotRolePreset,
  botRoleSelection,
} from "@rakazo/core";
import { BOT_AVATAR_FACE_CHOICES, BotAvatar } from "@rakazo/ui-web";
import { useState } from "react";
import { BotStarters } from "./BotStarters";
import { PersonaPicker } from "./PersonaPicker";

const CLOSE =
  "grid h-9 w-9 place-items-center rounded-[10px] text-[#85858A] hover:bg-[#1B1B1E] hover:text-[#ECECEE]";

export function CreateBotForm({
  onCreate,
  onCancel,
}: {
  onCreate: (input: {
    name: string;
    title: string;
    description: string;
    persona: PersonaConfigInput | null;
  }) => Promise<unknown>;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [persona, setPersona] = useState<PersonaConfigInput | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      await onCreate({ name, title, description, persona });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create this bot.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <span className="text-[13.5px] text-[#85858A]">New bot</span>
        <button type="button" aria-label="Close new bot" onClick={onCancel} className={CLOSE}>
          ✕
        </button>
      </div>
      <BotStarters
        onPick={(starter) => {
          setName((current) => (current.trim() ? current : starter.name));
          setTitle(starter.title);
          setDescription(starter.description);
        }}
      />
      <label className="mt-5 block text-[14px] text-[#85858A]">
        Name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name this bot"
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <label className="mt-4 block text-[14px] text-[#85858A]">
        Title
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Describe what this bot does"
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <label className="mt-4 block text-[14px] text-[#85858A]">
        Description
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What this bot is for"
          rows={4}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <PersonaPicker value={persona} onChange={setPersona} />
      <button
        type="button"
        disabled={!name.trim() || saving}
        onClick={() => void submit()}
        className="mt-5 rounded-[11px] bg-[#F1F1EF] px-4 py-2 text-[#17171A] disabled:opacity-40"
      >
        {saving ? "Creating…" : "Create"}
      </button>
      {error ? <p className="mt-3 text-[13px] text-[#F08A4B]">{error}</p> : null}
    </div>
  );
}

export function BotSettings({
  bot,
  onSave,
  onExport,
  onDelete,
}: {
  bot: Bot;
  onSave: (patch: {
    name?: string;
    title?: string;
    description?: string;
    instructions?: string;
    persona?: PersonaConfigInput | null;
    color?: string;
  }) => Promise<void>;
  onExport: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [name, setName] = useState(bot.name);
  const [title, setTitle] = useState(bot.title);
  const [description, setDescription] = useState(bot.description);
  const storedRole = botRoleSelection(bot.instructions);
  const [role, setRole] = useState<BotRolePreset>(storedRole.role ?? "Employee");
  const [roleContext, setRoleContext] = useState(storedRole.context);
  const [persona, setPersona] = useState<PersonaConfigInput | null>(bot.persona ?? null);
  const [color, setColor] = useState(bot.color);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);

  async function save() {
    setSaveState("saving");
    setSaveError(null);
    try {
      await onSave({
        name,
        title,
        description,
        persona,
        color,
        instructions: applyBotRoleInstructions(bot.instructions, role, roleContext),
      });
      setSaveState("saved");
      window.setTimeout(() => setSaveState("idle"), 1_800);
    } catch (cause) {
      setSaveState("idle");
      setSaveError(cause instanceof Error ? cause.message : "Could not save these settings.");
    }
  }

  return (
    <div>
      <div className="flex justify-center">
        <BotAvatar color={color} size={64} state="happy" label={bot.name} effects={false} />
      </div>
      <div className="mt-5">
        <div className="mb-2 text-[14px] text-[#85858A]">Face</div>
        <div className="grid grid-cols-5 gap-2">
          {BOT_AVATAR_FACE_CHOICES.map((choice) => (
            <button
              key={choice.variant}
              type="button"
              aria-label={`Use ${choice.label} face`}
              aria-pressed={color === choice.color}
              onClick={() => setColor(choice.color)}
              className={`grid place-items-center rounded-[12px] border py-2 ${
                color === choice.color ? "border-[#A8A8AD] bg-[#1D1D20]" : "border-[#26262A]"
              }`}
            >
              <BotAvatar
                color={choice.color}
                variant={choice.variant}
                state="happy"
                size={36}
                effects={false}
              />
            </button>
          ))}
        </div>
      </div>
      <label className="mt-5 block text-[14px] text-[#85858A]">
        Bot role
        <select
          value={role}
          onChange={(event) => setRole(event.target.value as BotRolePreset)}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-[#111113] px-3.5 py-3 text-[#ECECEE]"
        >
          {(Object.keys(BOT_ROLE_PRESETS) as BotRolePreset[]).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <label className="mt-4 block text-[14px] text-[#85858A]">
        Role context
        <textarea
          value={roleContext}
          onChange={(event) => setRoleContext(event.target.value)}
          placeholder={
            role === "Custom"
              ? "Describe this bot's personality and working style"
              : "Optional extra guidance for this role"
          }
          rows={3}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <PersonaPicker value={persona} onChange={setPersona} />
      <label className="mt-6 block text-[14px] text-[#85858A]">
        Name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <label className="mt-4 block text-[14px] text-[#85858A]">
        Title
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <label className="mt-4 block text-[14px] text-[#85858A]">
        Description
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={4}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <div className="mt-5 flex flex-col items-start gap-3">
        <button
          type="button"
          aria-label="Save bot settings"
          disabled={saveState === "saving" || !name.trim()}
          onClick={() => void save()}
          className="rounded-[11px] bg-[#F1F1EF] px-4 py-2 text-[#17171A] disabled:opacity-50"
        >
          {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Save"}
        </button>
        {saveError ? <p className="text-[13px] text-[#F08A4B]">{saveError}</p> : null}
        <button
          type="button"
          onClick={() => void onExport()}
          className="text-[14px] text-[#85858A]"
        >
          Export
        </button>
        {confirming ? (
          <div className="w-full rounded-[11px] border border-[#3A1F14] bg-[#1A100C] px-3.5 py-3">
            <p className="text-[13.5px] leading-[1.45] text-[#C9C9CE]">
              This permanently deletes {bot.name}, including thread, computer, memory, and routines.
              Bots it created stay in your list.
            </p>
            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setConfirming(false);
                  setError(null);
                }}
                className="text-[14px] text-[#85858A] disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setDeleting(true);
                  setError(null);
                  void onDelete().catch((err: unknown) => {
                    setError(err instanceof Error ? err.message : "Could not delete bot");
                    setDeleting(false);
                  });
                }}
                className="rounded-[11px] bg-[#E65707] px-3.5 py-1.5 text-[14px] text-[#F1F1EF] disabled:opacity-40"
              >
                {deleting ? "Deleting…" : "Delete"}
              </button>
            </div>
            {error ? <p className="mt-2 text-[13px] text-[#E65707]">{error}</p> : null}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="text-[14px] text-[#E65707]"
          >
            Delete bot
          </button>
        )}
      </div>
    </div>
  );
}
