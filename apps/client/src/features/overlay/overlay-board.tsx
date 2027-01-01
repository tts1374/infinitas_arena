import { useText } from "../../i18n";
import { BoardGrid, BoardPointsRow, BoardWideBar } from "../event/EventBoard";
import { modeLabels, roundLabel, ruleLabels, sortOverall, sortTrack } from "./overlay-panel-model";
import type { OverlayPlayer, OverlayRule, OverlaySnapshot } from "./overlay-snapshot";
import { Difference, Rank, Score } from "./overlay-track-display";

function BoardHeader({ snapshot, trackPhase }: { snapshot: OverlaySnapshot; trackPhase: boolean }) {
  const t = useText();
  const { roomMode, phase, rule, track, live } = snapshot;
  const round = roundLabel(snapshot);
  const isLive = trackPhase && live.enabled && !live.spoilerProtected;

  return <header className="board-header">
    <div className="board-header-left">
      <span className="badge mode-badge">{modeLabels[roomMode]}</span>
      {round && <span className="board-round mono">{round}</span>}
    </div>
    <div className="board-heading">
      <h1 className="board-title truncate">
        {trackPhase ? track?.title ?? t("overlay.checkingTrack") : "OVERALL STANDINGS — TOTAL POINTS"}
      </h1>
      {trackPhase && track && <div className="board-track-meta">
        <span className="difficulty-pill">{track.difficulty} Lv.{track.level}</span>
        {track.pickedByName && <span className="truncate">PICK: {track.pickedByName}</span>}
      </div>}
    </div>
    <div className="board-header-right">
      {trackPhase ? <span className="badge rule-badge">{ruleLabels[rule]}</span>
        : <span className="badge board-total-badge">TOTAL PT</span>}
      {isLive ? <span className="badge live-badge">
        LIVE{roomMode === "HOST_EVENT" && <span className="board-live-detail">{t("overlay.eventRefresh")}</span>}
        {live.shutterHeld && <span className="board-live-detail">{t("overlay.scoreHeld")}</span>}
      </span> : <span className="badge phase-badge">{trackPhase && live.spoilerProtected ? t("overlay.waitingToPlayShort") : phase}</span>}
    </div>
  </header>;
}

function EventTrackCard({ player, rule, visible }: { player: OverlayPlayer; rule: OverlayRule; visible: boolean }) {
  const rank = visible ? player.trackRank : null;
  return <div className="board-event-card" data-rank={rank} data-self={player.isSelf}>
    <div className="board-event-card-top">
      <Rank rank={rank} />
      <span className="board-event-name truncate">{player.name}</span>
      <Score player={player} visible={visible} />
      <Difference player={player} rule={rule} visible={visible} />
      <span className="pt-chip board-point-chip mono">TOT {player.totalPoints}pt</span>
    </div>
    {visible && <BoardWideBar fill={player.trackMetricValue === null ? null : player.trackProgressRatio} />}
  </div>;
}

function EventBoard({ players, rule, trackPhase, trackVisible }: {
  players: OverlayPlayer[];
  rule: OverlayRule;
  trackPhase: boolean;
  trackVisible: boolean;
}) {
  return <BoardGrid entries={players} renderRow={player => trackPhase
    ? <EventTrackCard key={player.id} player={player} rule={rule} visible={trackVisible} />
    : <BoardPointsRow key={player.id} rank={player.totalRank} name={player.name} points={player.totalPoints} />} />;
}

function StageCard({ player, rule, trackVisible, slot }: {
  player: OverlayPlayer;
  rule: OverlayRule;
  trackVisible: boolean;
  slot: number;
}) {
  const rank = trackVisible ? player.trackRank : null;
  const hasScore = trackVisible && player.trackMetricValue !== null;
  return <div className="board-stage-card" data-player-slot={slot}>
    <div className="board-stage-track">
      <div className="board-meter" data-inactive={!hasScore} aria-hidden="true">
        <div className="board-meter-fill" style={{ height: `${hasScore ? player.trackProgressRatio * 100 : 0}%` }} />
      </div>
      <div className="board-stage-score">
        <div className="board-stage-name truncate">{player.name}</div>
        <div className="board-stage-label">THIS TRACK{rank !== null && ` #${rank}`} • {ruleLabels[rule]}</div>
        <div className="board-stage-score-line">
          <Score player={player} visible={trackVisible} />
          <Difference player={player} rule={rule} visible={trackVisible} />
        </div>
      </div>
    </div>
    <div className="board-stage-total">
      <div className="board-stage-label">TOTAL PT</div>
      <div className="board-stage-points mono">{player.totalPoints} pt</div>
      <div className="board-stage-overall mono">OVERALL #{player.totalRank}</div>
    </div>
  </div>;
}

export function Board({ snapshot }: { snapshot: OverlaySnapshot }) {
  const { phase, live, roomMode, rule, players } = snapshot;
  const trackPhase = phase === "PLAYING" || phase === "RESULT";
  const trackVisible = trackPhase && !live.spoilerProtected;
  const sorted = trackVisible ? sortTrack(players) : sortOverall(players);
  const isEvent = roomMode === "HOST_EVENT" || players.length > 4;
  return <main className="board-shell">
    <BoardHeader snapshot={snapshot} trackPhase={trackPhase} />
    {isEvent ? <EventBoard players={sorted} rule={rule} trackPhase={trackPhase} trackVisible={trackVisible} />
      : <>
        <div className="board-stage-middle" aria-hidden="true" />
        <div className="board-stage-bottom" data-columns={players.length <= 2 ? 2 : 4}>
          {sorted.map(player => <StageCard key={player.id} player={player} rule={rule}
            trackVisible={trackVisible} slot={players.indexOf(player) + 1} />)}
        </div>
      </>}
  </main>;
}
