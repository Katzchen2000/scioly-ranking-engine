import React, { useMemo, useState } from 'react';
import { X, Plus, Search } from 'lucide-react';
import type { AnalysisResponse, OverallRankingRow } from '../lib/types.ts';

const TEAM_COLORS = [
  '#1d4ed8', // Blue
  '#047857', // Emerald
  '#d97706', // Amber
  '#be123c', // Rose
  '#6d28d9', // Violet
  '#0e7490', // Cyan
];

function computePairWinProb(thA: number, sigA: number, thB: number, sigB: number): number {
  const denom = Math.sqrt(1 + (Math.PI / 8) * (sigA * sigA + sigB * sigB));
  const z = (thA - thB) / denom;
  return 1 / (1 + Math.exp(-z));
}

export function TeamComparisonView({
  analysis,
  selectedIds,
  onAddTeam,
  onRemoveTeam,
  onInspectTeam,
}: {
  analysis: AnalysisResponse;
  selectedIds: string[];
  onAddTeam: (competitorId: string) => void;
  onRemoveTeam: (competitorId: string) => void;
  onInspectTeam: (team: OverallRankingRow) => void;
}) {
  const [searchTeam, setSearchTeam] = useState<string>('');
  const [scope, setScope] = useState<'overall' | string>('overall');
  const [yMetric, setYMetric] = useState<'elo' | 'percentile' | 'place'>('elo');
  const [hoveredPt, setHoveredPt] = useState<{
    teamName: string;
    color: string;
    date: string;
    tournamentName: string;
    place: number | null;
    fieldSize: number;
    percentile: number;
    score: number | null;
    eloAfter: number;
    eloDelta: number;
    fieldAvgElo: number;
    squadLabel?: string;
    isOnline: boolean;
  } | null>(null);

  const teamMap = useMemo(() => {
    const m = new Map<string, OverallRankingRow>();
    for (const r of analysis.rankings) m.set(r.competitorId, r);
    return m;
  }, [analysis.rankings]);

  // Resolve selected contenders; fall back to top 3 played contenders
  const activeTeams = useMemo(() => {
    const valid = selectedIds
      .map((id) => teamMap.get(id))
      .filter((t): t is OverallRankingRow => Boolean(t));
    if (valid.length > 0) return valid.slice(0, 6);
    const played = analysis.rankings.filter((r) => r.tournamentsAttended > 0);
    return (played.length > 0 ? played : analysis.rankings).slice(0, 3);
  }, [selectedIds, teamMap, analysis.rankings]);

  const activeSet = useMemo(() => new Set(activeTeams.map((t) => t.competitorId)), [activeTeams]);

  const candidateSuggestions = useMemo(() => {
    const q = searchTeam.trim().toLowerCase();
    return analysis.rankings
      .filter((r) => !activeSet.has(r.competitorId))
      .filter(
        (r) =>
          !q ||
          r.displayName.toLowerCase().includes(q) ||
          r.school.toLowerCase().includes(q) ||
          r.state.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [analysis.rankings, activeSet, searchTeam]);

  // Build chronological series points for every stacked team (Overall Elo / Percentile / Place OR Event Elo / Percentile / Place)
  const seriesList = useMemo(() => {
    return activeTeams.map((team, idx) => {
      const color = TEAM_COLORS[idx % TEAM_COLORS.length];
      if (scope === 'overall') {
        const pts = team.tournamentHistory
          .slice()
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((th) => ({
            date: th.date,
            ms: Date.parse(th.date),
            tournamentName: th.tournamentName,
            place: th.actualPlacement,
            fieldSize: th.fieldSize,
            percentile: th.percentile * 100,
            score: th.actualTotalScore,
            eloAfter: th.eloAfter ?? team.currentElo,
            eloDelta: th.eloDelta ?? 0,
            fieldAvgElo: th.fieldAvgElo ?? 1500,
            squadLabel: th.squadLabel,
            isOnline: th.isOnline,
          }));
        return { team, color, pts };
      }

      const evRows = analysis.eventRankings[scope] || [];
      const row = evRows.find((r) => r.competitorId === team.competitorId);
      const pts = (row?.recentPlacings || [])
        .slice()
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((p) => ({
          date: p.date,
          ms: Date.parse(p.date),
          tournamentName: p.tournamentName,
          place: p.place,
          fieldSize: p.fieldSize,
          percentile: p.percentile * 100,
          score: null,
          eloAfter: p.eloAfter ?? row?.currentElo ?? 1500,
          eloDelta: p.eloDelta ?? 0,
          fieldAvgElo: p.fieldAvgElo ?? 1500,
          squadLabel: p.squadLabel,
          isOnline: p.isOnline,
        }));
      return { team, color, pts };
    });
  }, [activeTeams, scope, analysis.eventRankings]);

  const { minMs, maxMs, maxPlace, minElo, maxElo } = useMemo(() => {
    const allPts = seriesList.flatMap((s) => s.pts);
    if (allPts.length === 0) {
      return {
        minMs: Date.parse(`${analysis.params.year}-01-01`),
        maxMs: Date.parse(`${analysis.params.year}-05-30`),
        maxPlace: 50,
        minElo: 1400,
        maxElo: 1700,
      };
    }
    const msVals = allPts.map((p) => p.ms).filter(Number.isFinite);
    let lo = Math.min(...msVals);
    let hi = Math.max(...msVals);
    if (hi <= lo) {
      lo -= 7 * 86400000;
      hi += 7 * 86400000;
    }
    const places = allPts.map((p) => p.place ?? 1);
    const mp = Math.max(15, ...places);
    const elos = allPts.map((p) => p.eloAfter);
    const rawMinElo = Math.min(1450, ...elos);
    const rawMaxElo = Math.max(1550, ...elos);
    const minE = Math.floor((rawMinElo - 30) / 50) * 50;
    const maxE = Math.ceil((rawMaxElo + 30) / 50) * 50;
    return { minMs: lo, maxMs: hi, maxPlace: mp, minElo: minE, maxElo: Math.max(minE + 150, maxE) };
  }, [seriesList, analysis.params.year]);

  const xTicks = useMemo(() => {
    const count = 5;
    return Array.from({ length: count }, (_, i) => {
      const ms = minMs + ((maxMs - minMs) * i) / (count - 1);
      return { ms, label: new Date(ms).toISOString().slice(5, 10) };
    });
  }, [minMs, maxMs]);

  const W = 840;
  const H = 330;
  const PAD = { top: 20, right: 118, bottom: 38, left: 56 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const sx = (ms: number) => PAD.left + ((ms - minMs) / Math.max(1, maxMs - minMs)) * plotW;
  const sy = (pt: { eloAfter: number; percentile: number; place: number | null }) => {
    if (yMetric === 'elo') {
      return PAD.top + plotH - ((pt.eloAfter - minElo) / Math.max(1, maxElo - minElo)) * plotH;
    }
    if (yMetric === 'percentile') {
      return PAD.top + plotH - (Math.max(0, Math.min(100, pt.percentile)) / 100) * plotH;
    }
    const p = Math.max(1, pt.place ?? maxPlace);
    return PAD.top + ((p - 1) / Math.max(1, maxPlace - 1)) * plotH;
  };

  const yTicks = useMemo(() => {
    if (yMetric === 'elo') {
      const count = 5;
      return Array.from({ length: count }, (_, i) => Math.round(minElo + ((maxElo - minElo) * i) / (count - 1)));
    }
    if (yMetric === 'percentile') return [0, 25, 50, 75, 100];
    return [1, Math.round(maxPlace * 0.25), Math.round(maxPlace * 0.5), Math.round(maxPlace * 0.75), maxPlace];
  }, [yMetric, minElo, maxElo, maxPlace]);

  const compareEvents = useMemo(() => {
    return analysis.events
      .filter((e) => (analysis.params.includeTrials || !e.trial) && e.observations > 0)
      .slice(0, 23)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [analysis.events, analysis.params.includeTrials]);

  return (
    <div className="space-y-4">
      {/* Stacked Teams Selector Bar */}
      <div className="border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-bold text-slate-900">
              Stacked Team Elo &amp; Performance Trajectory Comparison
            </h2>
            <p className="text-xs text-slate-500">
              Compare chronological field-strength Elo ratings across overall tournament standings or any single event, stacking up to 6 teams on the same axis.
            </p>
          </div>

          <div className="relative w-full lg:w-80">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchTeam}
              onChange={(e) => setSearchTeam(e.target.value)}
              placeholder="Search team to stack (e.g. Novi, Troy, Solon)…"
              aria-label="Search team to add to comparison"
              className="w-full border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
            />
            {searchTeam.trim().length > 0 && candidateSuggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-300 shadow-lg max-h-56 overflow-y-auto divide-y divide-slate-100">
                {candidateSuggestions.map((cand) => (
                  <button
                    key={cand.competitorId}
                    type="button"
                    onClick={() => {
                      onAddTeam(cand.competitorId);
                      setSearchTeam('');
                    }}
                    className="w-full px-3 py-2 text-left text-xs hover:bg-blue-50 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="font-medium text-slate-900 truncate">
                      #{cand.rank} {cand.displayName} ({cand.state}) · Elo {Math.round(cand.currentElo)}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-blue-700 shrink-0">
                      <Plus className="w-3 h-3" /> Stack
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Stacked Team Chips */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {seriesList.map(({ team, color }) => (
            <div
              key={team.competitorId}
              className="inline-flex items-center gap-2 border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs"
            >
              <span className="inline-block w-2.5 h-2.5 shrink-0" style={{ backgroundColor: color }} />
              <button
                type="button"
                onClick={() => onInspectTeam(team)}
                className="font-medium text-slate-900 hover:text-blue-700 cursor-pointer"
              >
                #{team.rank} {team.displayName}
              </button>
              <span className="font-mono text-[11px] text-slate-600">
                Elo {Math.round(team.currentElo)} · Sc {team.expectedScore.toFixed(0)}
                {team.isCarryoverProjection ? ' · Preseason' : ''}
              </span>
              {activeTeams.length > 1 && (
                <button
                  type="button"
                  onClick={() => onRemoveTeam(team.competitorId)}
                  aria-label={`Remove ${team.displayName}`}
                  className="text-slate-400 hover:text-slate-800 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Main Chronological Trajectory SVG Chart */}
      <div className="border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-2.5">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 text-slate-600">
              <span className="font-medium">Trajectory Scope:</span>
              <select
                aria-label="Trajectory Scope"
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                className="border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-900 focus:outline-none focus:border-blue-600"
              >
                <option value="overall">Overall Tournament Standing</option>
                {analysis.events
                  .filter((e) => analysis.params.includeTrials || !e.trial)
                  .map((e) => (
                    <option key={e.name} value={e.name}>
                      Event: {e.name}
                    </option>
                  ))}
              </select>
            </label>

            <div className="inline-flex border border-slate-300 bg-slate-50 p-0.5">
              {[
                { id: 'elo', label: 'Chronological Elo Rating' },
                { id: 'percentile', label: 'Field Percentile (0–100%)' },
                { id: 'place', label: 'Raw Place (#1 at top)' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setYMetric(m.id as 'elo' | 'percentile' | 'place')}
                  className={`px-2.5 py-1 text-xs cursor-pointer ${
                    yMetric === m.id ? 'bg-white font-medium text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono text-slate-500">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-slate-700" /> In-Person
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-full border-2 border-slate-700 bg-white" /> Online
            </span>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 mb-3">
          {yMetric === 'elo'
            ? 'Field-strength Elo starts around 1500 and rises cleanly when beating high-Elo national invitationals while damping isolated broken-build crashes.'
            : yMetric === 'percentile'
              ? 'Raw field percentile shows finish rank normalized by field size at each invitational without opponent-strength adjustment.'
              : 'Raw placement plots exact tournament finish (#1 at top) regardless of field size or invitational competitiveness.'}
        </p>

        <div className="overflow-x-auto">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[600px] h-auto">
            {/* Y-axis grid */}
            {yTicks.map((v, idx) => {
              const y =
                yMetric === 'elo'
                  ? PAD.top + plotH - ((v - minElo) / Math.max(1, maxElo - minElo)) * plotH
                  : yMetric === 'percentile'
                    ? PAD.top + plotH - (v / 100) * plotH
                    : PAD.top + ((v - 1) / Math.max(1, maxPlace - 1)) * plotH;
              return (
                <g key={idx}>
                  <line x1={PAD.left} x2={W - PAD.right} y1={y} y2={y} stroke="#e2e8f0" strokeWidth={1} />
                  <text x={PAD.left - 8} y={y + 3} textAnchor="end" className="fill-slate-500 text-[10px] font-mono tabular-nums">
                    {yMetric === 'elo' ? v : yMetric === 'percentile' ? `${v}%` : `#${v}`}
                  </text>
                </g>
              );
            })}

            {/* 1500 baseline reference line in Elo mode */}
            {yMetric === 'elo' && 1500 >= minElo && 1500 <= maxElo && (
              <g>
                <line
                  x1={PAD.left}
                  x2={W - PAD.right}
                  y1={PAD.top + plotH - ((1500 - minElo) / Math.max(1, maxElo - minElo)) * plotH}
                  y2={PAD.top + plotH - ((1500 - minElo) / Math.max(1, maxElo - minElo)) * plotH}
                  stroke="#94a3b8"
                  strokeDasharray="4 4"
                  strokeWidth={1}
                />
                <text
                  x={W - PAD.right + 6}
                  y={PAD.top + plotH - ((1500 - minElo) / Math.max(1, maxElo - minElo)) * plotH + 3}
                  className="fill-slate-400 text-[9px] font-mono"
                >
                  1500 avg
                </text>
              </g>
            )}

            {/* X-axis ticks */}
            {xTicks.map((t, i) => (
              <g key={i}>
                <line x1={sx(t.ms)} x2={sx(t.ms)} y1={PAD.top} y2={H - PAD.bottom} stroke="#f1f5f9" strokeWidth={1} />
                <text x={sx(t.ms)} y={H - PAD.bottom + 15} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono tabular-nums">
                  {t.label}
                </text>
              </g>
            ))}

            {/* Stacked Team Polylines & Markers */}
            {seriesList.map(({ team, color, pts }) => {
              if (pts.length === 0) return null;
              const polyline = pts.map((p) => `${sx(p.ms).toFixed(1)},${sy(p).toFixed(1)}`).join(' ');
              const lastPt = pts[pts.length - 1];
              const lastLabel =
                yMetric === 'elo'
                  ? `${Math.round(lastPt.eloAfter)}`
                  : yMetric === 'percentile'
                    ? `${Math.round(lastPt.percentile)}%`
                    : `#${lastPt.place ?? '—'}`;
              return (
                <g key={team.competitorId}>
                  {pts.length > 1 && (
                    <polyline
                      fill="none"
                      stroke={color}
                      strokeWidth={2.4}
                      strokeOpacity={0.9}
                      points={polyline}
                    />
                  )}
                  {pts.map((p, i) => (
                    <circle
                      key={i}
                      cx={sx(p.ms)}
                      cy={sy(p)}
                      r={hoveredPt?.tournamentName === p.tournamentName && hoveredPt?.teamName === team.displayName ? 6 : 4.2}
                      fill={p.isOnline ? '#ffffff' : color}
                      stroke={color}
                      strokeWidth={2}
                      className="cursor-pointer"
                      onMouseEnter={() =>
                        setHoveredPt({
                          teamName: team.displayName,
                          color,
                          date: p.date,
                          tournamentName: p.tournamentName,
                          place: p.place,
                          fieldSize: p.fieldSize,
                          percentile: p.percentile,
                          score: p.score,
                          eloAfter: p.eloAfter,
                          eloDelta: p.eloDelta,
                          fieldAvgElo: p.fieldAvgElo,
                          squadLabel: p.squadLabel,
                          isOnline: p.isOnline,
                        })
                      }
                      onMouseLeave={() => setHoveredPt(null)}
                    >
                      <title>
                        {`${team.displayName} · ${p.date} ${p.tournamentName}\nFinish: #${p.place ?? '—'} / ${p.fieldSize} (${p.percentile.toFixed(1)}%ile)\nElo After: ${Math.round(p.eloAfter)} (${p.eloDelta >= 0 ? '+' : ''}${Math.round(p.eloDelta)}) · Field Avg Elo: ${Math.round(p.fieldAvgElo)}`}
                      </title>
                    </circle>
                  ))}
                  <text
                    x={sx(lastPt.ms) + 7}
                    y={sy(lastPt) + 3}
                    style={{ fill: color, paintOrder: 'stroke', stroke: '#ffffff', strokeWidth: 3.5 }}
                    className="text-[10px] font-mono font-semibold tabular-nums"
                  >
                    {team.displayName.split(' ')[0]} {lastLabel}
                  </text>
                </g>
              );
            })}

            <text x={PAD.left + plotW / 2} y={H - 5} textAnchor="middle" className="fill-slate-600 text-[11px] font-medium">
              Tournament Date ({analysis.params.year} Season)
            </text>
            <text
              x={14}
              y={PAD.top + plotH / 2}
              textAnchor="middle"
              transform={`rotate(-90 14 ${PAD.top + plotH / 2})`}
              className="fill-slate-600 text-[11px] font-medium"
            >
              {yMetric === 'elo'
                ? 'Field-Adjusted Elo Rating'
                : yMetric === 'percentile'
                  ? 'Field Percentile (Higher is Better)'
                  : 'Tournament Placement (Lower is Better)'}
            </text>
          </svg>
        </div>

        {hoveredPt ? (
          <div className="mt-2 border border-slate-200 bg-slate-50 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-slate-900 flex items-center gap-2">
              <span className="inline-block w-2.5 h-2.5" style={{ backgroundColor: hoveredPt.color }} />
              <span>{hoveredPt.teamName}</span>
              {hoveredPt.squadLabel && (
                <span className="text-slate-500 font-mono text-[11px]">(Squad: {hoveredPt.squadLabel})</span>
              )}
            </span>
            <span className="font-mono tabular-nums text-slate-700">
              {hoveredPt.date} · {hoveredPt.tournamentName} · #{hoveredPt.place ?? '—'}/{hoveredPt.fieldSize} · Elo{' '}
              <span className="font-semibold text-blue-700">{Math.round(hoveredPt.eloAfter)}</span> (
              <span className={hoveredPt.eloDelta >= 0 ? 'text-emerald-700' : 'text-amber-700'}>
                {hoveredPt.eloDelta >= 0 ? `+${Math.round(hoveredPt.eloDelta)}` : Math.round(hoveredPt.eloDelta)}
              </span>
              , field avg {Math.round(hoveredPt.fieldAvgElo)})
              {hoveredPt.score !== null ? ` · Score ${hoveredPt.score}` : ''}
            </span>
          </div>
        ) : (
          <div className="mt-2 text-[11px] text-slate-500">
            Hover any tournament marker to inspect Elo progression, opponent field average Elo, exact placement, and raw SciolyFF squad label.
          </div>
        )}
      </div>

      {/* Stacked Side-by-Side Event Breakdown Comparison */}
      <div className="border border-slate-200 bg-white overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <h3 className="text-sm font-semibold text-slate-900">
            Stacked Event-by-Event Skill &amp; Elo Matrix ({compareEvents.length} events)
          </h3>
          <span className="text-[11px] font-mono text-slate-500">
            Shows E[Place] · Elo · θ · P(beats Col 1)
          </span>
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
            <tr>
              <th className="py-2.5 px-4 min-w-[175px]">Event</th>
              <th className="py-2.5 px-2 text-right font-mono">YoY r</th>
              {seriesList.map(({ team, color }) => (
                <th key={team.competitorId} className="py-2.5 px-3 text-right min-w-[155px]">
                  <span className="inline-flex items-center justify-end gap-1.5">
                    <span className="inline-block w-2 h-2 shrink-0" style={{ backgroundColor: color }} />
                    <span className="truncate max-w-[130px]">{team.displayName}</span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {compareEvents.map((ev) => {
              const evCells = seriesList.map(({ team }) =>
                team.eventBreakdown.find((b) => b.eventName === ev.name) || null
              );
              const validThetas = evCells.map((c, i) => ({
                i,
                th: c ? c.theta : -999,
              }));
              const bestIdx = validThetas.reduce((acc, cur) => (cur.th > acc.th ? cur : acc), validThetas[0]).i;
              const anchor = evCells[0];

              return (
                <tr key={ev.name} className="hover:bg-slate-50/70">
                  <td className="py-2 px-4 font-medium text-slate-900">{ev.name}</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-500">
                    {ev.prevYearCorr > 0 ? ev.prevYearCorr.toFixed(2) : '—'}
                  </td>
                  {evCells.map((cell, idx) => {
                    if (!cell) {
                      return (
                        <td key={idx} className="py-2 px-3 text-right font-mono text-slate-300">
                          —
                        </td>
                      );
                    }
                    const isBest = idx === bestIdx;
                    const h2h =
                      idx > 0 && anchor
                        ? Math.round(computePairWinProb(cell.theta, cell.sigma, anchor.theta, anchor.sigma) * 100)
                        : null;
                    return (
                      <td
                        key={idx}
                        className={`py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                          isBest ? 'bg-blue-50/50 text-blue-800 font-semibold' : 'text-slate-700'
                        }`}
                      >
                        <span>{cell.expectedPlace.toFixed(1)}</span>{' '}
                        <span className="text-[11px] text-slate-500">· {Math.round(cell.currentElo)}</span>{' '}
                        <span className="text-[10px] text-slate-400">
                          ({cell.theta >= 0 ? `+${cell.theta.toFixed(1)}` : cell.theta.toFixed(1)})
                        </span>
                        {h2h !== null && (
                          <span
                            className={`ml-1 text-[10px] ${
                              h2h >= 50 ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {h2h}%
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
