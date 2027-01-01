import { translate, useText } from "../i18n";
import { HOST_EVENT_NAME_MAX_LENGTH, JOIN_CODE_CHARSET, JOIN_CODE_LENGTH, type EventRoomSettings } from "@infinitas/shared";
import { EventForm, EventFormNotice, EventJoinCodeField, eventFieldLabelClass, eventInputClass, type EventFormError } from "../features/event/EventForm";
import { validateEventName } from "../features/event/event-name";

export const INITIAL_EVENT_DRAFT: EventRoomSettings = {
  event_name: "", event_type: "CASUAL", host_plays: false, play_style: "SP", win_metric: "SCORE", visibility: "PRIVATE", join_code: "",
};

const participationOptions = [
  { plays: true, value: "play", label: translate("eventCreate.playAsHost") },
  { plays: false, value: "host-only", label: translate("eventCreate.hostOnly") },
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
  const t = useText();
  const codeInvalid = draft.join_code.length > 0
    && (draft.join_code.length !== JOIN_CODE_LENGTH || [...draft.join_code].some((character) => !JOIN_CODE_CHARSET.includes(character)));
  const validation = validateEventName(draft.event_name)
    ?? (codeInvalid ? t("eventCreate.invalidCode", { length: JOIN_CODE_LENGTH }) : null);
  const needsSource = draft.host_plays && !sourceReady;
  const tournament = draft.event_type === "TOURNAMENT";

  return (
    <EventForm
      title={t("eventCreate.create")}
      intro={t("eventCreate.description")}
      submitLabel={busy ? t("eventCreate.creating") : t("eventCreate.create")}
      canSubmit={!busy && identityReady && !needsSource && validation === null}
      onSubmit={onSubmit}
      onBack={onBack}
    >
      <div className={eventFieldLabelClass}>
        <label htmlFor="event-name">{t("eventCreate.name")}</label>
        <input
          id="event-name"
          className={eventInputClass}
          value={draft.event_name}
          maxLength={HOST_EVENT_NAME_MAX_LENGTH}
          aria-describedby="event-name-hint"
          onChange={(event) => onChange({ ...draft, event_name: event.currentTarget.value })}
        />
        <span id="event-name-hint" className="text-xs font-normal text-gray-400">
          {t("eventCreate.nameHint", { max: HOST_EVENT_NAME_MAX_LENGTH })}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <label className={`${eventFieldLabelClass} col-span-2 sm:col-span-1`}>
          {t("eventCreate.type")}
          <select className={eventInputClass} value={draft.event_type} aria-describedby="event-type-hint" onChange={(event) => onChange({ ...draft, event_type: event.currentTarget.value as EventRoomSettings["event_type"] })}>
            <option value="CASUAL">{t("event.groupPlay")}</option>
            <option value="TOURNAMENT">{t("event.tournament")}</option>
          </select>
        </label>
        <label className={eventFieldLabelClass}>
          {t("eventCreate.style")}
          <select className={eventInputClass} value={draft.play_style} onChange={(event) => onChange({ ...draft, play_style: event.currentTarget.value as EventRoomSettings["play_style"] })}>
            <option value="SP">SP</option>
            <option value="DP">DP</option>
          </select>
        </label>
        <label className={eventFieldLabelClass}>
          {t("eventCreate.ranking")}
          <select className={eventInputClass} value={draft.win_metric} onChange={(event) => onChange({ ...draft, win_metric: event.currentTarget.value as EventRoomSettings["win_metric"] })}>
            <option value="SCORE">EX SCORE</option>
            <option value="MISSCOUNT">BP</option>
          </select>
        </label>
      </div>
      <p id="event-type-hint" className="rounded-lg bg-[#1a1a1e] px-3 py-2 text-xs leading-relaxed text-gray-300">
        {tournament
          ? t("eventCreate.tournamentRules")
          : t("eventCreate.groupRules")}
      </p>
      <div className="grid gap-5 lg:grid-cols-2">
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-bold text-gray-200">{t("eventCreate.hostRole")}</legend>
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
          hint={t("eventCreate.codeHint", { length: JOIN_CODE_LENGTH })}
          optional
        />
      </div>
      {!identityReady || needsSource || validation || error ? (
        <div className="grid items-start gap-3 lg:grid-cols-[repeat(auto-fit,minmax(17rem,1fr))]">
          {!identityReady ? <EventFormNotice message={t("event.requiresName")} /> : null}
          {identityReady && needsSource ? <EventFormNotice message={t("eventCreate.requiresTracker")} /> : null}
          {validation ? <EventFormNotice message={validation} urgent /> : null}
          {error ? <EventFormNotice {...error} urgent /> : null}
        </div>
      ) : null}
    </EventForm>
  );
}
