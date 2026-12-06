import React, { useState } from 'react';
import type { BacktestResponse, BacktestTeamRow, OverallRankingRow } from '../lib/types.ts';

export function MonteCarloHistogram({
  bins,
  expectedScore,
  low80,
  high80,
}: {
  bins: OverallRankingRow['scoreHistogram'];
  expectedScore: number;
  low80: number;
  high80: number;
}) {
  if (!bins || bins.length === 0) {
    return (
      <div className="border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
        Team is outside the top 60 Championship Monte Carlo simulation pool; analytic expectation is reported.
      </div>
    );
  }

  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const minDomain = bins[0].minScore;
  const maxDomain = bins[bins.length - 1].maxScore;
  const span = Math.max(1, maxDomain - minDomain);

  const toPct = (val: number) => Math.max(0, Math.min(100, ((val - minDomain) / span) * 100));
  const lowPct = toPct(low80);
  const highPct = toPct(high80);
  const meanPct = toPct(expectedScore);

  return (
    <div className="border border-slate-200 bg-white p-3">
      <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
        <span>Simulated Championship Score Distribution (2,000 draws)</span>
        <span className="font-mono tabular-nums text-slate-700">
          80% CI: {low80.toFixed(0)}–{high80.toFixed(0)}
        </span>
      </div>
      <div className="relative h-28 flex items-end gap-1 pt-4 pb-1 border-b border-slate-200">
        {/* 80% CI shaded band */}
        <div
          className="absolute top-0 bottom-0 bg-blue-50/80 border-x border-blue-200 pointer-events-none"
          style={{ left: `${lowPct}%`, width: `${Math.max(1, highPct - lowPct)}%` }}
        />
        {/* Expected score vertical marker */}
        <div
          className="absolute top-0 bottom-0 w-px bg-blue-700 pointer-events-none z-10"
          style={{ left: `${meanPct}%` }}
        />
        {bins.map((b, idx) => {
          const hPct = Math.round((b.count / maxCount) * 100);
          return (
            <div key={idx} className="relative z-10 flex-1 flex flex-col items-center justify-end h-full group">
              <div
                className="w-full bg-slate-800/85 hover:bg-blue-700 transition-colors"
                style={{ height: `${Math.max(2, hPct)}%` }}
                title={`Score ${b.binLabel}: ${b.count} simulations`}
              />
            </div>
          );
        })}
      </div>
      <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-500 mt-1.5">
        <span>{minDomain}</span>
        <span className="text-blue-700 font-medium">E[Score] = {expectedScore.toFixed(1)}</span>
        <span>{maxDomain}</span>
      </div>
    </div>
  );
}

export function BacktestScatterPlot({ teams }: { teams: BacktestTeamRow[] }) {
  const [hovered, setHovered] = useState<BacktestTeamRow | null>(null);

  if (teams.length === 0) {
    return (
      <div className="h-72 flex items-center justify-center border border-slate-200 bg-slate-50 text-xs text-slate-500">
        No competing teams to plot.
      </div>
    );
  }

  const W = 540;
  const H = 310;
  const PAD = { top: 18, right: 20, bottom: 38, left: 48 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const allVals = teams.flatMap((t) => [t.actualScore, t.plScoreLow80, t.plScoreHigh80, t.plExpectedScore]);
  const minV = Math.max(0, Math.floor(Math.min(...allVals) / 50) * 50);
  const maxV = Math.ceil(Math.max(...allVals) / 50) * 50;
  const span = Math.max(50, maxV - minV);

  const sx = (v: number) => PAD.left + ((v - minV) / span) * plotW;
  const sy = (v: number) => PAD.top + plotH - ((v - minV) / span) * plotH;

  const ticks = 4;
  const tickValues = Array.from({ length: ticks + 1 }, (_, i) => Math.round(minV + (span * i) / ticks));

  return (
    <div className="border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between mb-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Predicted vs. Actual Score (with 80% Intervals)</h3>
          <p className="text-xs text-slate-500">Strict pre-tournament cutoff; lower score is stronger</p>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-mono text-slate-600">
          <span className="flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 bg-blue-700" /> Inside 80% CI
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 bg-amber-600" /> Outside 80% CI
          </span>
        </div>
      </div>

      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto overflow-visible">
          {tickValues.map((tv) => (
            <g key={tv}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={sy(tv)}
                y2={sy(tv)}
                stroke="#e2e8f0"
                strokeWidth={1}
              />
              <line
                x1={sx(tv)}
                x2={sx(tv)}
                y1={PAD.top}
                y2={H - PAD.bottom}
                stroke="#e2e8f0"
                strokeWidth={1}
              />
              <text
                x={PAD.left - 8}
                y={sy(tv) + 3}
                textAnchor="end"
                className="fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                {tv}
              </text>
              <text
                x={sx(tv)}
                y={H - PAD.bottom + 14}
                textAnchor="middle"
                className="fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                {tv}
              </text>
            </g>
          ))}

          {/* Identity line y = x */}
          <line
            x1={sx(minV)}
            y1={sy(minV)}
            x2={sx(maxV)}
            y2={sy(maxV)}
            stroke="#64748b"
            strokeDasharray="4 4"
            strokeWidth={1.25}
          />

          {/* Points & vertical 80% prediction interval whiskers */}
          {teams.map((t) => {
            const cx = sx(t.actualScore);
            const cy = sy(t.plExpectedScore);
            const yLo = sy(t.plScoreLow80);
            const yHi = sy(t.plScoreHigh80);
            const isHov = hovered?.competitorId === t.competitorId;
            const color = t.in80CI ? '#1d4ed8' : '#d97706';
            return (
              <g
                key={t.competitorId}
                className="cursor-pointer"
                onMouseEnter={() => setHovered(t)}
                onMouseLeave={() => setHovered(null)}
              >
                <line
                  x1={cx}
                  x2={cx}
                  y1={yLo}
                  y2={yHi}
                  stroke={color}
                  strokeOpacity={isHov ? 0.9 : 0.28}
                  strokeWidth={isHov ? 2 : 1.2}
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r={isHov ? 5 : 3.3}
                  fill={color}
                  stroke="#ffffff"
                  strokeWidth={1}
                />
              </g>
            );
          })}

          <text
            x={PAD.left + plotW / 2}
            y={H - 5}
            textAnchor="middle"
            className="fill-slate-600 text-[11px] font-medium"
          >
            Actual Tournament Score
          </text>
          <text
            x={14}
            y={PAD.top + plotH / 2}
            textAnchor="middle"
            transform={`rotate(-90 14 ${PAD.top + plotH / 2})`}
            className="fill-slate-600 text-[11px] font-medium"
          >
            Predicted Score (PL)
          </text>
        </svg>

        {hovered && (
          <div className="mt-2 border border-slate-200 bg-slate-50 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-slate-900">{hovered.displayName}</span>
            <span className="font-mono tabular-nums text-slate-700">
              Actual #{hovered.actualRank} ({hovered.actualScore.toFixed(0)}) · PL #{hovered.plPredRank} (
              {hovered.plExpectedScore.toFixed(0)}, 80% CI {hovered.plScoreLow80.toFixed(0)}–
              {hovered.plScoreHigh80.toFixed(0)}) · Legacy #{hovered.legacyPredRank}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function CalibrationPlot({
  plBins,
  legacyBins,
}: {
  plBins: BacktestResponse['metrics']['plackettLuce']['calibrationBins'];
  legacyBins: BacktestResponse['metrics']['legacy']['calibrationBins'];
}) {
  const W = 440;
  const H = 310;
  const PAD = { top: 18, right: 20, bottom: 38, left: 46 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const sx = (p: number) => PAD.left + p * plotW;
  const sy = (p: number) => PAD.top + plotH - p * plotH;

  const plActive = plBins.filter((b) => b.count > 0);
  const legActive = legacyBins.filter((b) => b.count > 0);

  const toPolyline = (pts: typeof plBins) =>
    pts.map((b) => `${sx(b.predictedProb).toFixed(1)},${sy(b.actualRate).toFixed(1)}`).join(' ');

  return (
    <div className="border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between mb-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Pairwise Win Probability Calibration</h3>
          <p className="text-xs text-slate-500">Predicted P(A beats B) vs. observed empirical win rate</p>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-mono text-slate-600">
          <span className="flex items-center gap-1">
            <span className="inline-block w-3 h-0.5 bg-blue-700" /> PL (C++)
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block w-3 h-0.5 bg-amber-600" /> Legacy
          </span>
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
        {[0, 0.25, 0.5, 0.75, 1.0].map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={sy(v)} y2={sy(v)} stroke="#e2e8f0" strokeWidth={1} />
            <line x1={sx(v)} x2={sx(v)} y1={PAD.top} y2={H - PAD.bottom} stroke="#e2e8f0" strokeWidth={1} />
            <text x={PAD.left - 8} y={sy(v) + 3} textAnchor="end" className="fill-slate-500 text-[10px] font-mono tabular-nums">
              {Math.round(v * 100)}%
            </text>
            <text x={sx(v)} y={H - PAD.bottom + 14} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono tabular-nums">
              {Math.round(v * 100)}%
            </text>
          </g>
        ))}

        {/* Perfect calibration y = x */}
        <line
          x1={sx(0)}
          y1={sy(0)}
          x2={sx(1)}
          y2={sy(1)}
          stroke="#64748b"
          strokeDasharray="4 4"
          strokeWidth={1.25}
        />

        {legActive.length > 1 && (
          <polyline
            fill="none"
            stroke="#d97706"
            strokeWidth={2}
            strokeDasharray="3 2"
            points={toPolyline(legActive)}
          />
        )}
        {legActive.map((b, i) => (
          <circle key={`l-${i}`} cx={sx(b.predictedProb)} cy={sy(b.actualRate)} r={3} fill="#d97706" />
        ))}

        {plActive.length > 1 && (
          <polyline fill="none" stroke="#1d4ed8" strokeWidth={2.5} points={toPolyline(plActive)} />
        )}
        {plActive.map((b, i) => (
          <circle
            key={`p-${i}`}
            cx={sx(b.predictedProb)}
            cy={sy(b.actualRate)}
            r={3.8}
            fill="#1d4ed8"
            stroke="#ffffff"
            strokeWidth={1}
          >
            <title>
              Bin {(b.binCenter * 100).toFixed(0)}%: Pred {(b.predictedProb * 100).toFixed(1)}% vs Actual{' '}
              {(b.actualRate * 100).toFixed(1)}% ({b.count} pairs)
            </title>
          </circle>
        ))}

        <text x={PAD.left + plotW / 2} y={H - 5} textAnchor="middle" className="fill-slate-600 text-[11px] font-medium">
          Predicted Head-to-Head Win Probability
        </text>
        <text
          x={14}
          y={PAD.top + plotH / 2}
          textAnchor="middle"
          transform={`rotate(-90 14 ${PAD.top + plotH / 2})`}
          className="fill-slate-600 text-[11px] font-medium"
        >
          Actual Win Rate
        </text>
      </svg>
    </div>
  );
}
