import { useText } from "../../i18n";
import { memo, useEffect, useState, type ReactNode } from "react";
import { Board } from "./overlay-board";
import { isOverlayLite } from "./overlay-layout";
import {
  eventRows, hostPageCount, modeLabels, roundLabel, ruleLabels,
  sortOverall, sortTrack, trackProgressRatio,
} from "./overlay-panel-model";
import { Difference, Rank, Score } from "./overlay-track-display";
import type { OverlayPlayer, OverlayRule, OverlaySnapshot } from "./overlay-snapshot";

const HOST_PAGE_MS = 5_000;

function Caption({ title, tag, overall = false }: { title: string; tag: string; overall?: boolean }) {
  return <h2 className="section-caption">
    {title}
    <span className={`axis-tag ${overall ? "axis-overall" : "axis-track"}`}>{tag}</span>
  </h2>;
}

const Standing = memo(function Standing({ name, isSelf, totalRank, totalPoints, event = false }: {
  name: string; isSelf: boolean; totalRank: number; totalPoints: number; event?: boolean;
}) {
  return <div className={event ? "event-pt-row" : "standing-row"} data-self={isSelf}>
    <Rank rank={totalRank} />
    <span className="player-name truncate">{name}</span>
    <span className="pts-text mono">{totalPoints} pt</span>
  </div>;
});

function ScoreBar({ player, max, rule, horizontal = false }: {
  player: OverlayPlayer;
  max: number;
  rule: OverlayRule;
  horizontal?: boolean;
}) {
  const ratio = trackProgressRatio(player.trackMetricValue, max, rule);
  const transform = horizontal ? `scaleX(${ratio})` : `scaleY(${ratio})`;
  return <div className="score-bar-track" aria-hidden="true">
    {player.trackMetricValue !== null && <div className="score-bar-fill" style={{ transform }} />}
  </div>;
}

function SmallRoom({ snapshot, showTrack, max }: {
  snapshot: OverlaySnapshot;
  showTrack: boolean;
  max: number;
}) {
  const t = useText();
  const { players, live, phase, rule } = snapshot;
  return <>
    {showTrack && <section className="track-section" data-zone="this-track-live">
      <Caption title={`THIS TRACK — ${ruleLabels[rule]}`} tag={live.shutterHeld || phase === "RESULT" ? "FINAL TRACK" : "LIVE"} />
      {live.spoilerProtected ? <p className="waiting">{t("overlay.waitingToPlay")}</p> :
        <div className="bars-grid" data-columns={players.length <= 2 ? 2 : 4}>
          {sortTrack(players).map(player =>
            <div className="bar-column" data-self={player.isSelf} key={player.id}>
              <span className="track-rank mono">{player.trackRank === null ? "—" : `#${player.trackRank}`}</span>
              <Score player={player} />
              <ScoreBar player={player} max={max} rule={rule} />
              <span className="player-name truncate">{player.name}</span>
              <Difference player={player} rule={rule} />
            </div>)}
        </div>}
    </section>}
    <section className="standings-section" data-zone="overall-standings">
      <Caption title="OVERALL STANDINGS" tag="TOTAL PT" overall />
      <div className="rows">{sortOverall(players).map(({ id, name, isSelf, totalRank, totalPoints }) =>
        <Standing key={id} name={name} isSelf={isSelf} totalRank={totalRank} totalPoints={totalPoints} />)}</div>
    </section>
  </>;
}

function EventTrackRow({ player, max, rule }: { player: OverlayPlayer; max: number; rule: OverlayRule }) {
  return <div className="event-track-row" data-self={player.isSelf} data-rank={player.trackRank}>
    <div className="event-track-top">
      <Rank rank={player.trackRank} />
      <span className="player-name truncate">{player.name}</span>
      <Score player={player} />
      <Difference player={player} rule={rule} />
      <span className="pt-chip mono">TOT {player.totalPoints}pt</span>
    </div>
    <ScoreBar player={player} max={max} rule={rule} horizontal />
  </div>;
}

function EventRoom({ snapshot, showTrack, max }: {
  snapshot: OverlaySnapshot;
  showTrack: boolean;
  max: number;
}) {
  const t = useText();
  const { players, rule, live, phase } = snapshot;
  const hasSelf = players.some(player => player.isSelf);
  const waiting = showTrack && live.spoilerProtected;
  const pageCount = hasSelf || waiting ? 1 : hostPageCount(players.length);
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (pageCount <= 1) return;
    const timer = setInterval(() => setPage(current => (current + 1) % pageCount), HOST_PAGE_MS);
    return () => clearInterval(timer);
  }, [pageCount]);

  const sorted = showTrack ? sortTrack(players) : sortOverall(players);
  const { fixed, caption, rest } = eventRows(sorted, page % pageCount);
  const renderRow = (player: OverlayPlayer): ReactNode => showTrack
    ? <EventTrackRow key={player.id} player={player} max={max} rule={rule} />
    : <Standing key={player.id} name={player.name} isSelf={player.isSelf} totalRank={player.totalRank}
        totalPoints={player.totalPoints} event />;
  const ruleText = ruleLabels[rule];
  const tag = live.shutterHeld || phase === "RESULT" ? "FINAL TRACK" : ruleText;
  return <>
    <section className="event-section" data-zone={showTrack ? "event-track" : "event-overall"}>
      <Caption title={showTrack ? `THIS TRACK — ${ruleText} (2s AGG)` : "OVERALL STANDINGS — TOTAL PT"}
        tag={showTrack ? tag : "TOTAL PT (NO BAR)"} overall={!showTrack} />
      {waiting ? <p className="waiting">{t("overlay.waitingToPlay")}</p> : <div className="rows">
        {fixed.map(renderRow)}
        {caption && <div className="event-separator">{caption}</div>}
        {rest.map(renderRow)}
      </div>}
    </section>
    <footer className="event-footer">
      <span>{hasSelf ? "TOP 5 + SELF PINNED" : "HOST FALLBACK: TOP 3 + PAGED"}</span>
      <span>{showTrack ? `BAR = ${ruleText}` : "OVERALL PT TABLE"}</span>
    </footer>
  </>;
}

function Panel({ snapshot, lite }: { snapshot: OverlaySnapshot; lite: boolean }) {
  const { roomMode, phase, rule, track, players } = snapshot;
  const event = roomMode === "HOST_EVENT" || players.length > 4;
  const showTrack = phase === "PLAYING" || phase === "RESULT";
  const max = Math.max(1, ...players.map(player => player.trackMetricValue ?? 0));
  const round = roundLabel(snapshot);
  return <main className="panel-shell" data-lite={lite || undefined}>
    <header className="panel-header">
      <div className="header-group">
        <span className="badge mode-badge">{modeLabels[roomMode]}</span>
        {round && <span className="panel-round mono">{round}</span>}
      </div>
      <div className="header-group">
        {phase === "PLAYING" ? <span className="badge live-badge">LIVE</span> : <span className="badge phase-badge">{phase}</span>}
        <span className="badge rule-badge">{ruleLabels[rule]}</span>
      </div>
    </header>
    {track && <section className="panel-track">
      <h1 className="track-title truncate">{track.title}</h1>
      <div className="track-meta">
        <span className="difficulty-pill">{track.difficulty} Lv.{track.level}</span>
        {track.pickedByName && <span className="truncate">PICK: {track.pickedByName}</span>}
      </div>
    </section>}
    {event ? <EventRoom key={`${roomMode}:${phase}:${snapshot.round.current}:${track?.title}`}
      snapshot={snapshot} showTrack={showTrack} max={max} />
      : <SmallRoom snapshot={snapshot} showTrack={showTrack} max={max} />}
  </main>;
}

export function OverlayView({ snapshot, options }: { snapshot: OverlaySnapshot | null; options: URLSearchParams }) {
  const t = useText();
  if (!snapshot?.active || snapshot.phase === "IDLE") {
    return options.get("debug") === "1" ? <p className="overlay-note">{t("overlay.waitingToStart")}</p> : null;
  }
  const lite = isOverlayLite(options);
  if (options.get("layout") === "board") return <Board snapshot={snapshot} lite={lite} />;
  return <Panel snapshot={snapshot} lite={lite} />;
}
