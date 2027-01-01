import type { PersonaConfigInput, PersonaPreset } from "@rakazo/contracts";
import { useEffect, useState } from "react";
import { rpc } from "../lib/rpc";

const SLIDERS: Array<{ key: keyof PersonaConfigInput["sliders"]; label: string }> = [
  { key: "humor", label: "Humor" },
  { key: "spice", label: "Spice" },
  { key: "energy", label: "Energy" },
  { key: "verbosity", label: "Verbosity" },
];
const TILE =
  "rounded-[12px] border border-[#26262A] px-3 py-2.5 text-left hover:bg-[#131315] aria-pressed:border-[#A8A8AD] aria-pressed:bg-[#1D1D20]";

/** How a bot talks. Null means it has no personality and answers the way it always did. */
export function PersonaPicker({
  value,
  onChange,
}: {
  value: PersonaConfigInput | null;
  onChange: (next: PersonaConfigInput | null) => void;
}) {
  const [presets, setPresets] = useState<PersonaPreset[]>([]);

  useEffect(() => {
    void rpc.personas
      .list()
      .then(setPresets)
      .catch(() => setPresets([]));
  }, []);

  return (
    <fieldset className="m-0 mt-5 min-w-0 border-0 p-0">
      <legend className="text-[14px] text-[#85858A]">Personality</legend>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          aria-label="No personality"
          aria-pressed={value === null}
          onClick={() => onChange(null)}
          className={TILE}
        >
          <span className="text-[13.5px] font-medium text-[#ECECEE]">None</span>
          <span className="mt-0.5 block text-[12px] leading-[1.35] text-[#85858A]">
            Just the role and instructions.
          </span>
        </button>
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            aria-label={`${preset.name} personality`}
            aria-pressed={preset.id === value?.id}
            onClick={() =>
              onChange({
                id: preset.id,
                sliders: { ...preset.sliders },
                swearing: preset.swearing,
                customVoice: preset.id === "custom" ? (value?.customVoice ?? "") : "",
              })
            }
            className={TILE}
          >
            <span className="text-[13.5px] font-medium text-[#ECECEE]">
              <span aria-hidden="true">{preset.emoji}</span> {preset.name}
            </span>
            <span className="mt-0.5 block text-[12px] leading-[1.35] text-[#85858A]">
              {preset.tagline}
            </span>
          </button>
        ))}
      </div>

      {value ? (
        <>
          <div className="mt-4 flex flex-col gap-3">
            {SLIDERS.map(({ key, label }) => (
              <label key={key} className="block">
                <span className="flex items-center justify-between text-[12.5px] text-[#85858A]">
                  <span>{label}</span>
                  <span>{value.sliders[key]}</span>
                </span>
                <input
                  type="range"
                  aria-label={label}
                  min={0}
                  max={100}
                  step={5}
                  value={value.sliders[key]}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      sliders: { ...value.sliders, [key]: Number(event.target.value) },
                    })
                  }
                  className="mt-1 w-full accent-[#F1F1EF]"
                />
              </label>
            ))}
          </div>
          <label className="mt-4 flex items-center justify-between rounded-[11px] border border-[#26262A] px-3 py-2.5">
            <span className="text-[13px] text-[#C9C9CE]">Allow casual swearing</span>
            <input
              type="checkbox"
              checked={value.swearing}
              onChange={(event) => onChange({ ...value, swearing: event.target.checked })}
              className="h-4 w-4 accent-[#F1F1EF]"
            />
          </label>
          {value.id === "custom" ? (
            <label className="mt-4 block text-[14px] text-[#85858A]">
              Custom voice
              <textarea
                value={value.customVoice}
                maxLength={2000}
                onChange={(event) => onChange({ ...value, customVoice: event.target.value })}
                placeholder="How this bot talks, like “A noir detective who only trusts compiled binaries.”"
                rows={3}
                className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
              />
            </label>
          ) : null}
        </>
      ) : null}
    </fieldset>
  );
}
