import { translate } from "../../i18n";
import { HOST_EVENT_NAME_MAX_LENGTH, type EventRoomSettings } from "@infinitas/shared";

export function validateEventName(value: string): string | null {
  if (value.length > HOST_EVENT_NAME_MAX_LENGTH) return translate("event.nameLimit", { max: HOST_EVENT_NAME_MAX_LENGTH });
  if (/\r|\n/.test(value)) return translate("event.nameNoNewlines");
  return null;
}

export function displayEventName(settings: Pick<EventRoomSettings, "event_name" | "event_type" | "play_style">): string {
  if (settings.event_name.trim().length > 0) return settings.event_name;
  return `${settings.event_type === "TOURNAMENT" ? translate("event.tournament") : translate("event.groupPlay")} ${settings.play_style}`;
}
