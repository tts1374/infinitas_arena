import { HOST_EVENT_NAME_MAX_LENGTH, JOIN_CODE_CHARSET, JOIN_CODE_LENGTH, type EventRoomSettings } from "@infinitas/shared";
import { EventForm, EventFormNotice, EventJoinCodeField, eventFieldLabelClass, eventInputClass, type EventFormError } from "../features/event/EventForm";
import { validateEventName } from "../features/event/event-name";

export const INITIAL_EVENT_DRAFT: EventRoomSettings = {
  event_name: "", event_type: "CASUAL", host_plays: false, play_style: "SP", win_metric: "SCORE", visibility: "PRIVATE", join_code: "",
};

const participationOptions = [
  { plays: true, value: "play", label: "自分もプレーする" },
  { plays: false, value: "host-only", label: "進行だけ担当する（プレーしない）" },
];

export function EventCreatePage({ draft, onChange, busy, error, identityReady, sourceReady, onSubmit, onBack }: {
  draft: EventRoomSettings;
  onChange: (draft: EventRoomSettings) => void;
  busy: boolean;
  error: EventFormError | null;
  identityReady: boolean;
  sourceReady: boolean;
  onSubmit: () => void;
  onBack: () => void;
}) {
  const codeInvalid = draft.join_code.length > 0
    && (draft.join_code.length !== JOIN_CODE_LENGTH || [...draft.join_code].some((character) => !JOIN_CODE_CHARSET.includes(character)));
  const validation = validateEventName(draft.event_name)
    ?? (codeInvalid ? `参加コードは半角英数字の${JOIN_CODE_LENGTH}文字で入力してください（I・O・0・1は使えません）。` : null);
  const needsSource = draft.host_plays && !sourceReady;
  const tournament = draft.event_type === "TOURNAMENT";

  return (
    <EventForm
      title="待機室を作成"
      intro="作成後に参加者を招待し、待機室から開催を開始します。"
      submitLabel={busy ? "作成中…" : "待機室を作成"}
      canSubmit={!busy && identityReady && !needsSource && validation === null}
      onSubmit={onSubmit}
      onBack={onBack}
    >
      <div className={eventFieldLabelClass}>
        <label htmlFor="event-name">開催名（空欄可）</label>
        <input
          id="event-name"
          className={eventInputClass}
          value={draft.event_name}
          maxLength={HOST_EVENT_NAME_MAX_LENGTH}
          aria-describedby="event-name-hint"
          onChange={(event) => onChange({ ...draft, event_name: event.currentTarget.value })}
        />
        <span id="event-name-hint" className="text-xs font-normal text-gray-400">
          {HOST_EVENT_NAME_MAX_LENGTH}文字以内・改行不可。空欄の場合は開催タイプとプレースタイルが名前になります。
        </span>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <label className={`${eventFieldLabelClass} col-span-2 sm:col-span-1`}>
          開催タイプ
          <select className={eventInputClass} value={draft.event_type} aria-describedby="event-type-hint" onChange={(event) => onChange({ ...draft, event_type: event.currentTarget.value as EventRoomSettings["event_type"] })}>
            <option value="CASUAL">合同プレー</option>
            <option value="TOURNAMENT">大会</option>
          </select>
        </label>
        <label className={eventFieldLabelClass}>
          プレースタイル
          <select className={eventInputClass} value={draft.play_style} onChange={(event) => onChange({ ...draft, play_style: event.currentTarget.value as EventRoomSettings["play_style"] })}>
            <option value="SP">SP</option>
            <option value="DP">DP</option>
          </select>
        </label>
        <label className={eventFieldLabelClass}>
          順位の決め方
          <select className={eventInputClass} value={draft.win_metric} onChange={(event) => onChange({ ...draft, win_metric: event.currentTarget.value as EventRoomSettings["win_metric"] })}>
            <option value="SCORE">EXスコア</option>
            <option value="MISSCOUNT">ミスカウント</option>
          </select>
        </label>
      </div>
      <p id="event-type-hint" className="rounded-lg bg-[#1a1a1e] px-3 py-2 text-xs leading-relaxed text-gray-300">
        {tournament
          ? "大会は開始時の参加人数で順位の配点が決まります。開始後は新しい参加者を追加できません。"
          : "合同プレーは途中から参加でき、曲ごとに順位が決まります。総合ポイントの集計はありません。"}
      </p>
      <div className="grid gap-5 lg:grid-cols-2">
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-bold text-gray-200">自分の参加</legend>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
            {participationOptions.map((option) => (
              <label
                key={option.value}
                className={`flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm font-bold ${draft.host_plays === option.plays ? "border-cyan-400/60 bg-cyan-400/10 text-cyan-100" : "border-white/10 bg-[#1a1a1e] text-gray-200 hover:border-white/30"}`}
              >
                <input type="radio" name="event-host-participation" value={option.value} checked={draft.host_plays === option.plays} onChange={() => onChange({ ...draft, host_plays: option.plays })} className="h-4 w-4 shrink-0 accent-cyan-400" />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>
        <EventJoinCodeField
          value={draft.join_code}
          onChange={(join_code) => onChange({ ...draft, join_code })}
          hint={`指定する場合は半角英数字${JOIN_CODE_LENGTH}文字（I・O・0・1を除く）。`}
          optional
        />
      </div>
      {!identityReady || needsSource || validation || error ? (
        <div className="grid items-start gap-3 lg:grid-cols-[repeat(auto-fit,minmax(17rem,1fr))]">
          {!identityReady ? <EventFormNotice message="設定画面でDJ NAMEを登録してください。" /> : null}
          {identityReady && needsSource ? <EventFormNotice message="自分もプレーする場合は、設定画面で連携ツールを設定してください。" /> : null}
          {validation ? <EventFormNotice message={validation} urgent /> : null}
          {error ? <EventFormNotice {...error} urgent /> : null}
        </div>
      ) : null}
    </EventForm>
  );
}
