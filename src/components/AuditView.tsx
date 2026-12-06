import React, { useMemo, useState } from 'react';
import type { AnalysisResponse } from '../lib/types.ts';

const CRITIQUE_MATRIX = [
  {
    flaw: 'Superscoring mixed into team predictions',
    legacy: 'Combined A/B/C teams into one school score while predicting single-team Nationals finishes.',
    upgrade: 'Explicit Team Mode (preserves school + suffix) vs. Superscored Program Mode + hierarchical school-program prior.',
  },
  {
    flaw: 'Circular tournament competitiveness kₜ',
    legacy: 'Iteratively estimated tournament strength kₜ from team scores Sᵢ, then used kₜ² to warp placements.',
    upgrade: 'Joint Bayesian Plackett–Luce estimation across the shared-team tournament network without circular multipliers.',
  },
  {
    flaw: 'Arbitrary fixed weights & decay',
    legacy: 'Hardcoded 0.95^weeks · N⁰·²⁵ · k⁰·⁵ · (0.5 online) across all 23 events equally.',
    upgrade: 'Event-specific temporal drift λₑ learned from within-season repeat volatility plus configurable online reliability.',
  },
  {
    flaw: 'Single-event ringers & isolated clusters inflating ranks',
    legacy: 'A team competing in 1 event (e.g., placing 1st locally) or 1 isolated mini-invite received inflated overall/event estimates.',
    upgrade: 'Drops 1-event / ultra-sparse teams (<4 official events overall, <2 per-event), downweights them in school priors, and widens cluster σ.',
  },
  {
    flaw: 'Broken builds & single-day crashes punishing consistent contenders',
    legacy: 'Squared log penalties heavily punished a mechanical failure (e.g., broken robot dropping from 1st to 40th once).',
    upgrade: 'Asymmetric 2-pass IRLS Student-t weighting downweights catastrophic single-day collapses (down to 1.5% weight) without biasing normal variance.',
  },
  {
    flaw: 'Trial, exhibition, NS, & special scoring mixing',
    legacy: 'Manual workbook exclusions, 1,404 missing-event penalties, and ad-hoc WI sheets.',
    upgrade: 'SciolyFF parser cleanly filters trials & exhibitions, separates NS/DQ/Unknown as unobserved, and preserves drop-worst flags.',
  },
  {
    flaw: 'Fragmented invitational nicknames & Div B season gap',
    legacy: 'Split schools like Novi (Green), Novi (White), and Novi (Hello Kitty) and had zero preseason projection before early Div B invites.',
    upgrade: 'Deterministic per-tournament slot mapping (Novi 1, Novi 2…), Empirical Bayes YoY carryover, and Div B preseason carryover for unplayed teams.',
  },
];

function shortLabel(name: string): string {
  const abbrevs: Record<string, string> = {
    'Anatomy and Physiology': 'Anat',
    'Chemistry Lab': 'Chem',
    'Disease Detectives': 'Disease',
    'Dynamic Planet': 'DynPl',
    'Experimental Design': 'ExpDes',
    'Materials Science': 'MatSci',
    'Microbe Mission': 'Microbe',
    'Rocks and Minerals': 'Rocks',
    'Water Quality': 'WaterQ',
    'Write It Do It': 'WIDI',
    'Engineering CAD': 'CAD',
    'Remote Sensing': 'RemSen',
    'Electric Vehicle': 'ElecVeh',
    'Geologic Mapping': 'GeoMap',
    'Detector Building': 'Detect',
    'Environmental Chemistry': 'EnvChm',
    'Reach for the Stars': 'Stars',
    "Can't Judge a Powder": 'Powder',
    'Potions and Poisons': 'Potions',
    'Green Generation': 'Green',
    'Ping Pong Parachute': 'PPP',
    'Codebusters': 'Code',
    'Astronomy': 'Astro',
    'Robot Tour': 'Robot',
    'Fermi Questions': 'Fermi',
    'Wind Power': 'Wind',
    'Forestry': 'Forest',
    'Forensics': 'Forens',
    'Optics': 'Optics',
    'Air Trajectory': 'AirTraj',
    'Flight': 'Flight',
    'Scrambler': 'Scramb',
    'Towers': 'Towers',
    'Bridge': 'Bridge',
    'Helicopter': 'Heli',
    'Hovercraft': 'Hover',
    'Boomilever': 'Boomi',
    'Meteorology': 'Meteo',
    'Road Scholar': 'RoadSch',
    'Crime Busters': 'Crime',
    'Fossils': 'Fossils',
    'Entomology': 'Entom',
    'Ecology': 'Ecology',
    'Bungee Drop': 'Bungee',
    'Circuit Lab': 'Circuit',
    'Designer Genes': 'DesGen',
    'Machines': 'Machin',
    'Heredity': 'Hered',
    'Solar System': 'Solar',
  };
  return abbrevs[name] || name.slice(0, 6);
}

function corrCellBg(r: number, isDiag: boolean): string {
  if (isDiag) return '#e2e8f0';
  if (r >= 0.72) return '#1d4ed8';
  if (r >= 0.58) return '#3b82f6';
  if (r >= 0.42) return '#60a5fa';
  if (r >= 0.28) return '#93c5fd';
  if (r >= 0.14) return '#dbeafe';
  if (r > -0.1) return '#f8fafc';
  if (r > -0.3) return '#fef3c7';
  return '#fecaca';
}

export function AuditView({ data }: { data: AnalysisResponse }) {
  const { audit, events, eventCorrelationMatrix } = data;
  const corrEvents = eventCorrelationMatrix?.events || [];
  const [focusEvent, setFocusEvent] = useState<string>(() => corrEvents[0] || events[0]?.name || '');

  const effectiveFocus = corrEvents.includes(focusEvent) ? focusEvent : corrEvents[0] || '';
  const focusIdx = corrEvents.indexOf(effectiveFocus);

  // Ranked correlations for the selected focus event
  const focusCorrelations = useMemo(() => {
    if (!eventCorrelationMatrix || focusIdx < 0) return [];
    const row = eventCorrelationMatrix.matrix[focusIdx] || [];
    const ovRow = eventCorrelationMatrix.overlaps[focusIdx] || [];
    return corrEvents
      .map((evName, j) => ({
        eventName: evName,
        r: row[j] ?? 0,
        overlap: ovRow[j] ?? 0,
        isSelf: j === focusIdx,
      }))
      .filter((item) => !item.isSelf)
      .sort((a, b) => b.r - a.r);
  }, [eventCorrelationMatrix, focusIdx, corrEvents]);

  // Strongest cross-event pairs across entire slate
  const topPairs = useMemo(() => {
    if (!eventCorrelationMatrix) return [];
    const pairs: { a: string; b: string; r: number; overlap: number }[] = [];
    for (let i = 0; i < corrEvents.length; i++) {
      for (let j = i + 1; j < corrEvents.length; j++) {
        const overlap = eventCorrelationMatrix.overlaps[i]?.[j] ?? 0;
        if (overlap < 10) continue;
        pairs.push({
          a: corrEvents[i],
          b: corrEvents[j],
          r: eventCorrelationMatrix.matrix[i]?.[j] ?? 0,
          overlap,
        });
      }
    }
    return pairs.sort((x, y) => y.r - x.r).slice(0, 6);
  }, [eventCorrelationMatrix, corrEvents]);

  return (
    <div className="space-y-5">
      {/* Plain-English Explainer: What Skill theta, sigma, and Elo Mean */}
      <div className="border border-blue-200 bg-blue-50/60 p-4">
        <h2 className="text-sm font-display font-bold text-slate-900">
          Interpreting Model Metrics: Skill θ, Uncertainty ±σ, Projected Team Score &amp; Elo
        </h2>
        <div className="mt-2 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-slate-700 leading-relaxed">
          <div>
            <span className="font-semibold text-slate-900">Skill θ (±σ) — Latent Strength:</span>{' '}
            Log-odds ability centered at <span className="font-mono">0.0</span> for an average varsity team. Each{' '}
            <span className="font-mono">+1.0</span> gap means a <span className="font-mono">2.72×</span> higher chance of beating that opponent in a head-to-head matchup (
            <span className="font-mono">73%</span> win probability). <span className="font-mono">±σ</span> is our Bayesian uncertainty margin — it shrinks as a squad faces strong bridged invitationals.
          </div>
          <div>
            <span className="font-semibold text-slate-900">Chronological Elo (Base 1500):</span>{' '}
            Starts at <span className="font-mono">1500</span> (or seeded gently from prior-year θ when carryover is enabled) and updates chronologically after every tournament based on{' '}
            <span className="font-medium">opponent Elo in that field</span>. Beating 1750-rated teams at MIT gains far more Elo than winning a local invite against 1400-rated fields, with single-day broken-build crashes Huber-damped.
          </div>
          <div>
            <span className="font-semibold text-slate-900">Projected Team Score vs. Ev Rank Sum:</span>{' '}
            In Scioly, overall standings sum event placements (lower is better).{' '}
            <span className="font-medium">Proj Team Score</span> sums each team&apos;s simulated event finishes (applying drop-worst rules in Monte Carlo draws), while{' '}
            <span className="font-medium">Ev Rank Sum</span> adds integer event rank numbers (#1, #2, …) across the field.
          </div>
        </div>
      </div>

      {/* SciolyFF Ingestion & Outlier Audit Grid */}
      <div className="border border-slate-200 bg-white">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-display font-bold text-slate-900">
              Duosmium SciolyFF Data Integrity Audit ({data.params.year} Div {data.params.division})
            </h2>
            <p className="text-xs text-slate-500">
              Automatic cleaning, sparse-team filtering, broken-build crash damping, and C++17 optimization audit.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            C++ solver: {audit.computeTimeMs} ms
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          <div className="p-3">
            <div className="text-[11px] text-slate-500">Exhibition Excluded</div>
            <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-900">
              {audit.exhibitionRowsExcluded.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-500">Out of Varsity ranks</div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500">Trials Filtered</div>
            <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-900">
              {audit.trialEventsFilteredCount.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-500">
              {data.params.includeTrials ? 'Included via toggle' : 'Separated from totals'}
            </div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500">NS / DQ / Unk</div>
            <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-900">
              {(audit.nsEntriesSeparated + audit.dqEntriesTracked + audit.unknownEntriesSeparated).toLocaleString()}
            </div>
            <div className="text-[10px] font-mono tabular-nums text-slate-500">
              {audit.nsEntriesSeparated} NS · {audit.dqEntriesTracked} DQ
            </div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500">Multi-Team Graph</div>
            <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-900">
              {audit.multiTeamSchoolsCount.toLocaleString()}
            </div>
            <div className="text-[10px] font-mono tabular-nums text-slate-500">
              {audit.graphComponentsCount} clusters
            </div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500">Prev-Yr Priors</div>
            <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-blue-700">
              {audit.prevYearLoaded ? audit.carryoverPriorsApplied.toLocaleString() : 'Off'}
            </div>
            <div className="text-[10px] font-mono tabular-nums text-slate-500">
              {audit.prevYearLoaded ? `${audit.prevYearLoaded} (${audit.prevYearTournamentsCount}T)` : 'None loaded'}
            </div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500">1-Event Dropped</div>
            <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-amber-700">
              {audit.singleEventDroppedCount.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-500">Sparse inflation guard</div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500">Crashes Damped</div>
            <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-emerald-700">
              {audit.outlierPlacementsDownweighted.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-500">Broken-build outliers</div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500">Div B Preseason</div>
            <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-blue-700">
              {data.params.division === 'B' ? audit.divBPreseasonProjectedCount.toLocaleString() : '0'}
            </div>
            <div className="text-[10px] text-slate-500">
              {data.params.division === 'B' ? 'Unplayed carryover' : 'Active in Div B only'}
            </div>
          </div>
        </div>
      </div>

      {/* E x E Event-to-Event Skill Correlation Matrix & Interactive Predictor */}
      {eventCorrelationMatrix && corrEvents.length >= 2 && (
        <div className="border border-slate-200 bg-white">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Cross-Event Skill Correlation Matrix ({corrEvents.length} × {corrEvents.length} Official Events)
              </h3>
              <p className="text-xs text-slate-500">
                Pearson correlation r(θᵢ, θⱼ) showing how strongly excelling in one event predicts performance in every other event across teams. Click any event row to inspect its predictor bars.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-600 shrink-0">
              <span className="font-medium">Focus Event:</span>
              <select
                aria-label="Focus Event for Correlation Breakdown"
                value={effectiveFocus}
                onChange={(e) => setFocusEvent(e.target.value)}
                className="border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-900 focus:outline-none focus:border-blue-600"
              >
                {corrEvents.map((ev) => (
                  <option key={ev} value={ev}>
                    {ev}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-slate-200">
            {/* Heatmap Grid */}
            <div className="xl:col-span-7 p-4 overflow-auto">
              <div className="flex items-center justify-between gap-2 mb-2 text-[11px] font-mono text-slate-500">
                <span>Hover cell for exact r &amp; team sample · Click row label to focus</span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 inline-block border border-slate-200" style={{ backgroundColor: '#fef3c7' }} /> ≤ 0
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 inline-block border border-slate-200" style={{ backgroundColor: '#dbeafe' }} /> +0.2
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 inline-block border border-slate-200" style={{ backgroundColor: '#60a5fa' }} /> +0.5
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 inline-block border border-slate-200" style={{ backgroundColor: '#1d4ed8' }} /> ≥ +0.75
                  </span>
                </div>
              </div>
              <table className="border-collapse text-[9.5px] font-mono tabular-nums select-none">
                <thead>
                  <tr>
                    <th className="p-0.5 text-left sticky left-0 bg-white z-10 min-w-[68px]" />
                    {corrEvents.map((ev, j) => (
                      <th
                        key={ev}
                        title={ev}
                        onClick={() => setFocusEvent(ev)}
                        className={`p-0.5 text-center font-normal cursor-pointer w-[24px] min-w-[24px] ${
                          j === focusIdx ? 'text-blue-700 font-bold bg-blue-50' : 'text-slate-500 hover:text-slate-900'
                        }`}
                      >
                        <div className="truncate w-[24px]">{shortLabel(ev)}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {corrEvents.map((rowEv, i) => {
                    const isFocused = i === focusIdx;
                    return (
                      <tr key={rowEv} className={isFocused ? 'ring-1 ring-blue-500' : ''}>
                        <td
                          onClick={() => setFocusEvent(rowEv)}
                          title={rowEv}
                          className={`sticky left-0 z-10 pr-1.5 py-0.5 text-left cursor-pointer whitespace-nowrap border-r border-slate-200 ${
                            isFocused ? 'bg-blue-50 text-blue-800 font-bold' : 'bg-white text-slate-700 hover:text-blue-700'
                          }`}
                        >
                          {shortLabel(rowEv)}
                        </td>
                        {corrEvents.map((colEv, j) => {
                          const r = eventCorrelationMatrix.matrix[i]?.[j] ?? 0;
                          const overlap = eventCorrelationMatrix.overlaps[i]?.[j] ?? 0;
                          const isDiag = i === j;
                          const bg = corrCellBg(r, isDiag);
                          const lightText = !isDiag && r >= 0.58;
                          return (
                            <td
                              key={colEv}
                              onClick={() => setFocusEvent(rowEv)}
                              title={`${rowEv} ↔ ${colEv}\nPearson r = ${r.toFixed(3)}\nShared contenders = ${overlap}`}
                              style={{ backgroundColor: bg }}
                              className={`w-[24px] h-[22px] text-center border border-white cursor-pointer transition-opacity hover:opacity-85 ${
                                lightText ? 'text-white' : 'text-slate-800'
                              }`}
                            >
                              {isDiag ? '1' : r.toFixed(1).replace(/^0\./, '.').replace(/^-0\./, '-.')}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Ranked Correlation Bars for Focus Event + Top Pairs */}
            <div className="xl:col-span-5 p-4 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <h4 className="text-xs font-semibold text-slate-900">
                    How Excelling in <span className="text-blue-700">{effectiveFocus}</span> Predicts Other Events
                  </h4>
                  <span className="text-[11px] font-mono text-slate-500">Pearson r</span>
                </div>
                <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                  {focusCorrelations.map((item) => {
                    const widthPct = Math.min(100, Math.max(4, Math.abs(item.r) * 100));
                    const isPos = item.r >= 0;
                    return (
                      <button
                        key={item.eventName}
                        type="button"
                        onClick={() => setFocusEvent(item.eventName)}
                        className="w-full text-left flex items-center gap-2 text-xs hover:bg-slate-50 px-1 py-0.5 cursor-pointer"
                      >
                        <span className="w-36 truncate text-slate-800 font-medium shrink-0" title={item.eventName}>
                          {item.eventName}
                        </span>
                        <div className="flex-1 h-2.5 bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full ${isPos ? 'bg-blue-700' : 'bg-amber-600'}`}
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                        <span className="w-12 text-right font-mono tabular-nums text-[11px] font-semibold text-slate-800 shrink-0">
                          {item.r >= 0 ? `+${item.r.toFixed(2)}` : item.r.toFixed(2)}
                        </span>
                        <span className="w-11 text-right font-mono tabular-nums text-[10px] text-slate-400 shrink-0">
                          n={item.overlap}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {topPairs.length > 0 && (
                <div className="border-t border-slate-200 pt-3">
                  <div className="text-[11px] font-semibold text-slate-700 mb-1.5">
                    Strongest Cross-Event Skill Links ({data.params.year} Div {data.params.division})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {topPairs.map((pair) => (
                      <div
                        key={`${pair.a}-${pair.b}`}
                        className="border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] flex items-center justify-between gap-2"
                      >
                        <span className="truncate text-slate-800" title={`${pair.a} ↔ ${pair.b}`}>
                          {shortLabel(pair.a)} ↔ {shortLabel(pair.b)}
                        </span>
                        <span className="font-mono font-semibold text-blue-700 shrink-0">
                          r={pair.r.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Methodological Comparison Matrix */}
      <div className="border border-slate-200 bg-white overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Methodological Upgrades Over the Legacy Spreadsheet Pipeline
          </h3>
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
            <tr>
              <th className="py-2.5 px-4 w-56">Identified Limitation</th>
              <th className="py-2.5 px-4">Legacy Spreadsheet Approach (2024/2025)</th>
              <th className="py-2.5 px-4">C++17 Bayesian Plackett–Luce &amp; Elo Solution</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {CRITIQUE_MATRIX.map((row) => (
              <tr key={row.flaw} className="hover:bg-slate-50/70 align-top">
                <td className="py-2.5 px-4 font-semibold text-slate-900">{row.flaw}</td>
                <td className="py-2.5 px-4 text-slate-600">{row.legacy}</td>
                <td className="py-2.5 px-4 text-slate-900">{row.upgrade}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Event-Specific Drift & Cross-Year Persistence Diagnostics */}
      <div className="border border-slate-200 bg-white">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Empirical Event Drift &amp; Year-over-Year Persistence ({events.length} events)
          </h3>
          <span className="text-[11px] text-slate-500">
            YoY r measures how strongly {audit.prevYearLoaded || 'prior'} skill in the same event predicts {data.params.year} performance
          </span>
        </div>
        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
              <tr>
                <th className="py-2 px-4">Event</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3 text-right">Clean Observations</th>
                <th className="py-2 px-3 text-right">Empirical Drift λ / wk</th>
                <th className="py-2 px-3 text-right">YoY Event Corr (r)</th>
                <th className="py-2 px-4 text-right">Matched Teams</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {events.map((ev) => (
                <tr key={ev.name} className="hover:bg-slate-50/70">
                  <td className="py-2 px-4 font-medium text-slate-900">{ev.name}</td>
                  <td className="py-2 px-3 font-mono text-[11px]">
                    <span className="border border-slate-200 px-1.5 py-0.5 text-slate-600">
                      {ev.trial ? 'Trial' : 'Official'}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                    {ev.observations.toLocaleString()}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-blue-700">
                    {(ev.driftRate * 100).toFixed(2)}%
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700">
                    {ev.overlapTeams >= 3 ? `r = ${ev.prevYearCorr.toFixed(2)}` : 'New / Rotated'}
                  </td>
                  <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-500">
                    {ev.overlapTeams > 0 ? ev.overlapTeams.toLocaleString() : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
