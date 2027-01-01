import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  placeholder: string;
  sendLabel: string;
  sending?: boolean;
  /** When set, the bot is working: the send button becomes a stop button. */
  onStop?: () => void;
  onFiles?: (files: FileList) => void;
  error?: string | null;
  leading?: ReactNode;
  trailing?: ReactNode;
  focusKey?: string;
}

const MAX_HEIGHT = 220;

/** The message box shared by direct chats and rooms. Enter sends; Shift+Enter starts a new line. */
export function Composer({
  value,
  onChange,
  onSend,
  placeholder,
  sendLabel,
  sending = false,
  onStop,
  onFiles,
  error,
  leading,
  trailing,
  focusKey,
}: ComposerProps) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [dropping, setDropping] = useState(false);

  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`;
  }, [value]);

  // Opening a chat puts the cursor in it, except on touch screens where that raises the keyboard.
  useEffect(() => {
    if (focusKey && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      field.current?.focus({ preventScroll: true });
    }
  }, [focusKey]);

  return (
    <div>
      {error ? (
        <div
          role="alert"
          className="mb-2 rounded-xl border border-[#5A2D18] bg-[#1E120C] px-3.5 py-2.5 text-[13px] text-[#F2B08C]"
        >
          {error}
        </div>
      ) : null}
      <fieldset
        aria-label="Message"
        onDragOver={(event) => {
          if (!onFiles || !event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          if (!onFiles || !event.dataTransfer.files.length) return;
          event.preventDefault();
          setDropping(false);
          onFiles(event.dataTransfer.files);
        }}
        className={`m-0 flex min-w-0 items-end gap-2 rounded-[26px] border bg-[#131315] p-2 transition-colors focus-within:border-[#3C3C42] md:gap-2.5 ${
          dropping ? "border-[#BDF268]" : "border-[#26262A]"
        }`}
      >
        {leading}
        <textarea
          ref={field}
          value={value}
          rows={1}
          enterKeyHint="send"
          onChange={(event) => onChange(event.currentTarget.value)}
          onPaste={(event) => {
            if (!onFiles || !event.clipboardData.files.length) return;
            event.preventDefault();
            onFiles(event.clipboardData.files);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            onSend();
          }}
          placeholder={dropping ? "Drop to add these files" : placeholder}
          className="rk-scroll min-h-[36px] min-w-0 flex-1 resize-none bg-transparent px-1 py-[7px] text-[16px] text-[#E9E9EA] leading-[22px] outline-none placeholder:text-[#7C7C82] md:text-[15.5px]"
        />
        {trailing}
        {onStop ? (
          <button
            type="button"
            aria-label="Stop"
            onClick={onStop}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F1F1EF] text-[#17171A]"
          >
            ■
          </button>
        ) : (
          <button
            type="button"
            aria-label={sendLabel}
            disabled={!value.trim() || sending}
            onClick={onSend}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F1F1EF] text-[#17171A] transition-opacity disabled:opacity-35"
          >
            ↑
          </button>
        )}
      </fieldset>
    </div>
  );
}
