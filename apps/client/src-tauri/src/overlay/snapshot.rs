use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Deserialize, Serialize)]
enum RoomMode {
    #[serde(rename = "ARENA")]
    Arena,
    #[serde(rename = "BPL")]
    Bpl,
    #[serde(rename = "BPL4")]
    Bpl4,
    #[serde(rename = "HOST_EVENT")]
    HostEvent,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
enum Rule {
    ExScore,
    MissCount,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
enum Phase {
    Idle,
    Lobby,
    Selecting,
    Playing,
    Result,
    Final,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Round {
    // Keep both JSON fields required while allowing an explicit null.
    #[serde(deserialize_with = "Deserialize::deserialize")]
    current: Option<u32>,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    total: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    label: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Track {
    title: String,
    difficulty: String,
    level: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    picked_by_player_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    picked_by_name: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Live {
    enabled: bool,
    spoiler_protected: bool,
    shutter_held: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reference_player_id: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Player {
    id: String,
    name: String,
    is_self: bool,
    total_rank: u32,
    total_points: u64,
    track_rank: Option<u32>,
    track_metric_value: Option<u64>,
    track_metric_diff: Option<i64>,
    track_progress_ratio: f64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct OverlaySnapshot {
    version: u8,
    updated_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    locale: Option<OverlayLocale>,
    active: bool,
    room_mode: RoomMode,
    rule: Rule,
    phase: Phase,
    round: Round,
    track: Option<Track>,
    live: Live,
    players: Vec<Player>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum OverlayLocale {
    Ja,
    En,
    Ko,
}

impl OverlaySnapshot {
    pub fn idle() -> Self {
        Self {
            version: 1,
            updated_at: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            locale: None,
            active: false,
            room_mode: RoomMode::Arena,
            rule: Rule::ExScore,
            phase: Phase::Idle,
            round: Round {
                current: Some(0),
                total: Some(0),
                label: None,
            },
            track: None,
            live: Live {
                enabled: false,
                spoiler_protected: false,
                shutter_held: false,
                reference_player_id: None,
            },
            players: Vec::new(),
        }
    }

    pub fn sanitize(self) -> Result<Self, String> {
        if self.version != 1 || (self.phase == Phase::Idle && self.active) {
            return Err("Invalid overlay snapshot.".into());
        }
        if self.active {
            Ok(self)
        } else {
            Ok(Self {
                updated_at: self.updated_at,
                locale: self.locale,
                ..Self::idle()
            })
        }
    }
}
