import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, ArrowUpRight, Plus, Check } from 'lucide-react';
import type { AnalysisResponse, OverallRankingRow } from '../lib/types.ts';

type MatrixCellMode = 'expPlace' | 'rank' | 'theta' | 'elo';

function shortEventLabel(name: string): string {
  const abbrevs: Record<string, string> = {
    'Anatomy and Physiology': 'Anatomy & Phys',
    'Chemistry Lab': 'Chem Lab',
    'Disease Detectives': 'Disease Det.',
    'Dynamic Planet': 'Dynamic Planet',
    'Experimental Design': 'Exp. Design',
    'Materials Science': 'Materials Sci',
    'Microbe Mission': 'Microbe Miss.',
    'Rocks and Minerals': 'Rocks & Min.',
    'Water Quality': 'Water Quality',
    'Write It Do It': 'WIDI',
    'Engineering CAD': 'Eng. CAD',
    'Remote Sensing': 'Remote Sens.',
    'Electric Vehicle': 'Electric Veh.',
    'Geologic Mapping': 'Geo Mapping',
    'Detector Building': 'Detector Bld.',
    'Environmental Chemistry': 'Env. Chem',
    'Reach for the Stars': 'Reach Stars',
    "Can't Judge a Powder": "Can't Judge",
    'Potions and Poisons': 'Potions',
    'Green Generation': 'Green Gen.',
    'Ping Pong Parachute': 'PPP',
  };
  return abbrevs[name] || name;
}

export function EventMatrixView({
  analysis,
  rows,
  comparedIds,
  onToggleCompare,
  onInspectTeam,
  onOpenSingleEvent,
}: {
  analysis: AnalysisResponse;
  rows: OverallRankingRow[];
  comparedIds: string[];
  onToggleCompare: (competitorId: string) => void;
  onInspectTeam: (row: OverallRankingRow) => void;
  onOpenSingleEvent: (eventName: string) => void;
}) {
  const [cellMode, setCellMode] = useState<MatrixCellMode>('expPlace');
  const [sortEvent, setSortEvent] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState<number>(35);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const eventColumns = useMemo(() => {
    const filtered = analysis.events.filter(
      (e) => (analysis.params.includeTrials || !e.trial) && e.observations > 0
    );
    const official = filtered.filter((e) => !e.trial);
    const trials = filtered.filter((e) => e.trial);
    const core = (official.length > 0 ? official : filtered)
      .slice(0, 25)
      .sort((a, b) => a.name.localeCompare(b.name));
    const trialSorted = trials.slice().sort((a, b) => a.name.localeCompare(b.name));
    return analysis.params.includeTrials ? [...core, ...trialSorted] : core;
  }, [analysis.events, analysis.params.includeTrials]);

  // Fast cell lookup: eventName -> competitorId -> cell data
  const cellLookup = useMemo(() => {
    const map = new Map<
      string,
      Map<
        string,
        {
          expPlace: number;
          theta: number;
          elo: number;
          rank: number;
          obs: number;
          low80: number;
          high80: number;
          prevTheta: number | null;
          legRank: number;
        }
      >
    >();
    for (const ev of eventColumns) {
      const inner = new Map<
        string,
        {
          expPlace: number;
          theta: number;
          elo: number;
          rank: number;
          obs: number;
          low80: number;
          high80: number;
          prevTheta: number | null;
          legRank: number;
        }
      >();
      const evRows = analysis.eventRankings[ev.name] || [];
      for (const r of evRows) {
        inner.set(r.competitorId, {
          expPlace: r.expectedPlace,
          theta: r.theta,
          elo: r.currentElo,
          rank: r.rank,
          obs: r.evidenceCount,
          low80: r.placeLow80,
          high80: r.placeHigh80,
          prevTheta: r.prevYearTheta,
          legRank: r.legacyRank,
        });
      }
      map.set(ev.name, inner);
    }
    return map;
  }, [analysis.eventRankings, eventColumns]);

  // Reset pagination when filter/sort changes
  useEffect(() => {
    setVisibleLimit(35);
  }, [rows.length, sortEvent, analysis.params.year, analysis.params.division]);

  // Progressive IntersectionObserver lazy loading inside the scrollable matrix container
  useEffect(() => {
    const root = scrollContainerRef.current;
    const target = sentinelRef.current;
    if (!target || visibleLimit >= rows.length) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleLimit((prev) => Math.min(rows.length, prev + 35));
        }
      },
      { root, rootMargin: '160px' }
    );
    obs.observe(target);
    return () => obs.disconnect();
  }, [visibleLimit, rows.length]);

  const sortedRows = useMemo(() => {
    if (!sortEvent) return rows;
    const evMap = cellLookup.get(sortEvent);
    if (!evMap) return rows;
    return rows.slice().sort((a, b) => {
      const ca = evMap.get(a.competitorId);
      const cb = evMap.get(b.competitorId);
      if (!ca && !cb) return a.rank - b.rank;
      if (!ca) return 1;
      if (!cb) return -1;
      if (cellMode === 'theta') return cb.theta - ca.theta;
      if (cellMode === 'elo') return cb.elo - ca.elo;
      if (cellMode === 'rank') return ca.rank - cb.rank;
      return ca.expPlace - cb.expPlace;
    });
  }, [rows, sortEvent, cellLookup, cellMode]);

  const visibleRows = useMemo(() => sortedRows.slice(0, visibleLimit), [sortedRows, visibleLimit]);
  const comparedSet = useMemo(() => new Set(comparedIds), [comparedIds]);

  const summaryHeader =
    cellMode === 'rank'
      ? 'Ev Rank Sum'
      : cellMode === 'elo'
        ? 'Overall Elo'
        : 'Proj Team Sc';

  const summaryTooltip =
    cellMode === 'rank'
      ? 'Sum of integer Event Rank # across displayed official events (when viewing Event Rank #)'
      : cellMode === 'elo'
        ? 'Overall tournament-adjusted Elo rating'
        : 'Projected Team Score: simulated tournament total from expected event placements (lower is better)';

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="border border-slate-200 bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-medium text-slate-700">Cell Value:</span>
          <div className="inline-flex border border-slate-300 bg-slate-50 p-0.5">
            {[
              { id: 'expPlace', label: 'Projected Place' },
              { id: 'rank', label: 'Event Rank #' },
              { id: 'elo', label: 'Scioly Elo' },
              { id: 'theta', label: 'Skill θ' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setCellMode(m.id as MatrixCellMode)}
                className={`px-2.5 py-1 text-xs cursor-pointer ${
                  cellMode === m.id ? 'bg-white font-medium text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {sortEvent && (
            <button
              type="button"
              onClick={() => setSortEvent(null)}
              className="border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-100 cursor-pointer"
            >
              Sorted by {sortEvent} ×
            </button>
          )}
        </div>

        <div className="flex items-center gap-4 text-[11px] font-mono text-slate-500">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-3 bg-amber-100 border border-amber-300" /> 1st
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-3 bg-slate-200 border border-slate-300" /> 2nd
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-3 bg-orange-100 border border-orange-300" /> 3rd
          </span>
          <span className="hidden md:inline text-slate-400">
            {cellMode === 'expPlace'
              ? 'Proj Team Sc = expected team score across events'
              : cellMode === 'rank'
                ? 'Ev Rank Sum = sum of event rank numbers'
                : 'Click column header to sort'}
          </span>
        </div>
      </div>

      {/* Wide Duosmium-Style Grid */}
      <div
        ref={scrollContainerRef}
        className="border border-slate-200 bg-white overflow-auto max-h-[72vh] relative"
      >
        <table className="border-collapse text-xs w-max min-w-full">
          <thead className="sticky top-0 z-20 bg-slate-50 border-b border-slate-300 text-slate-700 font-medium">
            <tr>
              <th className="sticky left-0 z-30 bg-slate-50 py-2 px-2.5 text-right w-11 border-r border-slate-200">
                #
              </th>
              <th className="sticky left-11 z-30 bg-slate-50 py-2 px-3 text-left min-w-[215px] max-w-[240px] border-r border-slate-300">
                Contender
              </th>
              <th className="py-2 px-2 text-center w-12 border-r border-slate-200">St</th>
              <th
                title={summaryTooltip}
                className="py-2 px-2.5 text-right w-24 border-r border-slate-300 whitespace-nowrap"
              >
                {summaryHeader}
              </th>
              {eventColumns.map((ev) => {
                const isSorted = sortEvent === ev.name;
                return (
                  <th
                    key={ev.name}
                    title={`${ev.name}${ev.trial ? ' (Trial)' : ''} · YoY r=${ev.prevYearCorr.toFixed(2)} · Click to sort`}
                    className={`py-1.5 px-1.5 text-center w-[74px] min-w-[74px] border-r border-slate-200 align-bottom select-none ${
                      isSorted ? 'bg-blue-50 text-blue-900' : 'hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex flex-col items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setSortEvent((prev) => (prev === ev.name ? null : ev.name))}
                        className="text-[10px] leading-tight font-semibold text-center cursor-pointer hover:text-blue-700 flex items-center gap-0.5"
                      >
                        <span className="line-clamp-2">{shortEventLabel(ev.name)}</span>
                        {isSorted && <ArrowUpDown className="w-2.5 h-2.5 shrink-0" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenSingleEvent(ev.name)}
                        title={`Open full ${ev.name} leaderboard`}
                        className="text-[10px] font-mono text-slate-400 hover:text-blue-700 inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <span>r={ev.prevYearCorr > 0 ? ev.prevYearCorr.toFixed(2) : '—'}</span>
                        <ArrowUpRight className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {visibleRows.map((row) => {
              const isCompared = comparedSet.has(row.competitorId);
              const rankSum =
                cellMode === 'rank'
                  ? eventColumns.reduce((acc, ev) => {
                      const c = cellLookup.get(ev.name)?.get(row.competitorId);
                      return acc + (c ? c.rank : 0);
                    }, 0)
                  : 0;

              return (
                <tr key={row.competitorId} className="h-9 hover:bg-blue-50/35 group">
                  <td className="sticky left-0 z-10 bg-white group-hover:bg-blue-50/45 px-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 border-r border-slate-200">
                    {row.rank}
                  </td>
                  <td className="sticky left-11 z-10 bg-white group-hover:bg-blue-50/45 px-2.5 border-r border-slate-300">
                    <div className="flex items-center justify-between gap-1.5 min-w-[200px] max-w-[230px]">
                      <div className="min-w-0 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onInspectTeam(row)}
                          className="font-medium text-slate-900 hover:text-blue-700 truncate text-left cursor-pointer"
                          title={row.displayName}
                        >
                          {row.displayName}
                        </button>
                        {row.isCarryoverProjection && (
                          <span className="border border-blue-200 bg-blue-50 px-1 py-0.2 text-[9px] font-mono text-blue-700 shrink-0">
                            Preseason
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onToggleCompare(row.competitorId)}
                        title={isCompared ? 'Remove from Team Comparison' : 'Stack in Team Comparison'}
                        className={`p-0.5 border text-[10px] shrink-0 cursor-pointer ${
                          isCompared
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-200 text-slate-400 hover:text-blue-700 hover:border-blue-300'
                        }`}
                        aria-label={`Compare ${row.displayName}`}
                      >
                        {isCompared ? <Check className="w-2.5 h-2.5" /> : <Plus className="w-2.5 h-2.5" />}
                      </button>
                    </div>
                  </td>
                  <td className="px-2 text-center font-mono text-slate-600 border-r border-slate-200 whitespace-nowrap">
                    {row.state}
                  </td>
                  <td className="px-2.5 text-right font-mono tabular-nums font-semibold text-blue-700 border-r border-slate-300">
                    {cellMode === 'rank'
                      ? rankSum.toLocaleString()
                      : cellMode === 'elo'
                        ? Math.round(row.currentElo)
                        : row.expectedScore.toFixed(0)}
                  </td>
                  {eventColumns.map((ev) => {
                    const cell = cellLookup.get(ev.name)?.get(row.competitorId);
                    if (!cell) {
                      return (
                        <td
                          key={ev.name}
                          className="px-1.5 text-center font-mono tabular-nums text-slate-300 border-r border-slate-100"
                        >
                          —
                        </td>
                      );
                    }
                    const rankMetric = cellMode === 'rank' ? cell.rank : Math.round(cell.expPlace);
                    let tint = '';
                    if (rankMetric === 1) tint = 'bg-amber-100/80 text-amber-950 font-semibold';
                    else if (rankMetric === 2) tint = 'bg-slate-200/80 text-slate-900 font-semibold';
                    else if (rankMetric === 3) tint = 'bg-orange-100/80 text-orange-950 font-semibold';

                    const display =
                      cellMode === 'expPlace'
                        ? cell.expPlace.toFixed(1)
                        : cellMode === 'rank'
                          ? String(cell.rank)
                          : cellMode === 'elo'
                            ? String(Math.round(cell.elo))
                            : cell.theta >= 0
                              ? `+${cell.theta.toFixed(1)}`
                              : cell.theta.toFixed(1);

                    return (
                      <td
                        key={ev.name}
                        title={`${row.displayName} · ${ev.name}\nEvent Rank: #${cell.rank} (Legacy #${cell.legRank})\nProjected Place: ${cell.expPlace.toFixed(1)} (80% CI ${cell.low80.toFixed(0)}–${cell.high80.toFixed(0)})\nEvent Elo: ${Math.round(cell.elo)} · Skill θ: ${cell.theta.toFixed(2)} (${cell.obs} obs)${cell.prevTheta !== null ? `\nPrev Year θ: ${cell.prevTheta.toFixed(2)}` : ''}`}
                        className={`px-1.5 text-center font-mono tabular-nums border-r border-slate-100 ${tint || 'text-slate-700'}`}
                      >
                        {display}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>

        {visibleLimit < sortedRows.length && (
          <div
            ref={sentinelRef}
            className="sticky left-0 px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600"
          >
            <span className="font-mono">
              Showing {visibleRows.length} of {sortedRows.length} contenders (scroll to load more)
            </span>
            <button
              type="button"
              onClick={() => setVisibleLimit(sortedRows.length)}
              className="border border-slate-300 bg-white hover:bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-800 cursor-pointer"
            >
              Show all {sortedRows.length}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
