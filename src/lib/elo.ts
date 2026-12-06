import type { CompactEngineDataset } from './sciolyff.ts';

export interface EloStepPoint {
  eloAfter: number;
  eloDelta: number;
  fieldAvgElo: number;
}

export interface SeasonEloResult {
  overallCurrentElo: Map<string, number>;
  overallTrajectory: Map<string, EloStepPoint>; // `${competitorId}:${tournamentId}` -> EloStepPoint
  eventCurrentElo: Map<string, number>; // `${eventName}:${competitorId}` -> final Elo
  eventTrajectory: Map<string, EloStepPoint>; // `${eventName}:${competitorId}:${tournamentId}` -> EloStepPoint
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export interface EloPriorLookup {
  overallMeanTheta(competitorId: string, programKey: string): number;
  eventTheta(eventName: string, competitorId: string, programKey: string): number;
}

/**
 * Computes field-strength-adjusted chronological Elo trajectories across the season
 * for both Overall Tournament Standings and every individual Event.
 *
 * At tournament t with opponents j != i:
 *   Expected score E_i = average over j != i of 1 / (1 + 10^((R_j - R_i)/400))
 *   Actual score   S_i = (N - place_i) / (N - 1)
 *
 * Beating strong teams at MIT or Nationals gains substantial Elo, while poor finishes
 * caused by isolated bad-day crashes in single events are softly Huber-damped.
 */
export function computeSeasonEloTrajectories(
  dataset: CompactEngineDataset,
  options: {
    onlineWeight: number;
    carryoverWeight: number;
    priors?: EloPriorLookup | null;
  }
): SeasonEloResult {
  const overallCurrentElo = new Map<string, number>();
  const overallTrajectory = new Map<string, EloStepPoint>();
  const eventCurrentElo = new Map<string, number>();
  const eventTrajectory = new Map<string, EloStepPoint>();

  const cw = clamp(options.carryoverWeight ?? 0.45, 0, 1);

  // Initialize starting overall Elo (seeded gently from prior-year overall theta when carryover > 0)
  for (const c of dataset.competitors) {
    let seed = 1500;
    if (cw > 0 && options.priors) {
      const th = options.priors.overallMeanTheta(c.id, c.programKey);
      seed = 1500 + clamp(th * 90 * cw, -260, 280);
    }
    overallCurrentElo.set(c.id, seed);
  }

  // Chronological order of tournaments (dataset.tournaments is already ascending by isoDate, ensure sorted)
  const tourneyOrder = dataset.tournaments
    .map((t, idx) => ({ t, idx }))
    .sort((a, b) => a.t.date.localeCompare(b.t.date));

  // Pre-index observations by tournamentIdx -> eventIdx
  const obsByTE = new Map<number, Map<number, { compId: string; densePlace: number; fieldSize: number }[]>>();
  for (const o of dataset.observations) {
    const comp = dataset.competitors[o.competitorIdx];
    if (!comp) continue;
    if (!obsByTE.has(o.tournamentIdx)) obsByTE.set(o.tournamentIdx, new Map());
    const evMap = obsByTE.get(o.tournamentIdx)!;
    if (!evMap.has(o.eventIdx)) evMap.set(o.eventIdx, []);
    evMap.get(o.eventIdx)!.push({
      compId: comp.id,
      densePlace: o.densePlace,
      fieldSize: o.fieldSize,
    });
  }

  // Track competitor map for prior lookup
  const compById = new Map(dataset.competitors.map((c) => [c.id, c]));

  const getEventElo = (evName: string, compId: string): number => {
    const k = `${evName}:${compId}`;
    const existing = eventCurrentElo.get(k);
    if (existing !== undefined) return existing;
    let seed = 1500;
    if (cw > 0 && options.priors) {
      const comp = compById.get(compId);
      if (comp) {
        const th = options.priors.eventTheta(evName, comp.id, comp.programKey);
        seed = 1500 + clamp(th * 95 * cw, -260, 280);
      }
    }
    eventCurrentElo.set(k, seed);
    return seed;
  };

  for (const { t, idx: tIdx } of tourneyOrder) {
    const onlineMult = t.isOnline ? clamp(options.onlineWeight, 0.25, 1.0) : 1.0;

    // 1) Overall tournament Elo step
    const standings = dataset.actualTournamentStandings.get(t.id) || [];
    const nOverall = standings.length;
    if (nOverall >= 2) {
      const preElos = standings.map((s) => overallCurrentElo.get(s.competitorId) ?? 1500);
      const sumPre = preElos.reduce((a, b) => a + b, 0);
      const fieldAvg = sumPre / nOverall;
      const fieldScale = Math.sqrt(Math.min(nOverall, 65) / 22);
      const kOverall = 44 * onlineMult * clamp(fieldScale, 0.55, 1.45);

      for (let i = 0; i < nOverall; i++) {
        const ri = preElos[i];
        let expSum = 0;
        for (let j = 0; j < nOverall; j++) {
          if (i === j) continue;
          expSum += 1 / (1 + Math.pow(10, (preElos[j] - ri) / 400));
        }
        const expectedPct = expSum / (nOverall - 1);
        const actualPct = (nOverall - standings[i].actualPlace) / (nOverall - 1);
        let diff = actualPct - expectedPct;
        // Mild Huber cap against extreme bad-day variance
        if (diff < -0.35) {
          diff = -0.35 + (diff + 0.35) * 0.45;
        }
        const delta = kOverall * diff;
        const nextElo = clamp(ri + delta, 900, 2350);
        overallCurrentElo.set(standings[i].competitorId, nextElo);
        overallTrajectory.set(`${standings[i].competitorId}:${t.id}`, {
          eloAfter: nextElo,
          eloDelta: nextElo - ri,
          fieldAvgElo: fieldAvg,
        });
      }
    }

    // 2) Per-event Elo step at tournament t
    const evMap = obsByTE.get(tIdx);
    if (evMap) {
      for (const [eIdx, entries] of evMap.entries()) {
        const nEv = entries.length;
        if (nEv < 2) continue;
        const evName = dataset.events[eIdx]?.name;
        if (!evName) continue;

        const preElos = entries.map((e) => getEventElo(evName, e.compId));
        const fieldAvg = preElos.reduce((a, b) => a + b, 0) / nEv;
        const fieldScale = Math.sqrt(Math.min(nEv, 65) / 22);
        const kEv = 52 * onlineMult * clamp(fieldScale, 0.5, 1.45);

        for (let i = 0; i < nEv; i++) {
          const ri = preElos[i];
          let expSum = 0;
          for (let j = 0; j < nEv; j++) {
            if (i === j) continue;
            expSum += 1 / (1 + Math.pow(10, (preElos[j] - ri) / 400));
          }
          const expectedPct = expSum / (nEv - 1);
          const actualPct = clamp((nEv - entries[i].densePlace) / Math.max(1, nEv - 1), 0, 1);
          let diff = actualPct - expectedPct;
          // Robust broken-build / bad-day outlier damping on severe single-event crashes
          if (diff < -0.28) {
            diff = -0.28 + (diff + 0.28) * 0.30;
          }
          const delta = kEv * diff;
          const nextElo = clamp(ri + delta, 900, 2400);
          eventCurrentElo.set(`${evName}:${entries[i].compId}`, nextElo);
          eventTrajectory.set(`${evName}:${entries[i].compId}:${t.id}`, {
            eloAfter: nextElo,
            eloDelta: nextElo - ri,
            fieldAvgElo: fieldAvg,
          });
        }
      }
    }
  }

  return {
    overallCurrentElo,
    overallTrajectory,
    eventCurrentElo,
    eventTrajectory,
  };
}
