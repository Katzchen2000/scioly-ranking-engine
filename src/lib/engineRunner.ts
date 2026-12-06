import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { computeSeasonEloTrajectories } from './elo.ts';
import type { CompactEngineDataset } from './sciolyff.ts';
import type {
  AnalysisParams,
  AnalysisResponse,
  BacktestResponse,
  EventCorrelationMatrix,
  EventRankingRow,
  NormalizedTournament,
  OverallRankingRow,
} from './types.ts';

const WORKSPACE_ROOT = process.cwd();
const BIN_PATH = path.resolve(WORKSPACE_ROOT, 'bin', 'scioly_engine');
const CPP_PATH = path.resolve(WORKSPACE_ROOT, 'cpp', 'scioly_engine.cpp');

export async function ensureCppBinary(): Promise<string> {
  if (fs.existsSync(BIN_PATH)) {
    return BIN_PATH;
  }
  await fs.promises.mkdir(path.dirname(BIN_PATH), { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const proc = spawn('g++', ['-O3', '-std=c++17', '-o', BIN_PATH, CPP_PATH], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`C++ compile failed (${code}): ${stderr}`));
    });
  });
  return BIN_PATH;
}

export interface PrevYearCompetitorMeta {
  id: string;
  programKey: string;
  slot: number;
  displayName: string;
  school: string;
  suffix: string;
  state: string;
  baseState: string;
  tournamentsAttended: number;
  eventsCovered: number;
}

export interface PrevYearPriorSnapshot {
  year: string;
  tournamentsCount: number;
  multiTeamPrograms: Set<string>;
  competitorMetas: Map<string, PrevYearCompetitorMeta>;
  overallByCompetitor: Map<
    string,
    { meanTheta: number; rank: number; expectedScore: number; tournamentsAttended: number }
  >;
  overallByProgram: Map<string, number>;
  eventByKey: Map<string, { theta: number; evidence: number; rank: number }>;
  eventByProgram: Map<string, { theta: number; evidence: number }>;
}

export function serializeEngineInput(
  dataset: CompactEngineDataset,
  params: AnalysisParams,
  engineMode: 'ANALYZE' | 'BACKTEST',
  targetTourneyIdx: number,
  prevPrior?: PrevYearPriorSnapshot | null
): { inputText: string; carryoverPriorsApplied: number } {
  const lines: string[] = [];
  const stateUpper = (params.state || 'ALL').toUpperCase();
  const cw = Number.isFinite(params.carryoverWeight) ? params.carryoverWeight : 0.45;

  const compPriorLines: string[] = [];
  const evPriorLines: string[] = [];
  let carryoverPriorsApplied = 0;

  if (prevPrior && cw > 0) {
    for (let cIdx = 0; cIdx < dataset.competitors.length; cIdx++) {
      const c = dataset.competitors[cIdx];
      const exactOverall = prevPrior.overallByCompetitor.get(c.id);
      const progOverall = prevPrior.overallByProgram.get(c.programKey);
      const meanTh = exactOverall
        ? exactOverall.meanTheta
        : progOverall !== undefined
          ? 0.55 * progOverall
          : 0;
      if (exactOverall || progOverall !== undefined) {
        compPriorLines.push(`${cIdx} ${meanTh.toFixed(4)}`);
        carryoverPriorsApplied++;
      }

      for (let eIdx = 0; eIdx < dataset.events.length; eIdx++) {
        const evName = dataset.events[eIdx].name;
        const exactEv = prevPrior.eventByKey.get(`${evName}::${c.id}`);
        if (exactEv && exactEv.evidence > 0) {
          evPriorLines.push(`${eIdx} ${cIdx} ${exactEv.theta.toFixed(4)} ${exactEv.evidence}`);
        } else {
          const progEv = prevPrior.eventByProgram.get(`${evName}::${c.programKey}`);
          if (progEv && progEv.evidence > 0) {
            evPriorLines.push(
              `${eIdx} ${cIdx} ${(0.55 * progEv.theta).toFixed(4)} ${Math.max(1, Math.round(progEv.evidence * 0.5))}`
            );
          }
        }
      }
    }
  }

  lines.push(
    `HEADER ${engineMode} ${params.onlineWeight.toFixed(4)} ${params.weeklyDecay.toFixed(4)} ${params.priorStrength.toFixed(4)} ${targetTourneyIdx} ${cw.toFixed(4)}`
  );
  lines.push(
    `COUNTS ${dataset.tournaments.length} ${dataset.events.length} ${dataset.competitors.length} ${dataset.observations.length} ${evPriorLines.length} ${compPriorLines.length}`
  );

  for (const t of dataset.tournaments) {
    lines.push(
      `${t.daysBeforeRef} ${t.isOnline ? 1 : 0} ${t.worstPlacingsDropped} ${t.teamCount}`
    );
  }

  for (const ev of dataset.events) {
    lines.push(`${ev.trial ? 1 : 0}`);
  }

  for (const c of dataset.competitors) {
    const matchesState =
      stateUpper === 'ALL' ||
      c.baseState.toUpperCase() === stateUpper ||
      c.state.toUpperCase() === stateUpper;
    lines.push(`${c.programIdx} ${matchesState ? 1 : 0} ${c.isCarryoverProjection ? 1 : 0}`);
  }

  for (const o of dataset.observations) {
    lines.push(
      `${o.tournamentIdx} ${o.eventIdx} ${o.competitorIdx} ${o.densePlace} ${o.rawPlace} ${o.fieldSize} ${o.points}`
    );
  }

  for (const line of compPriorLines) lines.push(line);
  for (const line of evPriorLines) lines.push(line);

  return {
    inputText: lines.join('\n') + '\n',
    carryoverPriorsApplied,
  };
}

export async function invokeCppEngine<T>(inputText: string): Promise<{ result: T; elapsedMs: number }> {
  const binPath = await ensureCppBinary();
  const t0 = Date.now();
  const stdout = await new Promise<string>((resolve, reject) => {
    const proc = spawn(binPath, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    proc.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    proc.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(outChunks).toString('utf8'));
      } else {
        const errText = Buffer.concat(errChunks).toString('utf8');
        reject(new Error(`C++ engine exited with code ${code}: ${errText}`));
      }
    });
    proc.stdin.write(inputText);
    proc.stdin.end();
  });

  const elapsedMs = Date.now() - t0;
  return {
    result: JSON.parse(stdout) as T,
    elapsedMs,
  };
}

export interface CppAnalyzeOutput {
  graphComponents: number;
  largestComponentTeams: number;
  simPoolSize: number;
  singleEventDroppedCount?: number;
  outlierPlacementsDownweighted?: number;
  divBPreseasonProjectedCount?: number;
  histMin: number;
  histStep: number;
  histBins: number;
  eventCorrelations?: {
    eIdxs: number[];
    matrix: number[][];
    overlaps: number[][];
  };
  eventMeta: {
    eIdx: number;
    kappa: number;
    driftRate: number;
    prevYearCorr?: number;
    overlapTeams?: number;
  }[];
  overall: {
    cIdx: number;
    rank: number;
    expectedScore: number;
    medianScore: number;
    low80: number;
    high80: number;
    meanSigma: number;
    winProb: number;
    top5Prob: number;
    top10Prob: number;
    compSize: number;
    legacyRank: number;
    legacyScore: number;
    hist: number[];
  }[];
  events: Record<
    string,
    {
      cIdx: number;
      rank: number;
      theta: number;
      sigma: number;
      expPlace: number;
      low80: number;
      high80: number;
      ev: number;
      legRank: number;
      legS: number;
      legExp: number;
    }[]
  >;
}

export function extractPrevPriorSnapshot(
  prevYear: string,
  raw: CppAnalyzeOutput,
  dataset: CompactEngineDataset
): PrevYearPriorSnapshot {
  const eventByKey = new Map<string, { theta: number; evidence: number; rank: number }>();
  const progEvAcc = new Map<string, { sumTheta: number; count: number; sumEv: number }>();
  const compThetaSum = new Map<number, { sum: number; count: number }>();

  for (let eIdx = 0; eIdx < dataset.events.length; eIdx++) {
    const ev = dataset.events[eIdx];
    const rows = raw.events[String(eIdx)] || [];
    for (const r of rows) {
      const comp = dataset.competitors[r.cIdx];
      if (!comp) continue;
      eventByKey.set(`${ev.name}::${comp.id}`, {
        theta: r.theta,
        evidence: r.ev,
        rank: r.rank,
      });

      if (!ev.trial) {
        const cur = compThetaSum.get(r.cIdx) || { sum: 0, count: 0 };
        cur.sum += r.theta;
        cur.count += 1;
        compThetaSum.set(r.cIdx, cur);
      }

      const pkKey = `${ev.name}::${comp.programKey}`;
      const pAcc = progEvAcc.get(pkKey) || { sumTheta: 0, count: 0, sumEv: 0 };
      const weight = comp.slot === 1 ? 1.5 : 0.7;
      pAcc.sumTheta += weight * r.theta;
      pAcc.count += weight;
      pAcc.sumEv += r.ev;
      progEvAcc.set(pkKey, pAcc);
    }
  }

  const eventByProgram = new Map<string, { theta: number; evidence: number }>();
  for (const [k, v] of progEvAcc.entries()) {
    if (v.count > 0) {
      eventByProgram.set(k, {
        theta: v.sumTheta / v.count,
        evidence: Math.round(v.sumEv),
      });
    }
  }

  const overallByCompetitor = new Map<
    string,
    { meanTheta: number; rank: number; expectedScore: number; tournamentsAttended: number }
  >();
  const progMeanAcc = new Map<string, { sum: number; w: number }>();
  const multiTeamPrograms = new Set<string>();

  const competitorMetas = new Map<string, PrevYearCompetitorMeta>();
  for (const row of raw.overall) {
    const comp = dataset.competitors[row.cIdx];
    if (!comp) continue;
    if (comp.slot >= 2) multiTeamPrograms.add(comp.programKey);
    const thAcc = compThetaSum.get(row.cIdx);
    const meanTheta = thAcc && thAcc.count > 0 ? thAcc.sum / thAcc.count : 0;
    const eventsCovered = thAcc?.count || 0;
    overallByCompetitor.set(comp.id, {
      meanTheta,
      rank: row.rank,
      expectedScore: row.expectedScore,
      tournamentsAttended: comp.tournamentsAttended,
    });
    competitorMetas.set(comp.id, {
      id: comp.id,
      programKey: comp.programKey,
      slot: comp.slot,
      displayName: comp.displayName,
      school: comp.school,
      suffix: comp.suffix,
      state: comp.state,
      baseState: comp.baseState,
      tournamentsAttended: comp.tournamentsAttended,
      eventsCovered,
    });
    const pm = progMeanAcc.get(comp.programKey) || { sum: 0, w: 0 };
    const wt = comp.slot === 1 ? 1.5 : 0.7;
    pm.sum += wt * meanTheta;
    pm.w += wt;
    progMeanAcc.set(comp.programKey, pm);
  }

  const overallByProgram = new Map<string, number>();
  for (const [pk, pm] of progMeanAcc.entries()) {
    if (pm.w > 0) overallByProgram.set(pk, pm.sum / pm.w);
  }

  return {
    year: prevYear,
    tournamentsCount: dataset.tournaments.length,
    multiTeamPrograms,
    competitorMetas,
    overallByCompetitor,
    overallByProgram,
    eventByKey,
    eventByProgram,
  };
}

export function formatAnalysisResponse(
  raw: CppAnalyzeOutput,
  dataset: CompactEngineDataset,
  tournaments: NormalizedTournament[],
  params: AnalysisParams,
  computeTimeMs: number,
  prevPrior?: PrevYearPriorSnapshot | null,
  carryoverPriorsApplied = 0
): AnalysisResponse {
  // Compute chronological Bayesian Elo trajectories for overall standing & all events
  const eloResult = computeSeasonEloTrajectories(dataset, {
    onlineWeight: params.onlineWeight,
    carryoverWeight: params.carryoverWeight,
    priors: prevPrior
      ? {
          overallMeanTheta: (cid, pkey) =>
            prevPrior.overallByCompetitor.get(cid)?.meanTheta ??
            (prevPrior.overallByProgram.get(pkey) ?? 0) * 0.55,
          eventTheta: (ev, cid, pkey) =>
            prevPrior.eventByKey.get(`${ev}::${cid}`)?.theta ??
            (prevPrior.eventByProgram.get(`${ev}::${pkey}`)?.theta ?? 0) * 0.55,
        }
      : null,
  });

  // Build lookup of per-competitor-event placings and per-competitor tournament history
  const compEventHistory = new Map<string, EventRankingRow['recentPlacings']>();
  const compEventsCovered = new Map<number, Set<number>>();
  const compObsCount = new Map<number, number>();
  const compTourneyEventCounts = new Map<string, number>();
  const compTourneySquad = new Map<string, string>();

  for (const o of dataset.observations) {
    compObsCount.set(o.competitorIdx, (compObsCount.get(o.competitorIdx) || 0) + 1);
    if (!compEventsCovered.has(o.competitorIdx)) {
      compEventsCovered.set(o.competitorIdx, new Set());
    }
    compEventsCovered.get(o.competitorIdx)!.add(o.eventIdx);

    const t = dataset.tournaments[o.tournamentIdx];
    const comp = dataset.competitors[o.competitorIdx];
    const evName = dataset.events[o.eventIdx]?.name || '';
    const eloStep = eloResult.eventTrajectory.get(`${evName}:${comp.id}:${t.id}`);
    const key = `${o.competitorIdx}:${o.eventIdx}`;
    if (!compEventHistory.has(key)) compEventHistory.set(key, []);
    compEventHistory.get(key)!.push({
      tournamentId: t.id,
      tournamentName: t.title,
      date: t.date,
      place: o.rawPlace,
      fieldSize: o.fieldSize,
      percentile: 1 - o.densePlace / (o.fieldSize + 1),
      isOnline: t.isOnline,
      squadLabel: o.squadLabel || undefined,
      eloAfter: eloStep ? Math.round(eloStep.eloAfter) : undefined,
      eloDelta: eloStep ? Math.round(eloStep.eloDelta) : undefined,
      fieldAvgElo: eloStep ? Math.round(eloStep.fieldAvgElo) : undefined,
    });

    const thKey = `${o.competitorIdx}:${o.tournamentIdx}`;
    compTourneyEventCounts.set(thKey, (compTourneyEventCounts.get(thKey) || 0) + 1);
    if (o.squadLabel && !compTourneySquad.has(thKey)) {
      compTourneySquad.set(thKey, o.squadLabel);
    }
  }

  // Build standing lookup per tournament
  const standingLookup = new Map<string, { actualPlace: number; actualScore: number; fieldSize: number }>();
  for (const [tid, rows] of dataset.actualTournamentStandings.entries()) {
    for (const r of rows) {
      standingLookup.set(`${tid}:${r.competitorId}`, {
        actualPlace: r.actualPlace,
        actualScore: r.actualScore,
        fieldSize: rows.length,
      });
    }
  }

  // Build per-event rankings & quick lookup for each competitor's event breakdown
  const eventRankings: Record<string, EventRankingRow[]> = {};
  const compEventBreakdown = new Map<number, OverallRankingRow['eventBreakdown']>();

  for (let eIdx = 0; eIdx < dataset.events.length; eIdx++) {
    const evName = dataset.events[eIdx].name;
    const rows = raw.events[String(eIdx)] || [];
    const formatted: EventRankingRow[] = [];

    for (const r of rows) {
      const comp = dataset.competitors[r.cIdx];
      const recent = (compEventHistory.get(`${r.cIdx}:${eIdx}`) || [])
        .slice()
        .sort((a, b) => b.date.localeCompare(a.date));

      const top3Count = recent.filter((x) => x.place <= 3).length;
      const prevEvInfo = prevPrior?.eventByKey.get(`${evName}::${comp.id}`) || null;
      const evElo = Math.round(eloResult.eventCurrentElo.get(`${evName}:${comp.id}`) ?? 1500);

      formatted.push({
        competitorId: comp.id,
        displayName: comp.displayName,
        school: comp.school,
        suffix: comp.suffix,
        state: comp.state,
        rank: r.rank,
        theta: r.theta,
        sigma: r.sigma,
        currentElo: evElo,
        expectedPlace: r.expPlace,
        placeLow80: r.low80,
        placeHigh80: r.high80,
        evidenceCount: r.ev,
        winRateTop3: recent.length > 0 ? top3Count / recent.length : 0,
        legacyRank: r.legRank,
        legacyScore: r.legS,
        legacyExpectedPlace: r.legExp,
        prevYearTheta: prevEvInfo ? prevEvInfo.theta : null,
        prevYearRank: prevEvInfo ? prevEvInfo.rank : null,
        recentPlacings: recent,
      });

      if (!compEventBreakdown.has(r.cIdx)) compEventBreakdown.set(r.cIdx, []);
      compEventBreakdown.get(r.cIdx)!.push({
        eventName: evName,
        rank: r.rank,
        expectedPlace: r.expPlace,
        placeLow80: r.low80,
        placeHigh80: r.high80,
        theta: r.theta,
        sigma: r.sigma,
        currentElo: evElo,
        evidenceCount: r.ev,
        legacyRank: r.legRank,
        legacyExpectedPlace: r.legExp,
        prevYearTheta: prevEvInfo ? prevEvInfo.theta : null,
      });
    }

    eventRankings[evName] = formatted;
  }

  // Build tournament participation per competitor
  const compTourneysAttendedList = new Map<number, number[]>();
  const seenCT = new Set<string>();
  for (const o of dataset.observations) {
    const k = `${o.competitorIdx}:${o.tournamentIdx}`;
    if (!seenCT.has(k)) {
      seenCT.add(k);
      if (!compTourneysAttendedList.has(o.competitorIdx)) {
        compTourneysAttendedList.set(o.competitorIdx, []);
      }
      compTourneysAttendedList.get(o.competitorIdx)!.push(o.tournamentIdx);
    }
  }

  const rankings: OverallRankingRow[] = raw.overall.map((row) => {
    const comp = dataset.competitors[row.cIdx];
    const tIdxs = compTourneysAttendedList.get(row.cIdx) || [];
    const tournamentHistory = tIdxs
      .map((ti) => {
        const tm = dataset.tournaments[ti];
        const st = standingLookup.get(`${tm.id}:${comp.id}`);
        const fieldSize = st ? st.fieldSize : Math.max(2, tm.teamCount);
        const actualPlace = st ? st.actualPlace : null;
        const pct =
          actualPlace !== null && fieldSize > 0
            ? Math.max(0, Math.min(1, 1 - actualPlace / (fieldSize + 1)))
            : 0.5;
        const eloStep = eloResult.overallTrajectory.get(`${comp.id}:${tm.id}`);
        return {
          tournamentId: tm.id,
          tournamentName: tm.title,
          date: tm.date,
          level: tm.level,
          isOnline: tm.isOnline,
          actualTotalScore: st ? st.actualScore : null,
          actualPlacement: actualPlace,
          fieldSize,
          percentile: pct,
          eventsEntered: compTourneyEventCounts.get(`${row.cIdx}:${ti}`) || 0,
          squadLabel: compTourneySquad.get(`${row.cIdx}:${ti}`) || undefined,
          eloAfter: eloStep ? Math.round(eloStep.eloAfter) : undefined,
          eloDelta: eloStep ? Math.round(eloStep.eloDelta) : undefined,
          fieldAvgElo: eloStep ? Math.round(eloStep.fieldAvgElo) : undefined,
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date));

    const scoreHistogram = (row.hist || []).map((count, b) => {
      const minScore = Math.round(raw.histMin + b * raw.histStep);
      const maxScore = Math.round(minScore + raw.histStep);
      return {
        binLabel: `${minScore}-${maxScore}`,
        minScore,
        maxScore,
        count,
      };
    });

    const breakdown = (compEventBreakdown.get(row.cIdx) || [])
      .slice()
      .sort((a, b) => a.expectedPlace - b.expectedPlace);

    const prevOverall = prevPrior?.overallByCompetitor.get(comp.id) || null;
    const currentElo = Math.round(eloResult.overallCurrentElo.get(comp.id) ?? 1500);

    return {
      competitorId: comp.id,
      displayName: comp.displayName,
      school: comp.school,
      suffix: comp.suffix,
      rawSquadLabels: comp.rawSquadLabels,
      state: comp.state,
      baseState: comp.baseState,
      rank: row.rank,
      expectedScore: row.expectedScore,
      medianScore: row.medianScore,
      scoreLow80: row.low80,
      scoreHigh80: row.high80,
      meanSigma: row.meanSigma,
      currentElo,
      isCarryoverProjection: Boolean(comp.isCarryoverProjection),
      winProb: row.winProb,
      top5Prob: row.top5Prob,
      top10Prob: row.top10Prob,
      tournamentsAttended: comp.tournamentsAttended,
      eventResultsCount: compObsCount.get(row.cIdx) || 0,
      eventsCovered: compEventsCovered.get(row.cIdx)?.size || 0,
      dqCount: comp.dqCount,
      nsCount: comp.nsCount,
      connectedComponentSize: row.compSize,
      legacyRank: row.legacyRank,
      legacyScore: row.legacyScore,
      rankDeltaVsLegacy: row.legacyRank - row.rank,
      prevYearRank: prevOverall ? prevOverall.rank : null,
      prevYearScore: prevOverall ? prevOverall.expectedScore : null,
      prevYearTournaments: prevOverall ? prevOverall.tournamentsAttended : 0,
      scoreHistogram,
      eventBreakdown: breakdown,
      tournamentHistory,
    };
  });

  const eventObsCounts = new Array(dataset.events.length).fill(0);
  for (const o of dataset.observations) {
    eventObsCounts[o.eventIdx]++;
  }
  const eventMetaMap = new Map(raw.eventMeta.map((m) => [m.eIdx, m]));
  const eventsSummary = dataset.events
    .map((ev, idx) => ({
      name: ev.name,
      trial: ev.trial,
      observations: eventObsCounts[idx],
      driftRate: eventMetaMap.get(idx)?.driftRate ?? params.weeklyDecay,
      prevYearCorr: eventMetaMap.get(idx)?.prevYearCorr ?? 0,
      overlapTeams: eventMetaMap.get(idx)?.overlapTeams ?? 0,
    }))
    .sort((a, b) => b.observations - a.observations);

  // Format E x E event correlation matrix sorted alphabetically by event name
  let eventCorrelationMatrix: EventCorrelationMatrix | undefined;
  if (raw.eventCorrelations && raw.eventCorrelations.eIdxs.length >= 2) {
    const rawCorrs = raw.eventCorrelations;
    const order = rawCorrs.eIdxs
      .map((eIdx, pos) => ({ pos, name: dataset.events[eIdx]?.name || `Event ${eIdx}` }))
      .sort((a, b) => a.name.localeCompare(b.name));
    eventCorrelationMatrix = {
      events: order.map((o) => o.name),
      matrix: order.map((ra) => order.map((rb) => rawCorrs.matrix[ra.pos]?.[rb.pos] ?? 0)),
      overlaps: order.map((ra) => order.map((rb) => rawCorrs.overlaps[ra.pos]?.[rb.pos] ?? 0)),
    };
  }

  const statesSet = new Set<string>();
  for (const c of dataset.competitors) {
    if (c.baseState && c.baseState !== 'UNK') statesSet.add(c.baseState);
  }

  return {
    params,
    events: eventsSummary,
    rankings,
    eventRankings,
    eventCorrelationMatrix,
    audit: {
      tournamentsTotal: dataset.tournaments.length,
      tournamentsOnline: dataset.tournaments.filter((t) => t.isOnline).length,
      tournamentsSpecialScoring: dataset.tournaments.filter((t) => t.worstPlacingsDropped > 0).length,
      officialEventsCount: dataset.events.filter((e) => !e.trial).length,
      trialEventsFilteredCount: dataset.audit.trialEventsFilteredCount,
      exhibitionRowsExcluded: dataset.audit.exhibitionRowsExcluded,
      nsEntriesSeparated: dataset.audit.nsEntriesSeparated,
      dqEntriesTracked: dataset.audit.dqEntriesTracked,
      unknownEntriesSeparated: dataset.audit.unknownEntriesSeparated,
      multiTeamSchoolsCount: dataset.audit.multiTeamSchoolsCount,
      graphComponentsCount: raw.graphComponents,
      largestComponentTeams: raw.largestComponentTeams,
      prevYearLoaded: prevPrior ? prevPrior.year : null,
      prevYearTournamentsCount: prevPrior ? prevPrior.tournamentsCount : 0,
      carryoverPriorsApplied,
      singleEventDroppedCount: raw.singleEventDroppedCount ?? 0,
      outlierPlacementsDownweighted: raw.outlierPlacementsDownweighted ?? 0,
      divBPreseasonProjectedCount: raw.divBPreseasonProjectedCount ?? 0,
      computeTimeMs,
    },
    tournaments: tournaments
      .slice()
      .sort((a, b) => b.isoDate.localeCompare(a.isoDate))
      .map((t) => ({
        id: t.id,
        title: t.title,
        date: t.isoDate,
        state: t.state,
        level: t.level,
        isOnline: t.isOnline,
        teamCount: t.teams.filter((tm) => !tm.exhibition).length,
        worstPlacingsDropped: t.worstPlacingsDropped,
      })),
    availableStates: Array.from(statesSet).sort(),
  };
}

interface CppBacktestOutput {
  fieldSize: number;
  officialEvents: number;
  observedTeamsInTraining: number;
  unseenTeamsInTarget: number;
  metrics: BacktestResponse['metrics'];
  teams: {
    cIdx: number;
    actualRank: number;
    actualScore: number;
    plPredRank: number;
    plExpectedScore: number;
    plScoreLow80: number;
    plScoreHigh80: number;
    in80CI: boolean;
    plWinProb: number;
    plTop10Prob: number;
    legacyPredRank: number;
    legacyExpectedScore: number;
    baselinePredRank: number;
    priorTournaments: number;
    meanSigma: number;
  }[];
  eventMetrics: {
    eIdx: number;
    plMAE: number;
    legacyMAE: number;
    baselineMAE: number;
    plLogLoss: number;
    legacyLogLoss: number;
    pairsEvaluated: number;
  }[];
}

export function formatBacktestResponse(
  raw: CppBacktestOutput,
  dataset: CompactEngineDataset,
  targetTourneyIdx: number,
  computeTimeMs: number
): BacktestResponse {
  const target = dataset.tournaments[targetTourneyIdx];
  const trainingTournamentsCount = dataset.tournaments.filter(
    (t, idx) => idx !== targetTourneyIdx && t.daysBeforeRef > target.daysBeforeRef
  ).length;

  return {
    targetTournament: {
      id: target.id,
      title: target.title,
      date: target.date,
      state: target.state,
      level: target.level,
      isOnline: target.isOnline,
      fieldSize: raw.fieldSize,
      officialEvents: raw.officialEvents,
      worstPlacingsDropped: target.worstPlacingsDropped,
    },
    trainingTournamentsCount,
    observedTeamsInTraining: raw.observedTeamsInTraining,
    unseenTeamsInTarget: raw.unseenTeamsInTarget,
    computeTimeMs,
    metrics: raw.metrics,
    teams: raw.teams.map((r) => {
      const c = dataset.competitors[r.cIdx];
      return {
        competitorId: c.id,
        displayName: c.displayName,
        school: c.school,
        suffix: c.suffix,
        state: c.state,
        actualRank: r.actualRank,
        actualScore: r.actualScore,
        plPredRank: r.plPredRank,
        plExpectedScore: r.plExpectedScore,
        plScoreLow80: r.plScoreLow80,
        plScoreHigh80: r.plScoreHigh80,
        in80CI: r.in80CI,
        plWinProb: r.plWinProb,
        plTop10Prob: r.plTop10Prob,
        legacyPredRank: r.legacyPredRank,
        legacyExpectedScore: r.legacyExpectedScore,
        baselinePredRank: r.baselinePredRank,
        priorTournaments: r.priorTournaments,
        meanSigma: r.meanSigma,
      };
    }),
    eventMetrics: raw.eventMetrics
      .map((em) => ({
        eventName: dataset.events[em.eIdx]?.name || `Event ${em.eIdx}`,
        plMAE: em.plMAE,
        legacyMAE: em.legacyMAE,
        baselineMAE: em.baselineMAE,
        plLogLoss: em.plLogLoss,
        legacyLogLoss: em.legacyLogLoss,
        pairsEvaluated: em.pairsEvaluated,
      }))
      .sort((a, b) => b.pairsEvaluated - a.pairsEvaluated),
  };
}
