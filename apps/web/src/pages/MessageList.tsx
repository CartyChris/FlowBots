import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { ThreadMessage } from "@rakazo/contracts";
import { isModelFailureText, offersModelBackup } from "@rakazo/core";
import { memo, useState } from "react";
import { copyText } from "../lib/clipboard";
import { allowModelBackup } from "../lib/model-backup";
import { clockTime, daySeparator } from "../lib/time";
import { MessageReactions } from "./MessageReactions";

export interface MessageListProps {
  messages: readonly ThreadMessage[];
  /** Sends the last request again after a failed answer. */
  onRetry?: () => void;
  onOpenModels: () => void;
  onAnswer: (runId: string, text: string) => Promise<unknown>;
  onEdit: (text: string) => void;
  onOpenBot: (botId: string) => void;
}

export function MessageList({ messages, ...actions }: MessageListProps) {
  const lastId = messages.at(-1)?.id;
  return (
    <>
      {messages.map((message, index) => {
        const day = daySeparator(message.createdAt, messages[index - 1]?.createdAt);
        return (
          <div key={message.id} className="group/message flex flex-col gap-[13px]">
            {day ? <div className="self-center py-1 text-[12px] text-[#77777D]">{day}</div> : null}
            <MessageView message={message} last={message.id === lastId} {...actions} />
          </div>
        );
      })}
    </>
  );
}

export default MessageList;

function messageText(message: ThreadMessage): string {
  return message.blocks
    .flatMap((block) => (block.kind === "text" ? [block.text] : []))
    .join("\n\n")
    .trim();
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label="Copy message"
      onClick={() =>
        void copyText(text).then((done) => {
          setCopied(done);
          window.setTimeout(() => setCopied(false), 1_600);
        })
      }
      className="rounded-full px-2 py-0.5 text-[12px] text-[#A8A8AD] hover:bg-[#202023] hover:text-white"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

const MessageView = memo(function MessageView({
  message,
  last,
  onAnswer,
  onEdit,
  onOpenBot,
  onOpenModels,
  onRetry,
}: Omit<MessageListProps, "messages"> & { message: ThreadMessage; last: boolean }) {
  const [answered, setAnswered] = useState<string | null>(null);
  const text = messageText(message);
  const failed = message.role === "bot" && isModelFailureText(text);
  const answer = (value: string) => {
    setAnswered(value);
    void onAnswer(message.runId ?? "", value).catch(() => setAnswered(null));
  };
  return (
    <>
      {message.blocks.map((block, i) => {
        if (block.kind === "meta") {
          return (
            <div
              key={i}
              className="flex items-center justify-center gap-2 py-1 text-[13.5px] text-[#85858A]"
            >
              <span className="text-[#E65707]">◷</span>
              <span>{block.text}</span>
            </div>
          );
        }
        if (block.kind === "nudge") {
          return (
            <div
              key={i}
              className="flex items-center justify-center gap-2 py-1 text-[13.5px] text-[#9A9AA0] italic"
            >
              <span aria-hidden="true">{block.emoji}</span>
              <span>{block.text}</span>
            </div>
          );
        }
        if (block.kind === "progress") {
          return (
            <div key={i} className="flex justify-start">
              <div className="max-w-[92%] md:max-w-[74%] rounded-[20px] bg-[#1A1A1D] px-[18px] py-3 text-[15.5px] leading-[1.5] text-[#DFDFE2]">
                <ChatMarkdown streaming>{block.text}</ChatMarkdown>
              </div>
            </div>
          );
        }
        if (block.kind === "subagent") {
          const running = block.status === "running";
          const failed = block.status === "failed";
          return (
            <div
              key={i}
              className="w-[min(420px,90%)] rounded-[18px] border border-[#232326] bg-[#17171A] px-[18px] py-4"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-[15px] font-medium text-[#ECECEE]">{block.name}</span>
                <span
                  className="rounded-full px-[11px] py-1 text-[13px]"
                  style={{
                    background: failed
                      ? "rgba(230,87,7,.14)"
                      : running
                        ? "rgba(245,160,60,.14)"
                        : "rgba(48,162,75,.14)",
                    color: failed ? "#E65707" : running ? "#F5A03C" : "#4ECB71",
                    animation: running ? "rkPulse 1.2s ease-in-out infinite" : undefined,
                  }}
                >
                  {running ? "subagent" : block.status}
                </span>
              </div>
              <div className="mt-2 text-[13.5px] text-[#85858A]">{block.task}</div>
              {block.progress || block.result ? (
                <div className="mt-2.5 text-[14.5px] leading-[1.5] text-[#A8A8AD]">
                  <ChatMarkdown streaming={running}>
                    {block.result || block.progress || ""}
                  </ChatMarkdown>
                </div>
              ) : null}
            </div>
          );
        }
        if (block.kind === "child_bot") {
          const deleted = block.status === "deleted";
          return (
            <button
              key={i}
              type="button"
              disabled={deleted}
              onClick={() => onOpenBot(block.botId)}
              className="w-[min(340px,90%)] rounded-[18px] border border-[#232326] bg-[#17171A] px-[18px] py-4 text-left disabled:opacity-60"
            >
              <div className="flex items-center justify-between">
                <span className="text-[15px] font-medium text-[#ECECEE]">{block.name}</span>
                <span
                  className="rounded-full px-[11px] py-1 text-[13px]"
                  style={{
                    background: deleted ? "rgba(230,87,7,.14)" : "rgba(48,162,75,.14)",
                    color: deleted ? "#E65707" : "#4ECB71",
                  }}
                >
                  {deleted ? "deleted" : "bot"}
                </span>
              </div>
              <div className="mt-2 text-[14.5px] leading-[1.5] text-[#A8A8AD]">
                {deleted
                  ? "Removed this bot, including its chat, computer, and memory."
                  : block.title || "Opened its own thread. Tap to switch."}
              </div>
            </button>
          );
        }
        if (block.kind === "file") {
          return (
            <div key={i} className="flex justify-start">
              <a
                href={`/api/artifacts/${encodeURIComponent(block.artifactId)}/download`}
                download={block.name}
                className="flex w-[min(420px,90%)] items-center gap-3 rounded-[18px] border border-[#2A2A2E] bg-[#141417] px-[18px] py-4 hover:border-[#3A3A40] hover:bg-[#18181B]"
              >
                <span aria-hidden className="text-xl">
                  ↓
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium text-[#ECECEE]">
                    {block.name}
                  </span>
                  <span className="mt-1 block truncate text-[12px] text-[#77777D]">
                    {block.mimeType} · {block.size.toLocaleString()} bytes
                  </span>
                </span>
                <span className="shrink-0 text-[12px] font-medium text-[#A7A7AC]">Download</span>
              </a>
            </div>
          );
        }
        if (block.kind === "text" && message.role === "user") {
          return (
            <div key={i} className="flex justify-end">
              <div
                title={clockTime(message.createdAt)}
                className="max-w-[85%] whitespace-pre-wrap [overflow-wrap:anywhere] md:max-w-[70%] rounded-[20px] bg-[#F1F1EF] px-[18px] py-3 text-[15.5px] leading-[1.45] text-[#1A1A1A]"
              >
                {block.text}
              </div>
            </div>
          );
        }
        if (block.kind === "text") {
          return (
            <div key={i} className="flex justify-start">
              <div className="max-w-[92%] md:max-w-[74%] rounded-[20px] bg-[#1A1A1D] px-[18px] py-3 text-[15.5px] leading-[1.5] text-[#DFDFE2]">
                <ChatMarkdown>{block.text}</ChatMarkdown>
              </div>
            </div>
          );
        }
        if (block.kind === "card") {
          return (
            <div key={i} className="flex justify-start">
              <div className="flex flex-col gap-2 rounded-[20px] bg-[#1A1A1D] px-5 py-4">
                {block.lines.map((line) => (
                  <div key={line.k} className="flex items-baseline gap-2.5 text-[15px]">
                    <span className="text-[#30A24B]">✓</span>
                    <span className="font-semibold text-white">{line.k}</span>
                    <span className="text-[#85858A]">→</span>
                    <span>{line.v}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        }
        if (block.kind === "ask") {
          return (
            <div
              key={i}
              className="max-w-[92%] md:max-w-[74%] rounded-[20px] border border-[#242428] bg-[#141417] px-5 py-[17px]"
            >
              <div className="text-[15.5px] leading-[1.5] text-[#ECECEE]">
                <ChatMarkdown>{block.text}</ChatMarkdown>
              </div>
              {block.detail ? (
                <pre className="mt-3 rounded-xl bg-[#0E0E10] px-3.5 py-3 font-mono text-[12.5px] leading-[1.7] text-[#85858A]">
                  {block.detail}
                </pre>
              ) : null}
              <div className="mt-3.5 flex gap-2">
                <button
                  type="button"
                  disabled={answered !== null}
                  onClick={() => answer("approved")}
                  className="rounded-[11px] bg-[#F1F1EF] px-[17px] py-2 text-[14.5px] font-medium text-[#17171A] disabled:opacity-50"
                >
                  {answered === null ? "Send it" : "Sent"}
                </button>
                <button
                  type="button"
                  onClick={() => onEdit(block.detail || block.text)}
                  className="rounded-[11px] border border-[#26262A] px-[17px] py-2 text-[14.5px] text-[#C9C9CE]"
                >
                  Edit first
                </button>
              </div>
            </div>
          );
        }
        if (block.kind === "computer") {
          return (
            <div
              key={i}
              className="w-[min(340px,90%)] rounded-[18px] border border-[#232326] bg-[#17171A] px-[18px] py-4"
            >
              <div className="flex items-center justify-between">
                <span className="text-[15px] font-medium text-[#ECECEE]">Computer</span>
                <span className="rounded-full bg-[rgba(48,162,75,.14)] px-[11px] py-1 text-[13px] text-[#4ECB71]">
                  {block.state}
                </span>
              </div>
              <div className="my-2.5 text-[14.5px] leading-[1.5] text-[#A8A8AD]">
                <ChatMarkdown>{block.text}</ChatMarkdown>
              </div>
            </div>
          );
        }
        if (block.kind === "choice") {
          return (
            <fieldset
              key={i}
              className="m-0 w-[min(460px,92%)] rounded-[20px] border border-[#242428] bg-[#141417] px-5 py-4"
            >
              <legend className="sr-only">{block.question}</legend>
              <div className="text-[15.5px] text-[#ECECEE]">{block.question}</div>
              {block.subtitle ? (
                <div className="mt-1 text-[13.5px] text-[#85858A]">{block.subtitle}</div>
              ) : null}
              <div className="mt-3 flex flex-col gap-1.5">
                {block.options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    disabled={answered !== null}
                    aria-pressed={answered === option.label}
                    onClick={() => answer(option.label)}
                    className="flex items-center gap-3 rounded-[12px] border border-[#26262A] px-3 py-2.5 text-left text-[14.5px] text-[#DFDFE2] hover:bg-[#1D1D20] disabled:opacity-60 aria-pressed:border-[#F1F1EF] aria-pressed:opacity-100"
                  >
                    <span className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[6px] bg-[#232327] text-[12px] text-[#9A9AA0]">
                      {option.letter}
                    </span>
                    {option.label}
                  </button>
                ))}
              </div>
            </fieldset>
          );
        }
        if (block.kind === "connect") {
          return (
            <div
              key={i}
              className="flex w-[min(340px,90%)] items-center gap-3 rounded-[18px] border border-[#232326] bg-[#17171A] px-[18px] py-3.5"
            >
              <span
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-[14px] font-semibold text-white"
                style={{ background: block.color }}
              >
                {block.initial}
              </span>
              <span className="flex-1 truncate text-[15px] text-[#ECECEE]">{block.name}</span>
              <span className="text-[13px] text-[#85858A]">
                {block.status === "connected" ? "Connected" : "Not connected yet"}
              </span>
            </div>
          );
        }
        return null;
      })}
      {failed && last ? (
        <div className="flex flex-wrap gap-2">
          {onRetry && offersModelBackup(text) ? <AllowBackup onAllowed={onRetry} /> : null}
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-[11px] bg-[#F1F1EF] px-4 py-2 text-[14px] font-medium text-[#17171A]"
            >
              Try again
            </button>
          ) : null}
          <button
            type="button"
            onClick={onOpenModels}
            className="rounded-[11px] border border-[#26262A] px-4 py-2 text-[14px] text-[#C9C9CE] hover:bg-[#1A1A1D]"
          >
            Choose a model
          </button>
        </div>
      ) : null}
      {message.role === "bot" &&
      !message.id.startsWith("progress:") &&
      !message.id.startsWith("subagent:") ? (
        <div className="flex items-center gap-1 opacity-60 transition-opacity focus-within:opacity-100 group-hover/message:opacity-100">
          <MessageReactions messageId={message.id} />
          {text ? <CopyButton text={text} /> : null}
          <span className="text-[11.5px] text-[#8A8A90]">{clockTime(message.createdAt)}</span>
        </div>
      ) : null}
    </>
  );
});

function AllowBackup({ onAllowed }: { onAllowed: () => void }) {
  const [state, setState] = useState<"ready" | "saving" | "failed">("ready");
  return (
    <button
      type="button"
      disabled={state === "saving"}
      onClick={() => {
        setState("saving");
        void allowModelBackup()
          .then(onAllowed)
          .catch(() => setState("failed"));
      }}
      className="rounded-[11px] bg-[#BDF268] px-4 py-2 font-medium text-[#17171A] text-[14px] disabled:opacity-60"
    >
      {state === "failed" ? "Could not turn on. Try again" : "Turn on backups and try again"}
    </button>
  );
}
