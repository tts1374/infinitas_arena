import { isMessageKey, useText } from "../i18n";
import { MessageSquare, Send, X } from "lucide-react";
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import type { GamepadInput } from "../features/gamepad/gamepad-bridge";
import { PadBadge, useRoomPad } from "../features/room/RoomGamepad";
import { movePhraseFocus, type ChatPadAction, type ChatPadZone } from "../features/room/quick-chat-pad";
import type { PadFeedback } from "../features/room/room-gamepad-model";
import {
  QUICK_CHAT_CATEGORIES,
  QUICK_CHAT_MAX_MESSAGE_LENGTH,
  canAppendQuickChatPhrase,
  getQuickChatMessageLength,
  getQuickChatPhrase,
  joinQuickChatPhrases,
  removeLastQuickChatPhrase,
  validateQuickChatPhraseIds,
  type QuickChatMessage,
} from "../features/room/quick-chat";

export interface QuickChatProps {
  available: boolean;
  disabledReason?: string;
  inlineTriggerOnNarrowScreen?: boolean;
  messages: QuickChatMessage[];
  onSubmit: (input: { phraseIds: string[]; message: string }) => boolean;
  padRef?: Ref<QuickChatPad>;
}

export interface QuickChatPad {
  receive: (input: GamepadInput) => PadFeedback | void;
}

export function QuickChat({ available, disabledReason, inlineTriggerOnNarrowScreen, messages, onSubmit, padRef }: QuickChatProps) {
  const t = useText();
  function presetLabel(id: string, original: string) {
    const key = `chatPreset.${id}`;
    return isMessageKey(key) ? t(key) : original;
  }
  const pad = useRoomPad();
  const [mouseOpen, setMouseOpen] = useState(false);
  const isOpen = pad?.chatOpen ?? mouseOpen;
  const setIsOpen = pad?.setChatOpen ?? setMouseOpen;
  const triggerFocused = pad?.target === "chat";
  const [zone, setZone] = useState<ChatPadZone>("categories");
  const [action, setAction] = useState<ChatPadAction>("send");
  const [focusedPhrase, setFocusedPhrase] = useState(0);
  const [activeCategoryId, setActiveCategoryId] = useState<string>(QUICK_CHAT_CATEGORIES[0]?.id ?? "");
  const [phraseIds, setPhraseIds] = useState<string[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const categoriesRef = useRef<HTMLDivElement>(null);
  const phrasesRef = useRef<HTMLDivElement>(null);
  const targetX = useRef<number | null>(null);
  const chatFocused = pad?.chatFocused === true;
  const setChatGuide = pad?.setChatGuide;
  const hasDraft = phraseIds.length > 0;
  const activeCategory = QUICK_CHAT_CATEGORIES.find((category) => category.id === activeCategoryId) ?? QUICK_CHAT_CATEGORIES[0]!;
  const message = useMemo(() => joinQuickChatPhrases(phraseIds), [phraseIds]);
  const messageLength = getQuickChatMessageLength(message);
  const validation = validateQuickChatPhraseIds(phraseIds);
  const canSubmit = available && validation.ok;
  if (!isOpen && zone !== "categories") setZone("categories");
  else if (zone === "actions" && !hasDraft) setZone("phrases");

  useLayoutEffect(() => {
    if (!isOpen || !setChatGuide) return;
    setChatGuide({ zone, action, hasDraft });
    return () => setChatGuide(null);
  }, [isOpen, setChatGuide, zone, action, hasDraft]);

  useEffect(() => {
    if (!chatFocused) return;
    const button = zone === "categories"
      ? categoriesRef.current?.children.item(QUICK_CHAT_CATEGORIES.indexOf(activeCategory))
      : zone === "phrases" ? phrasesRef.current?.children.item(focusedPhrase) : null;
    button?.scrollIntoView?.({ block: "nearest" });
  }, [chatFocused, zone, activeCategory, focusedPhrase]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView?.({ behavior: "smooth" });
    }
  }, [isOpen, messages.length, messages[messages.length - 1]?.id]);

  function selectCategory(categoryId: string) {
    setActiveCategoryId(categoryId);
    setFocusedPhrase(0);
    targetX.current = null;
  }

  function enterPhrases() {
    setFocusedPhrase(0);
    targetX.current = null;
    setZone("phrases");
  }

  function enterActions() {
    if (!hasDraft) return;
    setAction("send");
    setZone("actions");
  }

  function appendPhrase(phraseId: string): boolean {
    if (!available || !canAppendQuickChatPhrase(phraseIds, phraseId)) return false;
    setSubmitError(null);
    setPhraseIds(current => canAppendQuickChatPhrase(current, phraseId) ? [...current, phraseId] : current);
    return true;
  }

  function removeLastPhrase(): void {
    setSubmitError(null);
    setPhraseIds((current) => removeLastQuickChatPhrase(current));
  }

  function submit(): boolean {
    if (!available) {
      setSubmitError(disabledReason ?? t("chat.unavailableError"));
      return false;
    }
    if (!validation.ok) {
      setSubmitError(validation.reason);
      return false;
    }

    const sent = onSubmit({ phraseIds, message: validation.message });
    if (!sent) {
      setSubmitError(t("chat.sendFailed"));
      return false;
    }

    setPhraseIds([]);
    setSubmitError(null);
    return true;
  }

  useImperativeHandle(padRef, () => ({
    receive(input) {
      if (!isOpen) return;
      if (input.kind === "move") {
        const { direction } = input;
        if (zone === "categories") {
          if (direction === "right") enterPhrases();
          if (direction === "up" || direction === "down") {
            const index = QUICK_CHAT_CATEGORIES.indexOf(activeCategory) + (direction === "up" ? -1 : 1);
            const next = QUICK_CHAT_CATEGORIES[index];
            if (next) selectCategory(next.id);
            else if (direction === "up") enterActions();
          }
        } else if (zone === "phrases") {
          const rects = Array.from(phrasesRef.current?.children ?? [], button => button.getBoundingClientRect());
          const move = movePhraseFocus(rects, focusedPhrase, direction, targetX.current);
          targetX.current = move.targetX;
          if (move.exit === "categories") setZone("categories");
          else if (move.exit === "actions") enterActions();
          else setFocusedPhrase(move.index);
        } else {
          if (direction === "left") setAction("remove");
          if (direction === "right") setAction("send");
          if (direction === "down") setZone("phrases");
        }
        return;
      }
      if (input.kind !== "press") return;
      if (input.action === "cancel") {
        if (hasDraft) removeLastPhrase();
        else setIsOpen(false);
        return "cancel";
      }
      if (input.action === "refresh") {
        if (hasDraft) return submit() ? "confirm" : "error";
        return;
      }
      if (zone === "categories") {
        enterPhrases();
      } else if (zone === "phrases") {
        const phrase = activeCategory.phrases[focusedPhrase];
        return phrase && appendPhrase(phrase.id) ? "stage" : "error";
      } else if (action === "send") {
        return submit() ? "confirm" : "error";
      } else {
        removeLastPhrase();
        return "cancel";
      }
    },
  }));

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className={`${pad?.inlineChat ? "gp-chat-inline" : "fixed bottom-6 right-6 z-50 p-4"} ${pad && !pad.inlineChat ? "gp-chat-wait-trigger" : ""} ${triggerFocused ? "gp-focused" : ""} flex items-center justify-center rounded-full border border-cyan-500 bg-[#252526] text-cyan-500 shadow-[0_0_15px_rgba(6,182,212,0.3)] transition-all hover:bg-cyan-500/10 ${!pad && inlineTriggerOnNarrowScreen ? "max-lg:relative max-lg:inset-auto max-lg:shrink-0 max-lg:self-center max-lg:p-2.5" : ""}`}
        title={t("chat.open")}
        aria-label={t("chat.open")}
      >
        <MessageSquare size={24} />
        {triggerFocused && <PadBadge />}
        {messages.length > 0 ? (
          <span className="absolute -right-2 -top-2 rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white animate-bounce">
            {t("chat.new")}
          </span>
        ) : null}
      </button>
    );
  }

  return (
    <section className={`fixed bottom-6 right-6 z-50 flex max-h-[600px] w-96 max-w-[calc(100%-3rem)] flex-col overflow-hidden rounded-2xl border border-cyan-500/30 bg-[#1a1a1b] shadow-[0_0_30px_rgba(0,0,0,0.8)] ${pad ? "gp-chat-drawer" : ""} ${pad?.chatFocused ? "gp-focused" : ""}`}>
      <div className="flex shrink-0 items-center justify-between border-b border-white/5 bg-[#252526] px-4 py-3">
        <div className="gp-chat-title relative flex items-center gap-2">
          <MessageSquare size={16} className="text-cyan-500" />
          <span className="text-sm font-black italic tracking-wider text-white">{t("chat.room")}</span>
          {chatFocused && <PadBadge />}
        </div>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          className="text-gray-400 transition-colors hover:text-white"
          title={t("chat.close")}
          aria-label={t("chat.close")}
        >
          <X size={18} />
        </button>
      </div>

      <div className="min-h-[200px] max-h-[300px] flex-1 space-y-3 overflow-y-auto p-4 custom-scrollbar">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-xs font-bold italic text-gray-500">
            <MessageSquare size={32} className="mb-2 opacity-20" />
            {t("chat.noMessages")}
          </div>
        ) : (
          messages.map((entry) => (
            <div key={entry.id} className="flex flex-col items-start">
              <span className="mb-0.5 px-1 text-[10px] font-bold text-gray-500">{entry.displayName}</span>
              <div className="rounded-2xl rounded-tl-sm border border-white/10 bg-[#252526] px-3 py-2 text-sm text-white">
                {entry.message}
              </div>
            </div>
          ))
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="flex shrink-0 flex-col border-t border-white/5 bg-[#0f0f10]">
        <div className="flex items-center gap-2 border-b border-white/5 p-3">
          <div className="flex h-10 flex-1 items-center justify-between overflow-hidden rounded-xl border border-white/10 bg-[#1a1a1b] px-3 py-2 text-sm font-bold text-white">
            <div className="flex flex-1 flex-wrap items-center gap-1 overflow-hidden pr-2">
              {phraseIds.length === 0 ? (
                <span className="text-gray-600">{t("chat.selectPhrase")}</span>
              ) : (
                phraseIds.map((phraseId, index) => {
                  const phrase = getQuickChatPhrase(phraseId);
                  return phrase ? (
                    <span
                      key={`${phraseId}-${index}`}
                      className="whitespace-nowrap rounded-sm bg-cyan-500/20 px-1.5 py-0.5 text-[11px] text-cyan-400"
                    >
                      {presetLabel(phrase.id, phrase.text)}
                    </span>
                  ) : null;
                })
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2 text-[10px]">
              <span className={messageLength > QUICK_CHAT_MAX_MESSAGE_LENGTH ? "text-red-500" : "text-gray-400"}>
                {messageLength}/{QUICK_CHAT_MAX_MESSAGE_LENGTH}
              </span>
              {hasDraft ? (
                <button
                  type="button"
                  onClick={removeLastPhrase}
                  className={`text-gray-400 hover:text-red-400 ${chatFocused && zone === "actions" && action === "remove" ? "gp-focused" : ""}`}
                  title={t("chat.undo")}
                  aria-label={t("chat.undo")}
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={() => submit()}
            disabled={!canSubmit}
            className={`gp-chat-send shrink-0 rounded-xl bg-cyan-500 p-2.5 text-black transition-colors hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50 ${chatFocused && zone === "actions" && action === "send" ? "gp-focused" : ""}`}
            title={t("settings.send")}
            aria-label={t("settings.send")}
          >
            <Send size={18} />
          </button>
        </div>

        {submitError ? <p className="px-3 pt-2 text-[10px] font-bold text-red-400">{submitError}</p> : null}
        {!available ? <p className="px-3 pt-2 text-[10px] font-bold text-gray-500">{disabledReason ?? t("chat.unavailable")}</p> : null}

        <div className="flex h-40">
          <div ref={categoriesRef} className="w-1/3 overflow-y-auto border-r border-white/5 bg-[#1a1a1b] custom-scrollbar">
            {QUICK_CHAT_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                onClick={() => selectCategory(category.id)}
                className={`w-full truncate border-l-2 px-3 py-2 text-left text-[11px] font-bold transition-colors ${
                  category.id === activeCategory.id
                    ? "border-cyan-500 bg-cyan-500/10 text-cyan-400"
                    : "border-transparent text-gray-400 hover:bg-white/5"
                } ${chatFocused && zone === "categories" && category.id === activeCategory.id ? "gp-focused" : ""}`}
              >
                {presetLabel(category.id, category.label)}
              </button>
            ))}
          </div>
          <div className="w-2/3 overflow-y-auto p-2 custom-scrollbar">
            <div ref={phrasesRef} className="flex flex-wrap gap-1.5">
              {activeCategory.phrases.map((phrase, index) => {
                const phraseId = phrase.id;
                const disabled = !available || !canAppendQuickChatPhrase(phraseIds, phraseId);
                return (
                  <button
                    key={phraseId}
                    type="button"
                    onClick={() => appendPhrase(phraseId)}
                    disabled={disabled}
                    className={`rounded-lg border border-white/5 bg-[#252526] px-2.5 py-1.5 text-[11px] font-bold text-white transition-colors hover:border-cyan-500/50 hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-30 ${chatFocused && zone === "phrases" && index === focusedPhrase ? "gp-focused" : ""}`}
                  >
                    {presetLabel(phrase.id, phrase.text)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
