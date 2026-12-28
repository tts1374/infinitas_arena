import { JOIN_CODE_CHARSET, JOIN_CODE_LENGTH } from "@infinitas/shared";
import { EventForm, EventFormNotice, EventJoinCodeField, eventFieldLabelClass, eventInputClass, type EventFormError } from "../features/event/EventForm";
import { describeEventRoomError, isEventVersionMismatch } from "../features/event/event-presentation";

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
  const validCode = draft.joinCode.length === JOIN_CODE_LENGTH && [...draft.joinCode].every((character) => JOIN_CODE_CHARSET.includes(character));
  const errorMessage = error?.detail && isEventVersionMismatch(error.detail)
    ? describeEventRoomError("PROTOCOL_MISMATCH", error.detail).guidance
    : error?.message;

  return (
    <EventForm
      title="開催へ参加"
      intro="Hostから共有された開催IDと参加コードを入力してください。"
      submitLabel={busy ? "開催へ接続中…" : "開催へ参加"}
      canSubmit={!busy && identityReady && available && draft.roomId.trim().length > 0 && validCode}
      onSubmit={onJoin}
      onBack={onBack}
    >
      <label className={eventFieldLabelClass}>
        開催ID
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
        hint={`半角英数字${JOIN_CODE_LENGTH}文字（I・O・0・1を除く）`}
        disabled={busy}
      />
      {!identityReady ? <EventFormNotice message="設定画面でDJ NAMEを登録してください。" /> : null}
      {!available ? <EventFormNotice message="アプリを最新版に更新し、合同・大会画面で受付状況を確認してください。現在は開催への参加ができません。" /> : null}
      {error && errorMessage ? <EventFormNotice {...error} message={errorMessage} urgent /> : null}
    </EventForm>
  );
}
