import { useMemo, useRef, useState } from 'react';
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
  focusTables: Set<string>;
  changedGuests: Set<string>;
  selectedGuestId: string | null;
  onSelectGuest: (guestId: string, tableId: string) => void;
  onMoveGuest: (guestId: string, targetTableId: string) => void;
  canDrag: boolean;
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
  focusTables,
  changedGuests,
  selectedGuestId,
  onSelectGuest,
  onMoveGuest,
  canDrag,
  isDark,
  onSelectTable,
  onCreatePlan,
}: FloorPlanCanvasProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [drag, setDrag] = useState<{
    gid: string;
    from: string;
    ox: number;
    oy: number;
    x: number;
    y: number;
    moved: boolean;
    color: string;
  } | null>(null);
  const [hoverTid, setHoverTid] = useState<string | null>(null);

  const toSvg = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  };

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
        className="flex min-h-[60vh] flex-1 flex-col items-center justify-center gap-4 p-6 text-center lg:min-h-0"
        style={{ backgroundColor: 'var(--canvas-bg)' }}
      >
        <div className="max-w-lg space-y-3">
          <h2 className="text-xl font-bold">Seat 400 wedding guests in seconds, without a family fight</h2>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            A winter shaadi hall has two heaters, two cold doors and one wheelchair aisle. Grandparents
            need warm seats, wheelchair users need the aisle, and feuding uncles must never sit together
            or side by side. This app solves all of it on AWS, then re-solves in seconds when a late
            RSVP or a broken heater hits, moving as few guests as possible.
          </p>
          <ol className="mx-auto max-w-sm space-y-1 text-left text-xs" style={{ color: 'var(--text-secondary)' }}>
            <li>1. Create a hall: 400 guests, 65 families, 42 tables.</li>
            <li>2. Solve: three solvers race in parallel on AWS Step Functions.</li>
            <li>3. Throw a surprise at it and watch only a few seats change.</li>
          </ol>
        </div>
        <button
          type="button"
          onClick={onCreatePlan}
          className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
        >
          Create a 400-guest hall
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
      className="relative order-first flex aspect-[4/3] w-full items-center justify-center overflow-hidden p-2 pb-16 lg:order-none lg:aspect-auto lg:w-auto lg:flex-1 lg:pb-2"
      style={{ backgroundColor: 'var(--canvas-bg)' }}
    >
      <div
        className="pointer-events-none absolute bottom-2 left-2 z-10 flex max-w-[95%] flex-wrap gap-x-3 gap-y-1 rounded-md border px-2 py-1 text-[10px]"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
      >
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-orange-500/70" />Warm (heat 8+)</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-blue-500/70" />Cold / draughty</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full border border-dashed border-sky-400" />Wheelchair table</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-amber-500" />Changed in last solve</span>
        <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-3 bg-rose-500" />Rivals too close</span>
        <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-3 bg-emerald-500/60" />Rivals safely apart</span>
        <span className="flex items-center gap-1">Seats:</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-purple-500" />grandparent</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-sky-500" />wheelchair</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-red-500" />feuding uncle</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-green-500" />child</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-slate-400" />adult</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full border-2 border-amber-400 bg-slate-400" />just moved</span>
      </div>
      {canDrag && (
        <div
          className="pointer-events-none absolute right-2 top-2 z-10 rounded-full border px-2.5 py-1 text-[11px] font-semibold shadow-sm"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          🎮 Drag any guest to another table. Try to break a rule!
        </div>
      )}
      <svg
        ref={svgRef}
        style={{ touchAction: drag ? 'none' : undefined }}
        onPointerMove={(e) => {
          if (!drag) return;
          const p = toSvg(e.clientX, e.clientY);
          const moved = drag.moved || Math.hypot(p.x - drag.x, p.y - drag.y) > 4;
          setDrag({ ...drag, x: p.x, y: p.y, moved });
          let best: string | null = null;
          let bestD = 48;
          for (const t of snapshot?.venue.tables ?? []) {
            const d = Math.hypot(t.x - p.x, t.y - p.y);
            if (d < bestD) {
              bestD = d;
              best = t.id;
            }
          }
          setHoverTid(best);
        }}
        onPointerUp={() => {
          if (!drag) return;
          if (!drag.moved) {
            onSelectGuest(drag.gid, drag.from);
          } else if (hoverTid && hoverTid !== drag.from) {
            onMoveGuest(drag.gid, hoverTid);
          }
          setDrag(null);
          setHoverTid(null);
        }}
        onPointerLeave={() => {
          setDrag(null);
          setHoverTid(null);
        }}
        viewBox="0 0 960 720"
        className="h-full w-full max-h-full max-w-full select-none"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <pattern id="gridPaper" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="var(--canvas-grid)" strokeWidth="0.8" />
          </pattern>
          <radialGradient id="heaterGlowActive" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#f97316" stopOpacity="0.45" />
            <stop offset="55%" stopColor="#f59e0b" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </radialGradient>
        </defs>

        <rect x="0" y="0" width="960" height="720" fill="url(#gridPaper)" />

        {/* Decor, for orientation */}
        <g fontSize="20" textAnchor="middle" pointerEvents="none">
          <text x="285" y="47">🎁</text>
          <text x="285" y="66" fontSize="7" fill="var(--text-muted)">GIFTS</text>
          <text x="675" y="47">🎂</text>
          <text x="675" y="66" fontSize="7" fill="var(--text-muted)">CAKE</text>
          <text x="62" y="690">🔊</text>
          <text x="62" y="704" fontSize="7" fill="var(--text-muted)">DJ</text>
          <text x="898" y="690">📸</text>
          <text x="898" y="704" fontSize="7" fill="var(--text-muted)">PHOTO BOOTH</text>
          <text x="480" y="690">🍽️</text>
          <text x="480" y="704" fontSize="7" fill="var(--text-muted)">BUFFET</text>
        </g>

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
          💐 MANDAP / STAGE 💐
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
              {h.active ? '🔥' : '❄️'}
            </text>
            <text
              y="9"
              textAnchor="middle"
              fontSize="8"
              fontWeight="700"
              fill={h.active ? '#fed7aa' : '#94a3b8'}
            >
              {hid === 'heater_A' ? 'A' : 'B'} {h.active ? 'ON' : 'OFF'}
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
              🚪 {did === 'door_L' ? 'DOOR (COLD AIR)' : 'DOOR (COLD AIR)'}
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
          const isSelected = selectedTableId === t.id;
          const isSearchHit = searchMatchedTables.has(t.id) || focusTables.has(t.id);
          const isDimmed = focusTables.size > 0 && !focusTables.has(t.id);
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
              ? '#0ea5e9'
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
              opacity={isDimmed ? 0.3 : 1}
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
                  strokeWidth={isSearchHit ? 3 : isModified ? 2.5 : 1.75}
                  strokeDasharray={isSearchHit ? undefined : '4 3'}
                />
              )}

              {/* Main table circle */}
              <circle
                r="29"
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

              {/* Seats: one person icon per guest, dashed circles for empty seats */}
              {Array.from({ length: Math.max(stats?.guests.length ?? 0, t.seat_capacity) }).map((_, i, arr) => {
                const g = stats?.guests[i];
                const ang = (i / arr.length) * Math.PI * 2 - Math.PI / 2;
                const cx = Math.cos(ang) * 42;
                const cy = Math.sin(ang) * 42;
                if (!g) {
                  return (
                    <circle
                      key={`empty-${i}`}
                      cx={cx}
                      cy={cy}
                      r="5"
                      fill="var(--seat-empty)"
                      stroke="var(--seat-empty-stroke)"
                      strokeDasharray="2 1.5"
                    />
                  );
                }
                const shirt = g.wheelchair
                  ? '#0284c7'
                  : g.conflict_ids.length > 0
                    ? '#dc2626'
                    : g.age_group === 'elderly'
                      ? '#9333ea'
                      : g.age_group === 'child'
                        ? '#16a34a'
                        : '#64748b';
                const moved = changedGuests.has(g.id);
                const isSel = selectedGuestId === g.id;
                return (
                  <g
                    key={g.id}
                    transform={`translate(${cx}, ${cy})`}
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      if (!canDrag) {
                        onSelectGuest(g.id, t.id);
                        return;
                      }
                      const p = toSvg(e.clientX, e.clientY);
                      setDrag({ gid: g.id, from: t.id, ox: t.x + cx, oy: t.y + cy, x: p.x, y: p.y, moved: false, color: shirt });
                    }}
                    style={{ cursor: canDrag ? 'grab' : 'pointer', opacity: drag?.gid === g.id && drag.moved ? 0.25 : 1 }}
                  >
                    <g className={moved ? 'seat-pop' : 'seat-in'}>
                      {(moved || isSel) && (
                        <circle r="9" fill="none" stroke={isSel ? '#0ea5e9' : '#f59e0b'} strokeWidth="2" className={moved && !isSel ? 'seat-ping' : undefined} />
                      )}
                      <circle r={g.wheelchair ? 6.8 : 6} fill={shirt} stroke="#ffffff" strokeWidth="1.2" />
                      <circle r="2.9" cy="-0.6" fill="#fcd9b8" />
                      <path d="M-2.9 -1.4 a2.9 2.9 0 0 1 5.8 0 z" fill={g.age_group === 'elderly' ? '#e5e7eb' : '#3f3f46'} />
                      {g.wheelchair && (
                        <text x="5" y="-4" fontSize="7">♿</text>
                      )}
                    </g>
                    <title>
                      {`${g.name} (${g.family_id})${g.age_group === 'elderly' ? ' · grandparent' : ''}${g.wheelchair ? ' · wheelchair' : ''}${g.conflict_ids.length ? ' · has a feud' : ''}${moved ? ' · just moved here' : ''} (click for details)`}
                    </title>
                  </g>
                );
              })}
            </g>
          );
        })}
        {/* Drag ghost + drop target */}
        {drag && drag.moved && (
          <g pointerEvents="none">
            {hoverTid && hoverTid !== drag.from && (() => {
              const ht = snapshot.venue.tables.find((x) => x.id === hoverTid);
              if (!ht) return null;
              return (
                <g transform={`translate(${ht.x}, ${ht.y})`}>
                  <circle r="50" fill="rgba(16,185,129,0.12)" stroke="#10b981" strokeWidth="3" strokeDasharray="6 4" className="animate-sightline" />
                  <text y="-54" textAnchor="middle" fontSize="11" fontWeight="800" fill="#059669">
                    Drop at {ht.id}
                  </text>
                </g>
              );
            })()}
            <line x1={drag.ox} y1={drag.oy} x2={drag.x} y2={drag.y} stroke="#0ea5e9" strokeWidth="2" strokeDasharray="4 3" />
            <g transform={`translate(${drag.x}, ${drag.y}) scale(1.8)`}>
              <circle r="6.5" fill={drag.color} stroke="#ffffff" strokeWidth="1.2" />
              <circle r="2.9" cy="-0.6" fill="#fcd9b8" />
            </g>
          </g>
        )}
      </svg>
    </div>
  );
}
