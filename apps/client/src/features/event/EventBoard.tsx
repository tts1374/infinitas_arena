import type { ReactNode } from "react";

const PLAYERS_PER_COLUMN = 10;

export function BoardRank({ rank, label }: { rank: number | null; label?: string }) {
  return <span className="rank-badge mono" data-rank={rank} aria-label={label}>{rank === null ? "—" : `#${rank}`}</span>;
}

export function BoardGrid<T>({ entries, renderRow, columnHeading }: {
  entries: readonly T[];
  renderRow: (entry: T) => ReactNode;
  columnHeading?: ReactNode;
}) {
  const left = entries.slice(0, PLAYERS_PER_COLUMN);
  const right = entries.slice(PLAYERS_PER_COLUMN, 2 * PLAYERS_PER_COLUMN);
  return <div className="board-event-grid">
    {[left, right].map((column, index) => <div key={index} className="board-event-column">
      {column.length > 0 && columnHeading}
      {column.map(renderRow)}
    </div>)}
  </div>;
}

export function BoardWideBar({ fill }: { fill: number | null }) {
  return <div className="board-wide-bar" aria-hidden="true">
    {fill !== null && <div className="board-wide-bar-fill" style={{ transform: `scaleX(${fill})` }} />}
  </div>;
}

export function BoardPointsRow({ rank, name, points, self, action, status }: {
  rank: number | null;
  name: ReactNode;
  points: number;
  self?: boolean;
  action?: ReactNode;
  status?: ReactNode;
}) {
  return <div className="board-event-pt-row" data-self={self}>
    <BoardRank rank={rank} />
    <span className="board-event-name truncate">{name}</span>
    {status}
    <span className="board-event-points mono">{points} pt</span>
    {action}
  </div>;
}
