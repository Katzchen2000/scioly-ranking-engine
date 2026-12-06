import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, X as XIcon } from 'lucide-react';
import type { AnalysisResponse, BacktestResponse } from '../lib/types.ts';
import { BacktestScatterPlot, CalibrationPlot } from './Charts.tsx';

export function BacktestView({
  tournaments,
  selectedTournamentId,
  onSelectTournament,
  backtest,
  loading,
  error,
}: {
  tournaments: AnalysisResponse['tournaments'];
  selectedTournamentId: string;
  onSelectTournament: (id: string) => void;
  backtest: BacktestResponse | null;
  loading: boolean;
  error: string | null;
}) {
  const [subTab, setSubTab] = useState<'teams' | 'events'>('teams');
  const [visibleTeamLimit, setVisibleTeamLimit] = useState<number>(45);
  const teamScrollRef = useRef<HTMLDivElement | null>(null);
  const teamSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleTeamLimit(45);
  }, [backtest?.targetTournament.id, subTab]);

  const totalTeamCount = backtest?.teams.length ?? 0;

  useEffect(() => {
    const root = teamScrollRef.current;
    const target = teamSentinelRef.current;
    if (!target || subTab !== 'teams' || visibleTeamLimit >= totalTeamCount) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleTeamLimit((prev) => Math.min(totalTeamCount, prev + 45));
        }
      },
      { root, rootMargin: '160px' }
    );
    obs.observe(target);
    return () => obs.disconnect();
  }, [visibleTeamLimit, totalTeamCount, subTab]);

  const visibleBacktestTeams = useMemo(
    () => (backtest ? backtest.teams.slice(0, visibleTeamLimit) : []),
    [backtest, visibleTeamLimit]
  );

  const sortedOptions = tournaments
    .filter((t) => t.teamCount >= 8)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date));

  const mPL = backtest?.metrics.plackettLuce;
  const mLeg = backtest?.metrics.legacy;
  const mBase = backtest?.metrics.recencyBaseline;

  const metricRows = backtest && mPL && mLeg && mBase
    ? [
        {
          label: 'Rank Correlation (Spearman ρ)',
          better: 'higher',
          pl: mPL.spearmanRho,
          leg: mLeg.spearmanRho,
          base: mBase.spearmanRho,
          fmt: (v: number) => v.toFixed(3),
        },
        {
          label: 'Rank Concordance (Kendall τ)',
          better: 'higher',
          pl: mPL.kendallTau,
          leg: mLeg.kendallTau,
          base: mBase.kendallTau,
          fmt: (v: number) => v.toFixed(3),
        },
        {
          label: 'Mean Event-Place Error (MAE)',
          better: 'lower',
          pl: mPL.eventMAE,
          leg: mLeg.eventMAE,
          base: mBase.eventMAE,
          fmt: (v: number) => v.toFixed(2),
        },
        {
          label: 'Mean Total-Score Error (MAE)',
          better: 'lower',
          pl: mPL.overallScoreMAE,
          leg: mLeg.overallScoreMAE,
          base: mBase.overallScoreMAE,
          fmt: (v: number) => v.toFixed(1),
        },
        {
          label: 'Pairwise Log Loss',
          better: 'lower',
          pl: mPL.pairwiseLogLoss,
          leg: mLeg.pairwiseLogLoss,
          base: mBase.pairwiseLogLoss,
          fmt: (v: number) => v.toFixed(3),
        },
        {
          label: 'Pairwise Brier Score',
          better: 'lower',
          pl: mPL.pairwiseBrier,
          leg: mLeg.pairwiseBrier,
          base: mBase.pairwiseBrier,
          fmt: (v: number) => v.toFixed(3),
        },
        {
          label: 'Top-10 Contender Hit Rate',
          better: 'higher',
          pl: mPL.top10Accuracy,
          leg: mLeg.top10Accuracy,
          base: mBase.top10Accuracy,
          fmt: (v: number) => `${Math.round(v * 100)}%`,
        },
      ]
    : [];

  return (
    <div className="space-y-5">
      {/* Tournament Picker Header */}
      <div className="border border-slate-200 bg-white p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-display font-bold text-slate-900">
            Out-of-Sample Invitational &amp; Nationals Backtest
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Fits all models strictly on prior tournaments before the target date, then simulates each event and sums placements into a Projected Team Score.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label htmlFor="backtest-tourney-select" className="text-xs font-medium text-slate-600">
            Held-out Tournament:
          </label>
          <select
            id="backtest-tourney-select"
            value={selectedTournamentId || backtest?.targetTournament.id || ''}
            onChange={(e) => onSelectTournament(e.target.value)}
            className="border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 max-w-xs sm:max-w-sm focus:outline-none focus:border-blue-600"
          >
            {sortedOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.date} · {t.title} ({t.teamCount} teams)
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>
      )}

      {loading && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-20 border border-slate-200 bg-white animate-pulse" />
            ))}
          </div>
          <div className="h-72 border border-slate-200 bg-white animate-pulse" />
        </div>
      )}

      {!loading && backtest && (
        <>
          {/* Backtest Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 bg-white divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            <div className="p-3.5">
              <div className="text-xs text-slate-500">Target Field &amp; Cutoff</div>
              <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-900">
                {backtest.targetTournament.fieldSize} teams · {backtest.targetTournament.officialEvents} events
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                Cutoff &lt; {backtest.targetTournament.date} ({backtest.trainingTournamentsCount} prior tourneys)
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-xs text-slate-500">Plackett–Luce Spearman ρ</div>
              <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-blue-700">
                {backtest.metrics.plackettLuce.spearmanRho.toFixed(3)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                Legacy ρ = {backtest.metrics.legacy.spearmanRho.toFixed(3)} · Base ρ ={' '}
                {backtest.metrics.recencyBaseline.spearmanRho.toFixed(3)}
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-xs text-slate-500">Pairwise Log Loss</div>
              <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-emerald-700">
                {backtest.metrics.plackettLuce.pairwiseLogLoss.toFixed(3)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                Legacy = {backtest.metrics.legacy.pairwiseLogLoss.toFixed(3)} (lower is better)
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-xs text-slate-500">Prior Evidence Coverage</div>
              <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-900">
                {backtest.observedTeamsInTraining} / {backtest.targetTournament.fieldSize} observed
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {backtest.unseenTeamsInTarget} cold-start teams · 80% CI hit{' '}
                {Math.round(backtest.metrics.plackettLuce.ci80Coverage * 100)}%
              </div>
            </div>
          </div>

          {/* 3-Model Comparison Matrix */}
          <div className="border border-slate-200 bg-white overflow-x-auto">
            <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Empirical Model Validation Scorecard — {backtest.targetTournament.title}
              </h3>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                C++ runtime {backtest.computeTimeMs} ms
              </span>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                <tr>
                  <th className="py-2.5 px-4">Evaluation Metric</th>
                  <th className="py-2.5 px-4 text-right">Bayesian Plackett–Luce (C++)</th>
                  <th className="py-2.5 px-4 text-right">Legacy Spreadsheet Formula</th>
                  <th className="py-2.5 px-4 text-right">Recency Percentile Baseline</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {metricRows.map((row) => {
                  const vals = [row.pl, row.leg, row.base];
                  const bestVal = row.better === 'higher' ? Math.max(...vals) : Math.min(...vals);
                  const isBest = (v: number) => Math.abs(v - bestVal) < 1e-6;
                  return (
                    <tr key={row.label} className="hover:bg-slate-50/70">
                      <td className="py-2 px-4 font-medium text-slate-800">{row.label}</td>
                      <td
                        className={`py-2 px-4 text-right font-mono tabular-nums ${
                          isBest(row.pl) ? 'text-blue-700 font-semibold bg-blue-50/40' : 'text-slate-700'
                        }`}
                      >
                        {row.fmt(row.pl)}
                      </td>
                      <td
                        className={`py-2 px-4 text-right font-mono tabular-nums ${
                          isBest(row.leg) ? 'text-emerald-700 font-semibold' : 'text-slate-700'
                        }`}
                      >
                        {row.fmt(row.leg)}
                      </td>
                      <td
                        className={`py-2 px-4 text-right font-mono tabular-nums ${
                          isBest(row.base) ? 'text-emerald-700 font-semibold' : 'text-slate-700'
                        }`}
                      >
                        {row.fmt(row.base)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Two Diagnostic Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7">
              <BacktestScatterPlot teams={backtest.teams} />
            </div>
            <div className="lg:col-span-5">
              <CalibrationPlot
                plBins={backtest.metrics.plackettLuce.calibrationBins}
                legacyBins={backtest.metrics.legacy.calibrationBins}
              />
            </div>
          </div>

          {/* Team-by-Team vs Event-by-Event Results */}
          <div className="border border-slate-200 bg-white">
            <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setSubTab('teams')}
                  className={`text-xs font-semibold pb-1 border-b-2 cursor-pointer ${
                    subTab === 'teams'
                      ? 'border-blue-700 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Team-by-Team Predictions ({backtest.teams.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('events')}
                  className={`text-xs font-semibold pb-1 border-b-2 cursor-pointer ${
                    subTab === 'events'
                      ? 'border-blue-700 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Per-Event Error Breakdown ({backtest.eventMetrics.length})
                </button>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                Proj Team Score sums expected event ranks (with drop-worst)
              </span>
            </div>

            {subTab === 'teams' ? (
              <div ref={teamScrollRef} className="overflow-x-auto max-h-[520px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <tr>
                      <th className="py-2 px-3 text-right">Actual</th>
                      <th className="py-2 px-3">Team / Program</th>
                      <th className="py-2 px-2">State</th>
                      <th className="py-2 px-2 text-right">Actual Score</th>
                      <th className="py-2 px-2 text-right">PL Pred Place</th>
                      <th
                        className="py-2 px-2 text-right"
                        title="Projected Team Score: simulated tournament total summed across all official event placements"
                      >
                        Proj Team Score
                      </th>
                      <th className="py-2 px-2 text-right">80% Score CI</th>
                      <th className="py-2 px-2 text-center">Hit</th>
                      <th className="py-2 px-2 text-right">Legacy Pred</th>
                      <th className="py-2 px-3 text-right">Prior Tourneys</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleBacktestTeams.map((t) => (
                      <tr key={t.competitorId} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          #{t.actualRank}
                        </td>
                        <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap">
                          {t.displayName}
                        </td>
                        <td className="py-2 px-2 font-mono text-slate-600">{t.state}</td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-900">
                          {t.actualScore.toFixed(0)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums font-medium text-blue-700">
                          #{t.plPredRank}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-800">
                          {t.plExpectedScore.toFixed(1)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-500">
                          {t.plScoreLow80.toFixed(0)}–{t.plScoreHigh80.toFixed(0)}
                        </td>
                        <td className="py-2 px-2 text-center">
                          {t.in80CI ? (
                            <Check className="w-3.5 h-3.5 text-emerald-700 inline" />
                          ) : (
                            <XIcon className="w-3.5 h-3.5 text-slate-300 inline" />
                          )}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-600">
                          #{t.legacyPredRank}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                          {t.priorTournaments}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {visibleTeamLimit < totalTeamCount && (
                  <div
                    ref={teamSentinelRef}
                    className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600"
                  >
                    <span className="font-mono">
                      Showing {visibleBacktestTeams.length} of {totalTeamCount} teams
                    </span>
                    <button
                      type="button"
                      onClick={() => setVisibleTeamLimit(totalTeamCount)}
                      className="border border-slate-300 bg-white hover:bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-800 cursor-pointer"
                    >
                      Show all {totalTeamCount}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <tr>
                      <th className="py-2 px-4">Official Event</th>
                      <th className="py-2 px-3 text-right">PL Event MAE</th>
                      <th className="py-2 px-3 text-right">Legacy MAE</th>
                      <th className="py-2 px-3 text-right">Baseline MAE</th>
                      <th className="py-2 px-3 text-right">PL Log Loss</th>
                      <th className="py-2 px-3 text-right">Legacy Log Loss</th>
                      <th className="py-2 px-4 text-right">Pairs Tested</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {backtest.eventMetrics.map((em) => (
                      <tr key={em.eventName} className="hover:bg-slate-50/70">
                        <td className="py-2 px-4 font-medium text-slate-900">{em.eventName}</td>
                        <td
                          className={`py-2 px-3 text-right font-mono tabular-nums ${
                            em.plMAE <= em.legacyMAE ? 'text-blue-700 font-semibold' : 'text-slate-700'
                          }`}
                        >
                          {em.plMAE.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                          {em.legacyMAE.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                          {em.baselineMAE.toFixed(2)}
                        </td>
                        <td
                          className={`py-2 px-3 text-right font-mono tabular-nums ${
                            em.plLogLoss <= em.legacyLogLoss ? 'text-emerald-700 font-semibold' : 'text-slate-700'
                          }`}
                        >
                          {em.plLogLoss.toFixed(3)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                          {em.legacyLogLoss.toFixed(3)}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-500">
                          {em.pairsEvaluated.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
