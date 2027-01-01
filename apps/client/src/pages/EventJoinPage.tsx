import { useText } from "../i18n";
import { JOIN_CODE_CHARSET, JOIN_CODE_LENGTH } from "@infinitas/shared";
import { EventForm, EventFormNotice, EventJoinCodeField, eventFieldLabelClass, eventInputClass, type EventFormError } from "../features/event/EventForm";

export interface EventJoinDraft { roomId: string; joinCode: string }

export function EventJoinPage({ draft, onChange, identityReady, available, busy, error, onJoin, onBack }: {
  draft: EventJoinDraft;
  onChange: (draft: EventJoinDraft) => void;
  identityReady: boolean;
  available: boolean;
  busy: boolean;
  error: EventFormError | null;
  onJoin: () => void;
  onBack: () => void;
}) {
  const t = useText();
  const validCode = draft.joinCode.length === JOIN_CODE_LENGTH && [...draft.joinCode].every((character) => JOIN_CODE_CHARSET.includes(character));

  return (
    <EventForm
      title={t("eventEntry.join")}
      intro={t("eventJoin.description")}
      submitLabel={busy ? t("eventJoin.connecting") : t("eventEntry.join")}
      canSubmit={!busy && identityReady && available && draft.roomId.trim().length > 0 && validCode}
      onSubmit={onJoin}
      onBack={onBack}
    >
      <label className={eventFieldLabelClass}>
        {t("event.id")}
        <input
          className={eventInputClass}
          value={draft.roomId}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          onChange={(event) => onChange({ ...draft, roomId: event.currentTarget.value })}
        />
      </label>
      <EventJoinCodeField
        value={draft.joinCode}
        onChange={(joinCode) => onChange({ ...draft, joinCode })}
        hint={t("eventJoin.codeHint", { length: JOIN_CODE_LENGTH })}
        disabled={busy}
      />
      {!identityReady ? <EventFormNotice message={t("event.requiresName")} /> : null}
      {!available ? <EventFormNotice message={t("eventJoin.updateNeeded")} /> : null}
      {error ? <EventFormNotice {...error} urgent /> : null}
    </EventForm>
  );
}
