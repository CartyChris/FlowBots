import { useEffect, useMemo, useRef, useState } from "react";
import { filterItems, type SwitchItem } from "../lib/quick-switch";

export type PaletteItem = SwitchItem & { run: () => void };

/** One box to jump to any chat, room or tool. Opens with Ctrl+K or Command+K. */
export function CommandPalette({
  items,
  onClose,
}: {
  items: readonly PaletteItem[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => filterItems(items, query) as PaletteItem[], [items, query]);
  const active = matches[Math.min(index, matches.length - 1)];

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active?.id]);

  function choose(item: PaletteItem | undefined) {
    if (!item) return;
    onClose();
    item.run();
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center p-3 pt-[max(12px,8vh)]">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close quick switcher"
        onClick={onClose}
        className="absolute inset-0 bg-black/65 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick switcher"
        className="relative flex max-h-[min(560px,80vh)] w-full max-w-[600px] flex-col overflow-hidden rounded-[20px] border border-[#2C2C31] bg-[#141416] shadow-[0_40px_90px_rgba(0,0,0,.6)]"
      >
        <input
          // biome-ignore lint/a11y/noAutofocus: the person just asked for this box.
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="quick-switcher-list"
          aria-activedescendant={active ? `quick-${active.id}` : undefined}
          aria-label="Search chats and tools"
          value={query}
          placeholder="Jump to a chat, room or tool"
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              setIndex(
                (current) => (current + step + matches.length) % Math.max(1, matches.length),
              );
            } else if (event.key === "Enter") {
              event.preventDefault();
              choose(active);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              onClose();
            }
          }}
          className="border-b border-[#242428] bg-transparent px-5 py-4 text-[16px] text-[#F1F1F2] outline-none placeholder:text-[#7C7C82]"
        />
        <div
          ref={list}
          id="quick-switcher-list"
          role="listbox"
          aria-label="Results"
          className="rk-scroll overflow-y-auto p-2"
        >
          {matches.map((item, position) => (
            <div key={item.id}>
              {!query && item.group !== matches[position - 1]?.group ? (
                <div className="px-3 pt-3 pb-1.5 text-[12px] text-[#85858A]">{item.group}</div>
              ) : null}
              <button
                type="button"
                id={`quick-${item.id}`}
                role="option"
                aria-selected={item === active}
                tabIndex={-1}
                onMouseMove={() => setIndex(position)}
                onClick={() => choose(item)}
                className="flex w-full items-baseline gap-3 rounded-xl px-3 py-2.5 text-left aria-selected:bg-[#242428]"
              >
                <span className="shrink-0 text-[15px] text-[#ECECEE]">{item.label}</span>
                {item.hint ? (
                  <span className="truncate text-[13px] text-[#8A8A90]">{item.hint}</span>
                ) : null}
              </button>
            </div>
          ))}
          {matches.length === 0 ? (
            <p className="px-3 py-6 text-center text-[14px] text-[#8A8A90]">
              Nothing matches “{query}”.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
