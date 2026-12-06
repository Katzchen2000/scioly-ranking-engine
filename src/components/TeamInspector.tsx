import React from 'react';
import { X, ArrowUpRight, AlertTriangle, GitCompare } from 'lucide-react';
import type { OverallRankingRow } from '../lib/types.ts';
import { MonteCarloHistogram } from './Charts.tsx';

export function TeamInspector({
  team,
  onClose,
  onSelectEvent,
  onCompareTeam,
}: {
  team: OverallRankingRow;
  onClose: () => void;
  onSelectEvent: (eventName: string) => void;
  onCompareTeam: (competitorId: string) => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/35 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`Contender details for ${team.displayName}`}
    >
      <div className="w-full max-w-2xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-white">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500">
              <span className="border border-slate-200 px-1.5 py-0.5 text-slate-700 font-semibold">
                RANK #{team.rank}
              </span>
              <span className="border border-slate-200 px-1.5 py-0.5">{team.state}</span>
              {team.isCarryoverProjection && (
                <span className="border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-blue-800 font-semibold">
                  Div B Preseason Prior
                </span>
              )}
              {team.prevYearRank !== null && (
                <span className="border border-blue-200 bg-blue-50/70 px-1.5 py-0.5 text-blue-800">
                  Prev Yr #{team.prevYearRank}
                </span>
              )}
              <span>
                Legacy #{team.legacyRank} (
                <span className={team.rankDeltaVsLegacy >= 0 ? 'text-emerald-700' : 'text-amber-700'}>
                  {team.rankDeltaVsLegacy >= 0 ? `+${team.rankDeltaVsLegacy}` : team.rankDeltaVsLegacy}
                </span>
                )
              </span>
            </div>
            <h2 className="mt-1.5 text-lg font-display font-bold text-slate-900 truncate">
              {team.displayName}
            </h2>
            <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
              {team.tournamentsAttended} tournaments · {team.eventResultsCount} event finishes ·{' '}
              {team.eventsCovered} distinct events · Cluster {team.connectedComponentSize} teams
            </p>
            {team.rawSquadLabels.length > 0 && (
              <p className="text-[11px] text-slate-500 mt-1 truncate" title={team.rawSquadLabels.join(', ')}>
                SciolyFF squad names merged: <span className="font-mono text-slate-700">{team.rawSquadLabels.join(', ')}</span>
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onCompareTeam(team.competitorId)}
              className="inline-flex items-center gap-1.5 border border-blue-600 bg-blue-50 hover:bg-blue-100 px-2.5 py-1.5 text-xs font-medium text-blue-800 cursor-pointer"
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>Compare</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 cursor-pointer"
              aria-label="Close inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50/50">
          {/* KPI Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-5 border border-slate-200 bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
            <div className="p-3">
              <div className="text-[11px] font-medium text-slate-500">Proj Team Score</div>
              <div className="mt-0.5 text-lg font-mono font-semibold tabular-nums text-slate-900">
                {team.expectedScore.toFixed(1)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                Med {team.medianScore.toFixed(0)}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] font-medium text-slate-500">Current Elo</div>
              <div className="mt-0.5 text-lg font-mono font-semibold tabular-nums text-blue-700">
                {Math.round(team.currentElo)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                1500 avg base
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] font-medium text-slate-500">80% Score CI</div>
              <div className="mt-0.5 text-lg font-mono font-semibold tabular-nums text-slate-900">
                {team.scoreLow80.toFixed(0)}–{team.scoreHigh80.toFixed(0)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                Mean σ = ±{team.meanSigma.toFixed(2)}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] font-medium text-slate-500">Win / Top 5</div>
              <div className="mt-0.5 text-lg font-mono font-semibold tabular-nums text-blue-700">
                {(team.winProb * 100).toFixed(1)}%
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                Top 5: {(team.top5Prob * 100).toFixed(1)}%
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] font-medium text-slate-500">Top 10 / Flags</div>
              <div className="mt-0.5 text-lg font-mono font-semibold tabular-nums text-emerald-700">
                {(team.top10Prob * 100).toFixed(1)}%
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {team.dqCount} DQ · {team.nsCount} NS
              </div>
            </div>
          </div>

          <div className="border border-slate-200 bg-white px-3.5 py-2 text-[11px] text-slate-600 leading-relaxed">
            <span className="font-semibold text-slate-800">What θ, ±σ &amp; Elo mean:</span>{' '}
            Skill <span className="font-mono text-slate-900">θ = 0.0</span> is average varsity ability;{' '}
            <span className="font-mono">+1.0</span> above an opponent means a ~73% head-to-head win rate.{' '}
            <span className="font-mono">±σ</span> narrows as more tournaments connect this team.{' '}
            <span className="font-mono">Elo</span> updates chronologically from <span className="font-mono">1500</span> weighted by opponent field Elo.
          </div>

          {(team.dqCount > 0 || team.connectedComponentSize < 25 || team.isCarryoverProjection) && (
            <div className="border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <div>
                {team.isCarryoverProjection && (
                  <span>
                    Preseason Div B projection: zero current-season tournaments played yet; estimates derive from prior-year event &amp; program carryover.{' '}
                  </span>
                )}
                {team.connectedComponentSize < 25 && !team.isCarryoverProjection && (
                  <span>
                    Limited cross-tournament graph connectivity ({team.connectedComponentSize} teams in component) — uncertainty σ automatically widened.{' '}
                  </span>
                )}
                {team.dqCount > 0 && (
                  <span>
                    {team.dqCount} disqualification{team.dqCount > 1 ? 's' : ''} logged separately from skill θ.
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Monte Carlo Histogram */}
          <MonteCarloHistogram
            bins={team.scoreHistogram}
            expectedScore={team.expectedScore}
            low80={team.scoreLow80}
            high80={team.scoreHigh80}
          />

          {/* Event-by-Event Breakdown */}
          <div className="border border-slate-200 bg-white">
            <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Event Skill, Elo &amp; Expected Placement Profile ({team.eventBreakdown.length})
              </h3>
              <span className="text-[11px] text-slate-500">Click an event to open full leaderboard</span>
            </div>
            <div className="max-h-80 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                  <tr>
                    <th className="py-2 px-3">Event</th>
                    <th className="py-2 px-2 text-right">Rank</th>
                    <th className="py-2 px-2 text-right">Elo</th>
                    <th className="py-2 px-2 text-right">Skill θ (±σ)</th>
                    <th className="py-2 px-2 text-right">E[Place]</th>
                    <th className="py-2 px-2 text-right">Obs</th>
                    <th className="py-2 px-2 text-right">Prev θ</th>
                    <th className="py-2 px-3 text-right">Legacy</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {team.eventBreakdown.map((ev) => {
                    const barNorm = Math.max(4, Math.min(100, ((ev.theta + 2.5) / 8.5) * 100));
                    return (
                      <tr
                        key={ev.eventName}
                        onClick={() => onSelectEvent(ev.eventName)}
                        className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                      >
                        <td className="py-2 px-3 font-medium text-slate-900 flex items-center gap-1">
                          <span>{ev.eventName}</span>
                          <ArrowUpRight className="w-3 h-3 text-slate-400 shrink-0" />
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-800">
                          #{ev.rank}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums font-medium text-blue-700">
                          {Math.round(ev.currentElo)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums">
                          <div className="flex items-center justify-end gap-2">
                            <div className="hidden sm:block w-12 h-1.5 bg-slate-100 overflow-hidden">
                              <div
                                className="h-full bg-blue-700"
                                style={{ width: `${barNorm}%` }}
                              />
                            </div>
                            <span className="text-slate-900">
                              {ev.theta >= 0 ? `+${ev.theta.toFixed(2)}` : ev.theta.toFixed(2)}
                            </span>
                            <span className="text-slate-400">±{ev.sigma.toFixed(2)}</span>
                          </div>
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums font-medium text-blue-700">
                          {ev.expectedPlace.toFixed(1)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-600">
                          {ev.evidenceCount}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-500">
                          {ev.prevYearTheta !== null
                            ? ev.prevYearTheta >= 0
                              ? `+${ev.prevYearTheta.toFixed(1)}`
                              : ev.prevYearTheta.toFixed(1)
                            : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                          #{ev.legacyRank}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Tournament History */}
          <div className="border border-slate-200 bg-white">
            <div className="px-4 py-2.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Duosmium Tournament Log ({team.tournamentHistory.length})
              </h3>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                <tr>
                  <th className="py-2 px-3">Date</th>
                  <th className="py-2 px-2">Tournament</th>
                  <th className="py-2 px-2 text-right">Place / Field</th>
                  <th className="py-2 px-2 text-right">Field Avg Elo</th>
                  <th className="py-2 px-2 text-right">Elo (Δ)</th>
                  <th className="py-2 px-3 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {team.tournamentHistory.map((th) => (
                  <tr key={th.tournamentId} className="hover:bg-slate-50/70">
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {th.date}
                    </td>
                    <td className="py-2 px-2 text-slate-900">
                      <span className="font-medium">{th.tournamentName}</span>
                      {th.isOnline && (
                        <span className="ml-1.5 border border-slate-200 px-1 py-0.5 text-[10px] font-mono text-slate-500">
                          Online
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {th.actualPlacement ? `#${th.actualPlacement}` : '—'} / {th.fieldSize}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-500">
                      {th.fieldAvgElo !== undefined ? Math.round(th.fieldAvgElo) : '—'}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {th.eloAfter !== undefined ? (
                        <>
                          <span className="text-slate-900 font-medium">{Math.round(th.eloAfter)}</span>{' '}
                          <span className={(th.eloDelta ?? 0) >= 0 ? 'text-emerald-700' : 'text-amber-700'}>
                            ({(th.eloDelta ?? 0) >= 0 ? `+${Math.round(th.eloDelta ?? 0)}` : Math.round(th.eloDelta ?? 0)})
                          </span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                      {th.actualTotalScore !== null ? th.actualTotalScore : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
