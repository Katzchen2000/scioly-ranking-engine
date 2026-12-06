import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createServer as createViteServer } from 'vite';
import { getDuosmiumCatalog, getSeasonTournaments } from './src/lib/duosmiumSource.ts';
import {
  type CppAnalyzeOutput,
  ensureCppBinary,
  extractPrevPriorSnapshot,
  formatAnalysisResponse,
  formatBacktestResponse,
  invokeCppEngine,
  type PrevYearPriorSnapshot,
  serializeEngineInput,
} from './src/lib/engineRunner.ts';
import { buildEngineDataset, type CompactEngineDataset } from './src/lib/sciolyff.ts';
import type { AnalysisParams, Division, IdentityMode } from './src/lib/types.ts';

interface CachedPayload {
  json: string;
  gz: Buffer;
}

const MAX_RESPONSE_CACHE = 24;
const analyzeRespCache = new Map<string, CachedPayload>();
const backtestRespCache = new Map<string, CachedPayload>();

function setLruCache(cache: Map<string, CachedPayload>, key: string, payloadObj: unknown): CachedPayload {
  if (cache.has(key)) cache.delete(key);
  if (cache.size >= MAX_RESPONSE_CACHE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  const json = JSON.stringify(payloadObj);
  const entry: CachedPayload = { json, gz: gzipSync(json, { level: 6 }) };
  cache.set(key, entry);
  return entry;
}

function sendCompressedJson(req: express.Request, res: express.Response, entry: CachedPayload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (acceptEnc.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.send(entry.gz);
  } else {
    res.send(entry.json);
  }
}

function injectDivBUnplayedCarryover(
  dataset: CompactEngineDataset,
  prevPrior: PrevYearPriorSnapshot,
  stateFilter: string
) {
  const existingIds = new Set(dataset.competitors.map((c) => c.id));
  const progIdxByKey = new Map<string, number>();
  let maxProgIdx = -1;
  for (const c of dataset.competitors) {
    progIdxByKey.set(c.programKey, c.programIdx);
    if (c.programIdx > maxProgIdx) maxProgIdx = c.programIdx;
  }

  const stateUpper = stateFilter.toUpperCase();
  const candidates = Array.from(prevPrior.competitorMetas.values())
    .filter((m) => !existingIds.has(m.id))
    .filter((m) => m.tournamentsAttended >= 2 && m.eventsCovered >= 6)
    .filter(
      (m) =>
        stateUpper === 'ALL' ||
        m.baseState.toUpperCase() === stateUpper ||
        m.state.toUpperCase() === stateUpper
    )
    .sort((a, b) => {
      const ra = prevPrior.overallByCompetitor.get(a.id)?.rank ?? 9999;
      const rb = prevPrior.overallByCompetitor.get(b.id)?.rank ?? 9999;
      return ra - rb;
    })
    .slice(0, 120);

  for (const prevMeta of candidates) {
    let pIdx = progIdxByKey.get(prevMeta.programKey);
    if (pIdx === undefined) {
      pIdx = ++maxProgIdx;
      progIdxByKey.set(prevMeta.programKey, pIdx);
    }
    dataset.competitors.push({
      id: prevMeta.id,
      programKey: prevMeta.programKey,
      slot: prevMeta.slot,
      displayName: prevMeta.displayName,
      school: prevMeta.school,
      suffix: prevMeta.suffix,
      rawSquadLabels: [`Preseason Prior (${prevPrior.year})`],
      state: prevMeta.state,
      baseState: prevMeta.baseState,
      programIdx: pIdx,
      dqCount: 0,
      nsCount: 0,
      tournamentsAttended: 0,
      isCarryoverProjection: true,
    });
  }
}

function parseBoundedNumber(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseDivision(val: unknown): Division {
  const s = String(val || 'C').toUpperCase();
  if (s === 'A' || s === 'B' || s === 'C') return s;
  return 'C';
}

function parseMode(val: unknown): IdentityMode {
  return String(val || 'team').toLowerCase() === 'program' ? 'program' : 'team';
}

const prevPriorCache = new Map<string, PrevYearPriorSnapshot | null>();
const prevPriorInFlight = new Map<string, Promise<PrevYearPriorSnapshot | null>>();

async function getPrevYearPriorSnapshot(
  year: string,
  division: Division,
  mode: IdentityMode,
  includeTrials: boolean,
  forceRefresh = false
): Promise<PrevYearPriorSnapshot | null> {
  const yrNum = Number.parseInt(year, 10);
  if (!Number.isFinite(yrNum) || yrNum <= 2000) return null;
  const prevYear = String(yrNum - 1);
  const key = `${prevYear}_${division}_${mode}_${includeTrials}`;

  if (!forceRefresh && prevPriorCache.has(key)) {
    return prevPriorCache.get(key) ?? null;
  }
  if (!forceRefresh && prevPriorInFlight.has(key)) {
    return prevPriorInFlight.get(key)!;
  }

  const work = (async (): Promise<PrevYearPriorSnapshot | null> => {
    try {
      const prevTournaments = await getSeasonTournaments(prevYear, division, forceRefresh);
      if (!prevTournaments || prevTournaments.length < 2) {
        prevPriorCache.set(key, null);
        return null;
      }

      const prevParams: AnalysisParams = {
        year: prevYear,
        division,
        state: 'ALL',
        mode,
        includeTrials,
        onlineWeight: 0.72,
        weeklyDecay: 0.035,
        priorStrength: 0.35,
        carryoverWeight: 0,
      };
      const prevDataset = buildEngineDataset(prevTournaments, {
        mode,
        includeTrials,
        stateFilter: 'ALL',
      });
      if (prevDataset.observations.length < 20) {
        prevPriorCache.set(key, null);
        return null;
      }

      const { inputText } = serializeEngineInput(prevDataset, prevParams, 'ANALYZE', -1, null);
      const { result } = await invokeCppEngine<CppAnalyzeOutput>(inputText);
      const snap = extractPrevPriorSnapshot(prevYear, result, prevDataset);
      prevPriorCache.set(key, snap);
      return snap;
    } catch {
      return null;
    } finally {
      prevPriorInFlight.delete(key);
    }
  })();

  prevPriorInFlight.set(key, work);
  return work;
}

async function startServer() {
  await ensureCppBinary();

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, engine: 'cpp17-plackett-luce-carryover' });
  });

  app.get('/api/catalog', async (req, res) => {
    try {
      const refresh = req.query.refresh === 'true';
      const catalog = await getDuosmiumCatalog(refresh);

      const yearDivCounts: Record<string, Record<string, number>> = {};
      for (const t of catalog) {
        if (t.preliminary) continue;
        if (!yearDivCounts[t.year]) yearDivCounts[t.year] = { A: 0, B: 0, C: 0 };
        yearDivCounts[t.year][t.division] = (yearDivCounts[t.year][t.division] || 0) + 1;
      }

      const years = Object.keys(yearDivCounts)
        .filter((y) => {
          const c = yearDivCounts[y];
          return (c.B || 0) + (c.C || 0) >= 5;
        })
        .sort((a, b) => b.localeCompare(a));

      res.json({
        totalTournaments: catalog.length,
        years,
        yearDivCounts,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load catalog' });
    }
  });

  app.get('/api/analyze', async (req, res) => {
    try {
      const year = /^\d{4}$/.test(String(req.query.year || '')) ? String(req.query.year) : '2026';
      const division = parseDivision(req.query.division);
      const state = /^[a-zA-Z-]{2,8}$/.test(String(req.query.state || ''))
        ? String(req.query.state).toUpperCase()
        : 'ALL';
      const mode = parseMode(req.query.mode);
      const includeTrials = req.query.includeTrials === 'true';
      const onlineWeight = parseBoundedNumber(req.query.onlineWeight, 0.72, 0.1, 1.0);
      const weeklyDecay = parseBoundedNumber(req.query.weeklyDecay, 0.035, 0.005, 0.12);
      const priorStrength = parseBoundedNumber(req.query.priorStrength, 0.25, 0.05, 2.5);
      const carryoverWeight = parseBoundedNumber(req.query.carryoverWeight, 0.45, 0.0, 1.0);
      const refresh = req.query.refresh === 'true';
      const referenceDate =
        typeof req.query.referenceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.referenceDate)
          ? req.query.referenceDate
          : undefined;

      const params: AnalysisParams = {
        year,
        division,
        state,
        mode,
        includeTrials,
        onlineWeight,
        weeklyDecay,
        priorStrength,
        carryoverWeight,
        referenceDate,
      };

      const cacheKey = JSON.stringify(params);
      if (refresh) {
        analyzeRespCache.clear();
        backtestRespCache.clear();
      } else if (analyzeRespCache.has(cacheKey)) {
        const cached = analyzeRespCache.get(cacheKey)!;
        sendCompressedJson(req, res, cached);
        return;
      }

      const [rawTournaments, prevPrior] = await Promise.all([
        getSeasonTournaments(year, division, refresh),
        carryoverWeight > 0
          ? getPrevYearPriorSnapshot(year, division, mode, includeTrials, refresh)
          : Promise.resolve(null),
      ]);

      let tournaments = rawTournaments;
      if (referenceDate) {
        tournaments = tournaments.filter((t) => t.isoDate <= referenceDate);
      }

      const dataset = buildEngineDataset(tournaments, {
        mode,
        includeTrials,
        stateFilter: state,
        referenceDate,
        knownMultiTeamPrograms: prevPrior?.multiTeamPrograms,
      });

      // Predict teams that haven't gone to an invitational yet ONLY in Div B
      if (division === 'B' && carryoverWeight > 0 && prevPrior) {
        injectDivBUnplayedCarryover(dataset, prevPrior, state);
      }

      const { inputText, carryoverPriorsApplied } = serializeEngineInput(
        dataset,
        params,
        'ANALYZE',
        -1,
        prevPrior
      );
      const { result, elapsedMs } = await invokeCppEngine<CppAnalyzeOutput>(inputText);
      const payload = formatAnalysisResponse(
        result,
        dataset,
        tournaments,
        params,
        elapsedMs,
        prevPrior,
        carryoverPriorsApplied
      );
      const entry = setLruCache(analyzeRespCache, cacheKey, payload);
      sendCompressedJson(req, res, entry);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Analysis failed' });
    }
  });

  app.get('/api/backtest', async (req, res) => {
    try {
      const year = /^\d{4}$/.test(String(req.query.year || '')) ? String(req.query.year) : '2026';
      const division = parseDivision(req.query.division);
      const mode = parseMode(req.query.mode);
      const includeTrials = req.query.includeTrials === 'true';
      const onlineWeight = parseBoundedNumber(req.query.onlineWeight, 0.72, 0.1, 1.0);
      const weeklyDecay = parseBoundedNumber(req.query.weeklyDecay, 0.035, 0.005, 0.12);
      const priorStrength = parseBoundedNumber(req.query.priorStrength, 0.25, 0.05, 2.5);
      const carryoverWeight = parseBoundedNumber(req.query.carryoverWeight, 0.45, 0.0, 1.0);
      const tournamentId = String(req.query.tournamentId || '').trim();

      const params: AnalysisParams = {
        year,
        division,
        state: 'ALL',
        mode,
        includeTrials,
        onlineWeight,
        weeklyDecay,
        priorStrength,
        carryoverWeight,
      };

      const [tournaments, prevPrior] = await Promise.all([
        getSeasonTournaments(year, division),
        carryoverWeight > 0
          ? getPrevYearPriorSnapshot(year, division, mode, includeTrials, false)
          : Promise.resolve(null),
      ]);

      if (tournaments.length < 3) {
        res.status(400).json({ error: 'Not enough tournaments in this season to run backtesting.' });
        return;
      }

      const dataset = buildEngineDataset(tournaments, {
        mode,
        includeTrials,
        stateFilter: 'ALL',
        knownMultiTeamPrograms: prevPrior?.multiTeamPrograms,
      });

      let targetIdx = -1;
      if (tournamentId) {
        targetIdx = dataset.tournaments.findIndex((t) => t.id === tournamentId);
      }
      if (targetIdx < 0) {
        const candidates = dataset.tournaments
          .map((t, idx) => ({ t, idx }))
          .filter(({ t }) => {
            const priorCount = dataset.tournaments.filter((p) => p.daysBeforeRef > t.daysBeforeRef).length;
            return priorCount >= Math.min(10, Math.floor(dataset.tournaments.length * 0.4)) && t.teamCount >= 12;
          });
        const nats = candidates.find((c) => c.t.level === 'Nationals');
        if (nats) {
          targetIdx = nats.idx;
        } else if (candidates.length > 0) {
          candidates.sort((a, b) => b.t.teamCount - a.t.teamCount);
          targetIdx = candidates[0].idx;
        } else {
          targetIdx = dataset.tournaments.length - 1;
        }
      }

      const btKey = JSON.stringify({ ...params, tournamentId });
      if (backtestRespCache.has(btKey)) {
        sendCompressedJson(req, res, backtestRespCache.get(btKey)!);
        return;
      }

      const { inputText } = serializeEngineInput(dataset, params, 'BACKTEST', targetIdx, prevPrior);
      const { result, elapsedMs } = await invokeCppEngine<Parameters<typeof formatBacktestResponse>[0]>(inputText);
      const payload = formatBacktestResponse(result, dataset, targetIdx, elapsedMs);
      const entry = setLruCache(backtestRespCache, btKey, payload);
      sendCompressedJson(req, res, entry);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Backtest failed' });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const PORT = Number(process.env.PORT || 3000);
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Scioly Analytics server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
