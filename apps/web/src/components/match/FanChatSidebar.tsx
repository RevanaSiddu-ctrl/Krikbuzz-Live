import type { FormEvent, RefObject } from 'react';
import type { ChatMessageDto } from '@krikbuzz/shared';
import { Loader2, MessageSquare, Send } from 'lucide-react';

interface FanChatSidebarProps {
  chatListRef: RefObject<HTMLDivElement>;
  onChatScroll: () => void;
  chatMessages: ChatMessageDto[];
  showScrollLatestChat: boolean;
  onScrollToLatest: () => void;
  chatError: string | null;
  chatInput: string;
  onChatInputChange: (value: string) => void;
  chatSending: boolean;
  isOfflineMode: boolean;
  onSubmitChat: (event: FormEvent) => void;
}

/** YouTube-style top-to-bottom sticky live Fan Chat sidebar with auto-scroll. */
export function FanChatSidebar({
  chatListRef,
  onChatScroll,
  chatMessages,
  showScrollLatestChat,
  onScrollToLatest,
  chatError,
  chatInput,
  onChatInputChange,
  chatSending,
  isOfflineMode,
  onSubmitChat,
}: FanChatSidebarProps) {
  return (
    <aside className="lg:sticky lg:top-[4.5rem] lg:col-span-4">
      <section
        aria-label="Live Fan Chat"
        className="broadcast-card flex h-[480px] flex-col overflow-hidden lg:h-[calc(100vh-5.5rem)]"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[#1E2720] px-4 py-3">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[#A3E635]" />
            <h2 className="font-display text-sm font-bold text-white">
              Live Fan Chat
            </h2>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A3E635]/35 bg-[#A3E635]/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#A3E635]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#A3E635]" />
            Active
          </span>
        </div>

        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={chatListRef}
            onScroll={onChatScroll}
            data-testid="fan-chat-list"
            className="flex-1 space-y-2 overflow-y-auto px-4 py-3"
          >
            {chatMessages.length === 0 ? (
              <p className="py-12 text-center text-xs text-zinc-500">
                No fan messages yet. Start the stadium conversation!
              </p>
            ) : (
              chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className="rounded-lg border border-[#1E2820] bg-[#0D120E] px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#A3E635]">
                      {msg.userName}
                    </span>
                    <span className="font-mono text-[10px] uppercase text-zinc-500">
                      {msg.userRole}
                    </span>
                  </div>
                  <p className="mt-1 text-zinc-200">{msg.content}</p>
                </div>
              ))
            )}
          </div>

          {showScrollLatestChat && (
            <button
              type="button"
              onClick={onScrollToLatest}
              className="absolute bottom-2 right-3 rounded-full border border-[#A3E635]/40 bg-[#141E16] px-2.5 py-1 text-[11px] font-semibold text-[#A3E635] shadow-lg hover:bg-[#1B2A1E]"
            >
              New messages ↓
            </button>
          )}
        </div>

        <div className="shrink-0 space-y-2 border-t border-[#1E2720] bg-[#0D120E] p-3.5">
          {chatError && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-300"
            >
              {chatError}
            </div>
          )}

          <form onSubmit={onSubmitChat} className="space-y-1.5">
            <div className="flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => onChatInputChange(e.target.value)}
                placeholder={
                  isOfflineMode
                    ? 'Offline — reconnect to chat...'
                    : 'Chat live (max 5 msgs / 10s)...'
                }
                disabled={chatSending || isOfflineMode}
                aria-label="Fan chat message"
                className="min-w-0 flex-1 rounded-lg border border-[#242F25] bg-[#111612] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#A3E635] focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={chatSending || isOfflineMode || !chatInput.trim()}
                aria-label="Send chat message"
                className="inline-flex items-center justify-center rounded-lg bg-[#A3E635] px-3.5 py-2 text-[#0B0E0C] transition hover:bg-[#B4F04E] disabled:opacity-50"
              >
                {chatSending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </div>
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>AI-moderated · 1-500 chars</span>
              <span
                className={`font-mono ${
                  chatInput.trim().length > 500
                    ? 'font-semibold text-red-400'
                    : 'text-zinc-500'
                }`}
              >
                {chatInput.length} / 500
              </span>
            </div>
          </form>
        </div>
      </section>
    </aside>
  );
}
