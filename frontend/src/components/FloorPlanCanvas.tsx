import { useMemo } from 'react';
import { heatFillColor, heatStrokeColor, type TableStats } from '../lib/hallMath';
import type { RivalEdge, Snapshot } from '../lib/types';
import type { OverlayState } from './ControlRail';

interface FloorPlanCanvasProps {
  snapshot: Snapshot | null;
  tableStats: Map<string, TableStats>;
  rivalEdges: RivalEdge[];
  overlays: OverlayState;
  selectedTableId: string | null;
  searchQuery: string;
  isDark: boolean;
  onSelectTable: (tableId: string) => void;
  onCreatePlan: () => void;
}

export function FloorPlanCanvas({
  snapshot,
  tableStats,
  rivalEdges,
  overlays,
  selectedTableId,
  searchQuery,
  isDark,
  onSelectTable,
  onCreatePlan,
}: FloorPlanCanvasProps) {
  const searchMatchedTables = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = new Set<string>();
    if (!q || !snapshot) return matched;
    const assignment = snapshot.previousAssignment || {};
    for (const g of snapshot.guests) {
      if (
        g.name.toLowerCase().includes(q) ||
        g.family_id.toLowerCase().includes(q) ||
        g.id.toLowerCase().includes(q)
      ) {
        const tid = assignment[g.id];
        if (tid) matched.add(tid);
      }
    }
    return matched;
  }, [searchQuery, snapshot]);

  if (!snapshot) {
    return (
      <div
        className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center"
        style={{ backgroundColor: 'var(--canvas-bg)' }}
      >
        <div className="max-w-md space-y-2">
          <h2 className="text-lg font-bold">400-Guest Shaadi Banquet Command Center</h2>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Seed a deterministic 400-guest Indian wedding hall (65 families, 28 elderly VIPs, 12
            wheelchair guests, and 10 rival uncle pairs) backed by AWS Step Functions &amp; DynamoDB.
          </p>
        </div>
        <button
          type="button"
          onClick={onCreatePlan}
          className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
        >
          Create New 400-Guest Hall
        </button>
      </div>
    );
  }

  const tables = snapshot.venue.tables;
  const tablesById = new Map(tables.map((t) => [t.id, t]));
  const heaters = snapshot.venue.heaters || {};
  const doors = snapshot.venue.doors || {};
  const assignment = snapshot.previousAssignment || {};

  return (
    <div
      className="relative flex flex-1 items-center justify-center overflow-hidden p-2"
      style={{ backgroundColor: 'var(--canvas-bg)' }}
    >
      <svg
        viewBox="0 0 960 720"
        className="h-full w-full max-h-full max-w-full select-none"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <radialGradient id="heaterGlowActive" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#f97316" stopOpacity="0.45" />
            <stop offset="55%" stopColor="#f59e0b" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Subtle Hall Frame */}
        <rect
          x="24"
          y="12"
          width="912"
          height="692"
          rx="16"
          fill="none"
          stroke="var(--canvas-grid)"
          strokeWidth="1.5"
        />

        {/* Heater Glows (driven directly by snapshot.venue.heaters) */}
        {overlays.heatmap &&
          Object.entries(heaters).map(([hid, h]) =>
            h.active ? (
              <circle
                key={`glow-${hid}`}
                cx={h.x}
                cy={h.y + 40}
                r="210"
                fill="url(#heaterGlowActive)"
                pointerEvents="none"
              />
            ) : null,
          )}

        {/* Cold Draught Strip near bottom doors */}
        {overlays.heatmap && (
          <rect
            x="170"
            y="595"
            width="620"
            height="48"
            rx="12"
            fill="var(--draught-bg)"
            pointerEvents="none"
          />
        )}

        {/* Central Wheelchair Aisle */}
        <rect
          x="432"
          y="98"
          width="96"
          height="492"
          rx="10"
          fill={overlays.wheelchair ? 'var(--aisle-bg)' : 'transparent'}
          stroke={overlays.wheelchair ? 'var(--aisle-stroke)' : 'var(--canvas-grid)'}
          strokeWidth={overlays.wheelchair ? '1.5' : '1'}
          strokeDasharray="6 4"
        />
        <text
          x="480"
          y="344"
          textAnchor="middle"
          fontSize="10"
          fontWeight="600"
          letterSpacing="3"
          fill={overlays.wheelchair ? '#38bdf8' : 'var(--text-muted)'}
          transform="rotate(-90 480 344)"
        >
          ACCESSIBLE AISLE
        </text>

        {/* Stage */}
        <rect
          x="330"
          y="22"
          width="300"
          height="36"
          rx="8"
          fill="var(--bg-elevated)"
          stroke="#f59e0b"
          strokeWidth="1.5"
        />
        <text
          x="480"
          y="44"
          textAnchor="middle"
          fontSize="12"
          fontWeight="700"
          letterSpacing="2"
          fill="#fbbf24"
        >
          MANDAP / STAGE
        </text>

        {/* Heaters */}
        {Object.entries(heaters).map(([hid, h]) => (
          <g key={hid} transform={`translate(${h.x}, ${h.y})`}>
            <circle
              r="18"
              fill={h.active ? '#ea580c' : '#334155'}
              stroke={h.active ? '#fdba74' : '#64748b'}
              strokeWidth="2"
            />
            <text
              y="-2"
              textAnchor="middle"
              fontSize="8.5"
              fontWeight="700"
              fill="#ffffff"
            >
              {hid === 'heater_A' ? 'HTR A' : 'HTR B'}
            </text>
            <text
              y="9"
              textAnchor="middle"
              fontSize="8"
              fontWeight="700"
              fill={h.active ? '#fed7aa' : '#94a3b8'}
            >
              {h.active ? 'ON' : 'OFF'}
            </text>
          </g>
        ))}

        {/* Doors */}
        {Object.entries(doors).map(([did, d]) => (
          <g key={did} transform={`translate(${d.x}, ${d.y})`}>
            <rect
              x="-38"
              y="-11"
              width="76"
              height="22"
              rx="6"
              fill="var(--bg-elevated)"
              stroke="#3b82f6"
              strokeWidth="1.2"
            />
            <text
              y="4"
              textAnchor="middle"
              fontSize="9.5"
              fontWeight="600"
              fill="#60a5fa"
            >
              {did === 'door_L' ? 'DOOR L (COLD)' : 'DOOR R (COLD)'}
            </text>
          </g>
        ))}

        {/* Rival Sightlines Overlay */}
        {overlays.rivals && (
          <g pointerEvents="none">
            {rivalEdges.length > 0
              ? rivalEdges.map((edge) => {
                  const ta = tablesById.get(edge.tableA);
                  const tb = tablesById.get(edge.tableB);
                  if (!ta || !tb) return null;
                  if (edge.tableA === edge.tableB) {
                    return (
                      <circle
                        key={`edge-${edge.guestA}-${edge.guestB}`}
                        cx={ta.x}
                        cy={ta.y}
                        r="42"
                        fill="none"
                        stroke="#ef4444"
                        strokeWidth="3"
                        strokeDasharray="6 4"
                        className="animate-sightline"
                      />
                    );
                  }
                  return (
                    <line
                      key={`edge-${edge.guestA}-${edge.guestB}`}
                      x1={ta.x}
                      y1={ta.y}
                      x2={tb.x}
                      y2={tb.y}
                      stroke="#ef4444"
                      strokeWidth="3"
                      strokeDasharray="6 4"
                      className="animate-sightline"
                    />
                  );
                })
              : snapshot.conflicts.map((c) => {
                  const tidA = assignment[c.a];
                  const tidB = assignment[c.b];
                  const ta = tidA ? tablesById.get(tidA) : undefined;
                  const tb = tidB ? tablesById.get(tidB) : undefined;
                  if (!ta || !tb) return null;
                  return (
                    <line
                      key={`safe-${c.a}-${c.b}`}
                      x1={ta.x}
                      y1={ta.y}
                      x2={tb.x}
                      y2={tb.y}
                      stroke="#10b981"
                      strokeOpacity="0.28"
                      strokeWidth="1.25"
                      strokeDasharray="3 4"
                    />
                  );
                })}
          </g>
        )}

        {/* Tables */}
        {tables.map((t) => {
          const stats = tableStats.get(t.id);
          const count = stats?.count ?? 0;
          const wc = stats?.wheelchairCount ?? 0;
          const elderly = stats?.elderlyCount ?? 0;
          const isSelected = selectedTableId === t.id;
          const isSearchHit = searchMatchedTables.has(t.id);
          const isModified = stats?.isModified ?? false;
          const hasConflict = stats?.hasConflict ?? false;

          const baseFill = t.is_reserve
            ? count > 0
              ? 'rgba(245, 158, 11, 0.25)'
              : 'var(--bg-elevated)'
            : overlays.heatmap
              ? heatFillColor(t.heat_score, isDark)
              : 'var(--bg-elevated)';

          const baseStroke = hasConflict
            ? '#ef4444'
            : isSelected
              ? '#ffffff'
              : t.is_reserve
                ? count > 0
                  ? '#f59e0b'
                  : 'var(--text-muted)'
                : overlays.heatmap
                  ? heatStrokeColor(t.heat_score)
                  : 'var(--border-subtle)';

          return (
            <g
              key={t.id}
              transform={`translate(${t.x}, ${t.y})`}
              onClick={() => onSelectTable(t.id)}
              className="cursor-pointer"
            >
              {/* Modified / Search halo */}
              {(isModified || isSearchHit || (overlays.wheelchair && t.is_accessible)) && (
                <circle
                  r="39"
                  fill="none"
                  stroke={
                    isSearchHit
                      ? '#38bdf8'
                      : isModified
                        ? '#f59e0b'
                        : '#0ea5e9'
                  }
                  strokeOpacity={isSearchHit ? 0.95 : isModified ? 0.75 : 0.45}
                  strokeWidth={isSearchHit ? 2.5 : 1.75}
                  strokeDasharray={isSearchHit ? undefined : '4 3'}
                />
              )}

              {/* Main table circle */}
              <circle
                r="33"
                fill={baseFill}
                stroke={baseStroke}
                strokeWidth={isSelected ? 2.8 : 1.6}
                strokeDasharray={t.is_reserve && count === 0 ? '5 4' : undefined}
              />

              {/* Table ID */}
              <text
                y="-8"
                textAnchor="middle"
                fontSize="11"
                fontWeight="700"
                fill="var(--text-primary)"
              >
                {t.id}
              </text>

              {/* Occupancy */}
              <text
                y="6"
                textAnchor="middle"
                fontSize="10"
                fontWeight="600"
                fill={count > t.seat_capacity ? '#f87171' : 'var(--text-secondary)'}
              >
                {count}/{t.seat_capacity}
              </text>

              {/* Heat pill */}
              <text
                y="20"
                textAnchor="middle"
                fontSize="9"
                fontWeight="600"
                fill={t.heat_score >= 8 ? '#fbbf24' : t.heat_score <= 4 ? '#60a5fa' : 'var(--text-muted)'}
              >
                {t.heat_score}°
              </text>

              {/* Tiny corner badges: Pinned, Wheelchair, Elderly */}
              {t.is_pinned && (
                <g transform="translate(-24, -24)">
                  <circle r="8" fill="#f59e0b" />
                  <text y="3" textAnchor="middle" fontSize="8" fontWeight="800" fill="#0f172a">
                    P
                  </text>
                </g>
              )}

              {wc > 0 && (
                <g transform="translate(24, -24)">
                  <circle r="8" fill="#0284c7" />
                  <text y="3" textAnchor="middle" fontSize="7.5" fontWeight="800" fill="#ffffff">
                    W{wc}
                  </text>
                </g>
              )}

              {elderly > 0 && (
                <g transform="translate(24, 24)">
                  <circle r="7.5" fill="#7c3aed" />
                  <text y="3" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="#ffffff">
                    E{elderly}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
