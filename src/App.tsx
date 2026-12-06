import React, { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Search, SlidersHorizontal, ChevronRight, Plus, Check, HelpCircle } from 'lucide-react';
import type {
  AnalysisResponse,
  BacktestResponse,
  Division,
  IdentityMode,
  OverallRankingRow,
} from './lib/types.ts';

const TeamInspector = lazy(() =>
  import('./components/TeamInspector.tsx').then((m) => ({ default: m.TeamInspector }))
);
const BacktestView = lazy(() =>
  import('./components/BacktestView.tsx').then((m) => ({ default: m.BacktestView }))
);
const AuditView = lazy(() =>
  import('./components/AuditView.tsx').then((m) => ({ default: m.AuditView }))
);
const EventMatrixView = lazy(() =>
  import('./components/EventMatrixView.tsx').then((m) => ({ default: m.EventMatrixView }))
);
const TeamComparisonView = lazy(() =>
  import('./components/TeamComparisonView.tsx').then((m) => ({ default: m.TeamComparisonView }))
);

type ActiveTab = 'rankings' | 'compare' | 'backtest' | 'audit';
type RankingSubMode = 'overall' | 'event';
type EventViewStyle = 'matrix' | 'detail';

interface CatalogPayload {
  totalTournaments: number;
  years: string[];
  yearDivCounts: Record<string, Record<string, number>>;
}

interface PersistedFilterState {
  activeTab: ActiveTab;
  subMode: RankingSubMode;
  eventStyle: EventViewStyle;
  year: string;
  division: Division;
  stateFilter: string;
  mode: IdentityMode;
  includeTrials: boolean;
  weeklyDecay: number;
  onlineWeight: number;
  priorStrength: number;
  carryoverWeight: number;
  selectedEvent: string;
  searchQuery: string;
  comparedIds: string[];
}

const FILTER_STORAGE_KEY = 'scioly_analytics_filters_v2';

function loadInitialFilters(): PersistedFilterState {
  const defaults: PersistedFilterState = {
    activeTab: 'rankings',
    subMode: 'overall',
    eventStyle: 'matrix',
    year: '2026',
    division: 'C',
    stateFilter: 'ALL',
    mode: 'team',
    includeTrials: false,
    weeklyDecay: 0.035,
    onlineWeight: 0.72,
    priorStrength: 0.25,
    carryoverWeight: 0.45,
    selectedEvent: '',
    searchQuery: '',
    comparedIds: [],
  };

  try {
    const urlParams = new URLSearchParams(window.location.search);
    const savedRaw = window.localStorage.getItem(FILTER_STORAGE_KEY);
    const saved = savedRaw ? (JSON.parse(savedRaw) as Partial<PersistedFilterState>) : {};

    const pickStr = (qKey: string, sVal: string | undefined, fallback: string) =>
      urlParams.get(qKey) || sVal || fallback;

    const divRaw = pickStr('division', saved.division, defaults.division).toUpperCase();
    const division: Division = divRaw === 'A' || divRaw === 'B' ? divRaw : 'C';

    const tabRaw = pickStr('tab', saved.activeTab, defaults.activeTab);
    const activeTab: ActiveTab =
      tabRaw === 'compare' || tabRaw === 'backtest' || tabRaw === 'audit' ? tabRaw : 'rankings';

    const subRaw = pickStr('view', saved.subMode, defaults.subMode);
    const subMode: RankingSubMode = subRaw === 'event' ? 'event' : 'overall';

    const evStyleRaw = pickStr('evStyle', saved.eventStyle, defaults.eventStyle);
    const eventStyle: EventViewStyle = evStyleRaw === 'detail' ? 'detail' : 'matrix';

    const modeRaw = pickStr('mode', saved.mode, defaults.mode);
    const mode: IdentityMode = modeRaw === 'program' ? 'program' : 'team';

    const trialsParam = urlParams.get('trials');
    const includeTrials =
      trialsParam !== null ? trialsParam === 'true' : Boolean(saved.includeTrials ?? defaults.includeTrials);

    return {
      activeTab,
      subMode,
      eventStyle,
      year: pickStr('year', saved.year, defaults.year),
      division,
      stateFilter: pickStr('state', saved.stateFilter, defaults.stateFilter),
      mode,
      includeTrials,
      weeklyDecay: Number(urlParams.get('decay') || saved.weeklyDecay || defaults.weeklyDecay),
      onlineWeight: Number(urlParams.get('online') || saved.onlineWeight || defaults.onlineWeight),
      priorStrength: Number(urlParams.get('prior') || saved.priorStrength || defaults.priorStrength),
      carryoverWeight: Number(
        urlParams.get('carryover') ?? saved.carryoverWeight ?? defaults.carryoverWeight
      ),
      selectedEvent: urlParams.get('event') || saved.selectedEvent || '',
      searchQuery: urlParams.get('q') ?? saved.searchQuery ?? '',
      comparedIds: Array.isArray(saved.comparedIds) ? saved.comparedIds.slice(0, 6) : [],
    };
  } catch {
    return defaults;
  }
}

export default function App() {
  const [initial] = useState<PersistedFilterState>(() => loadInitialFilters());

  const [activeTab, setActiveTab] = useState<ActiveTab>(initial.activeTab);
  const [subMode, setSubMode] = useState<RankingSubMode>(initial.subMode);
  const [eventStyle, setEventStyle] = useState<EventViewStyle>(initial.eventStyle);

  const [catalog, setCatalog] = useState<CatalogPayload | null>(null);
  const [year, setYear] = useState<string>(initial.year);
  const [division, setDivision] = useState<Division>(initial.division);
  const [stateFilter, setStateFilter] = useState<string>(initial.stateFilter);
  const [mode, setMode] = useState<IdentityMode>(initial.mode);
  const [includeTrials, setIncludeTrials] = useState<boolean>(initial.includeTrials);

  const [weeklyDecay, setWeeklyDecay] = useState<number>(initial.weeklyDecay);
  const [onlineWeight, setOnlineWeight] = useState<number>(initial.onlineWeight);
  const [priorStrength, setPriorStrength] = useState<number>(initial.priorStrength);
  const [carryoverWeight, setCarryoverWeight] = useState<number>(initial.carryoverWeight);
  const [showTuning, setShowTuning] = useState<boolean>(false);

  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [loadingAnalysis, setLoadingAnalysis] = useState<boolean>(true);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [selectedEvent, setSelectedEvent] = useState<string>(initial.selectedEvent);
  const [searchQuery, setSearchQuery] = useState<string>(initial.searchQuery);
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [comparedIds, setComparedIds] = useState<string[]>(initial.comparedIds);
  const [inspectedTeam, setInspectedTeam] = useState<OverallRankingRow | null>(null);
  const [showMetricHelp, setShowMetricHelp] = useState<boolean>(false);
  const [overallLimit, setOverallLimit] = useState<number>(40);
  const [eventDetailLimit, setEventDetailLimit] = useState<number>(40);

  const [backtestTournamentId, setBacktestTournamentId] = useState<string>('');
  const [backtest, setBacktest] = useState<BacktestResponse | null>(null);
  const [loadingBacktest, setLoadingBacktest] = useState<boolean>(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);

  const analysisReqIdRef = useRef<number>(0);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const backtestReqIdRef = useRef<number>(0);
  const backtestAbortRef = useRef<AbortController | null>(null);
  const overallSentinelRef = useRef<HTMLDivElement | null>(null);
  const eventDetailSentinelRef = useRef<HTMLDivElement | null>(null);

  // Persist all top filters & user selections so filters always carry across switches and reloads
  useEffect(() => {
    try {
      const stateToSave: PersistedFilterState = {
        activeTab,
        subMode,
        eventStyle,
        year,
        division,
        stateFilter,
        mode,
        includeTrials,
        weeklyDecay,
        onlineWeight,
        priorStrength,
        carryoverWeight,
        selectedEvent,
        searchQuery,
        comparedIds,
      };
      window.localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(stateToSave));
      const qs = new URLSearchParams();
      qs.set('year', year);
      qs.set('division', division);
      if (stateFilter !== 'ALL') qs.set('state', stateFilter);
      if (mode !== 'team') qs.set('mode', mode);
      if (includeTrials) qs.set('trials', 'true');
      if (activeTab !== 'rankings') qs.set('tab', activeTab);
      if (subMode !== 'overall') qs.set('view', subMode);
      if (eventStyle !== 'matrix') qs.set('evStyle', eventStyle);
      if (selectedEvent) qs.set('event', selectedEvent);
      if (searchQuery) qs.set('q', searchQuery);
      window.history.replaceState(null, '', `?${qs.toString()}`);
    } catch {
      // Ignore storage quota or history errors
    }
  }, [
    activeTab,
    subMode,
    eventStyle,
    year,
    division,
    stateFilter,
    mode,
    includeTrials,
    weeklyDecay,
    onlineWeight,
    priorStrength,
    carryoverWeight,
    selectedEvent,
    searchQuery,
    comparedIds,
  ]);

  useEffect(() => {
    let active = true;
    fetch('/api/catalog')
      .then((r) => r.json())
      .then((data: CatalogPayload) => {
        if (!active) return;
        setCatalog(data);
        if (data.years.length > 0 && !data.years.includes(year)) {
          setYear(data.years[0]);
        }
      })
      .catch(() => {
        // Fallback year already set
      });
    return () => {
      active = false;
    };
  }, []);

  const fetchAnalysis = useCallback(
    async (forceRefresh = false) => {
      analysisAbortRef.current?.abort();
      const controller = new AbortController();
      analysisAbortRef.current = controller;
      const reqId = ++analysisReqIdRef.current;

      setLoadingAnalysis(true);
      setAnalysisError(null);
      try {
        const qs = new URLSearchParams({
          year,
          division,
          state: stateFilter,
          mode,
          includeTrials: String(includeTrials),
          onlineWeight: String(onlineWeight),
          weeklyDecay: String(weeklyDecay),
          priorStrength: String(priorStrength),
          carryoverWeight: String(carryoverWeight),
          ...(forceRefresh ? { refresh: 'true' } : {}),
        });
        const res = await fetch(`/api/analyze?${qs.toString()}`, { signal: controller.signal });
        const json = await res.json();
        if (reqId !== analysisReqIdRef.current) return;
        if (!res.ok) {
          throw new Error(json.error || `Failed to analyze (${res.status})`);
        }
        const payload = json as AnalysisResponse;
        setAnalysis(payload);
        setSelectedEvent((prev) => {
          if (prev && payload.eventRankings[prev]) return prev;
          return payload.events[0]?.name || '';
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError' || reqId !== analysisReqIdRef.current) {
          return;
        }
        setAnalysisError((err as Error).message || 'Unable to compute Duosmium rankings.');
      } finally {
        if (reqId === analysisReqIdRef.current) {
          setLoadingAnalysis(false);
        }
      }
    },
    [year, division, stateFilter, mode, includeTrials, onlineWeight, weeklyDecay, priorStrength, carryoverWeight]
  );

  useEffect(() => {
    setLoadingAnalysis(true);
    setAnalysisError(null);
    const timer = setTimeout(() => {
      fetchAnalysis(false);
    }, 80);
    return () => {
      clearTimeout(timer);
      analysisAbortRef.current?.abort();
    };
  }, [fetchAnalysis]);

  const fetchBacktest = useCallback(
    async (targetId?: string) => {
      backtestAbortRef.current?.abort();
      const controller = new AbortController();
      backtestAbortRef.current = controller;
      const reqId = ++backtestReqIdRef.current;

      setLoadingBacktest(true);
      setBacktestError(null);
      try {
        const qs = new URLSearchParams({
          year,
          division,
          mode,
          includeTrials: String(includeTrials),
          onlineWeight: String(onlineWeight),
          weeklyDecay: String(weeklyDecay),
          priorStrength: String(priorStrength),
          carryoverWeight: String(carryoverWeight),
          ...(targetId ? { tournamentId: targetId } : {}),
        });
        const res = await fetch(`/api/backtest?${qs.toString()}`, { signal: controller.signal });
        const json = await res.json();
        if (reqId !== backtestReqIdRef.current) return;
        if (!res.ok) {
          throw new Error(json.error || `Backtest failed (${res.status})`);
        }
        const payload = json as BacktestResponse;
        setBacktest(payload);
        setBacktestTournamentId(payload.targetTournament.id);
      } catch (err) {
        if ((err as Error).name === 'AbortError' || reqId !== backtestReqIdRef.current) {
          return;
        }
        setBacktestError((err as Error).message || 'Failed to run backtest.');
      } finally {
        if (reqId === backtestReqIdRef.current) {
          setLoadingBacktest(false);
        }
      }
    },
    [year, division, mode, includeTrials, onlineWeight, weeklyDecay, priorStrength, carryoverWeight]
  );

  useEffect(() => {
    if (activeTab === 'backtest') {
      setLoadingBacktest(true);
      setBacktestError(null);
      const timer = setTimeout(() => {
        fetchBacktest(backtestTournamentId || undefined);
      }, 80);
      return () => {
        clearTimeout(timer);
        backtestAbortRef.current?.abort();
      };
    }
  }, [activeTab, year, division, mode, includeTrials, fetchBacktest]);

  // Carry over stateFilter, mode, includeTrials, subMode, search, and sliders across year/division switches
  const handleYearChange = (nextYear: string) => {
    setYear(nextYear);
    setBacktestTournamentId('');
    setBacktest(null);
    setInspectedTeam(null);
  };

  const handleDivisionChange = (nextDiv: Division) => {
    setDivision(nextDiv);
    setBacktestTournamentId('');
    setBacktest(null);
    setInspectedTeam(null);
  };

  const toggleCompareTeam = useCallback((competitorId: string) => {
    setComparedIds((prev) => {
      if (prev.includes(competitorId)) {
        return prev.filter((id) => id !== competitorId);
      }
      if (prev.length >= 6) {
        return [...prev.slice(1), competitorId];
      }
      return [...prev, competitorId];
    });
  }, []);

  const addCompareTeam = useCallback(
    (competitorId: string) => {
      setComparedIds((prev) => {
        const activeIds = new Set((analysis?.rankings || []).map((r) => r.competitorId));
        const currentVisible = prev.filter((id) => activeIds.has(id));
        const base =
          currentVisible.length > 0
            ? currentVisible
            : (analysis?.rankings.slice(0, 3) || []).map((r) => r.competitorId);
        if (base.includes(competitorId)) return base;
        if (base.length >= 6) return [...base.slice(1), competitorId];
        return [...base, competitorId];
      });
    },
    [analysis]
  );

  const filteredOverall = useMemo(() => {
    if (!analysis) return [];
    const q = deferredSearchQuery.trim().toLowerCase();
    if (!q) return analysis.rankings;
    return analysis.rankings.filter(
      (r) =>
        r.displayName.toLowerCase().includes(q) ||
        r.school.toLowerCase().includes(q) ||
        r.state.toLowerCase().includes(q) ||
        r.rawSquadLabels.some((s) => s.toLowerCase().includes(q))
    );
  }, [analysis, deferredSearchQuery]);

  const filteredEventRows = useMemo(() => {
    if (!analysis || !selectedEvent) return [];
    const rows = analysis.eventRankings[selectedEvent] || [];
    const q = deferredSearchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.displayName.toLowerCase().includes(q) ||
        r.school.toLowerCase().includes(q) ||
        r.state.toLowerCase().includes(q)
    );
  }, [analysis, selectedEvent, deferredSearchQuery]);

  useEffect(() => {
    setOverallLimit(40);
  }, [filteredOverall.length, year, division, stateFilter, mode, subMode]);

  useEffect(() => {
    setEventDetailLimit(40);
  }, [filteredEventRows.length, selectedEvent, year, division, stateFilter, mode, eventStyle]);

  useEffect(() => {
    const el = overallSentinelRef.current;
    if (!el || subMode !== 'overall' || activeTab !== 'rankings' || overallLimit >= filteredOverall.length) {
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setOverallLimit((prev) => Math.min(filteredOverall.length, prev + 40));
        }
      },
      { rootMargin: '220px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [overallLimit, filteredOverall.length, subMode, activeTab]);

  useEffect(() => {
    const el = eventDetailSentinelRef.current;
    if (
      !el ||
      subMode !== 'event' ||
      eventStyle !== 'detail' ||
      activeTab !== 'rankings' ||
      eventDetailLimit >= filteredEventRows.length
    ) {
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setEventDetailLimit((prev) => Math.min(filteredEventRows.length, prev + 40));
        }
      },
      { rootMargin: '220px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [eventDetailLimit, filteredEventRows.length, subMode, eventStyle, activeTab]);

  const visibleOverall = useMemo(
    () => filteredOverall.slice(0, overallLimit),
    [filteredOverall, overallLimit]
  );

  const visibleEventRows = useMemo(
    () => filteredEventRows.slice(0, eventDetailLimit),
    [filteredEventRows, eventDetailLimit]
  );

  const overallLookup = useMemo(() => {
    const map = new Map<string, OverallRankingRow>();
    if (analysis) {
      for (const r of analysis.rankings) map.set(r.competitorId, r);
    }
    return map;
  }, [analysis]);

  const comparedSet = useMemo(() => new Set(comparedIds), [comparedIds]);

  const stateOptions = useMemo(() => {
    const base = new Set(analysis?.availableStates || []);
    if (stateFilter !== 'ALL') base.add(stateFilter);
    return Array.from(base).sort();
  }, [analysis?.availableStates, stateFilter]);

  const topContender = analysis?.rankings[0] || null;
  const totalObs = useMemo(
    () => (analysis ? analysis.events.reduce((acc, e) => acc + e.observations, 0) : 0),
    [analysis]
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 lg:px-6">
        <div className="min-h-14 flex flex-wrap md:flex-nowrap items-center justify-between gap-x-4">
          {/* Zone 1: Brand + Context Breadcrumb */}
          <div className="flex items-center gap-3 min-w-0 h-12 md:h-14">
            <div className="flex items-center gap-2 shrink-0">
              <div className="w-6 h-6 bg-blue-700 text-white font-mono text-xs font-bold flex items-center justify-center">
                PL
              </div>
              <span className="font-display font-bold text-sm sm:text-base tracking-tight text-slate-900 whitespace-nowrap">
                Scioly Analytics
              </span>
            </div>
            <span className="hidden xl:inline-flex items-center gap-1.5 text-xs text-slate-500 font-mono truncate">
              <ChevronRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />
              <span>
                {year} Div {division} · {stateFilter === 'ALL' ? 'All States' : stateFilter} ·{' '}
                {mode === 'team' ? 'Team Slots (1, 2…)' : 'Superscored Program'}
              </span>
            </span>
          </div>

          {/* Zone 2: Primary Tabs */}
          <nav
            className="order-3 md:order-2 w-full md:w-auto flex items-center gap-3 sm:gap-5 h-10 md:h-14 border-t border-slate-100 md:border-t-0 overflow-x-auto shrink-0"
            aria-label="Primary views"
          >
            {[
              { id: 'rankings', full: 'Rankings & Events', short: 'Rankings' },
              { id: 'compare', full: 'Team Comparison', short: 'Compare' },
              { id: 'backtest', full: 'Invitational Backtest', short: 'Backtest' },
              { id: 'audit', full: 'Methodology & Audit', short: 'Audit' },
            ].map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as ActiveTab)}
                  className={`h-full flex items-center text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-blue-700 text-slate-900 font-semibold'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <span className="sm:hidden">{tab.short}</span>
                  <span className="hidden sm:inline">{tab.full}</span>
                  {tab.id === 'compare' && comparedIds.length > 0 && (
                    <span className="ml-1 font-mono text-[10px] text-blue-700">({comparedIds.length})</span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Identity Switch & Refresh */}
          <div className="order-2 md:order-3 flex items-center gap-2 shrink-0 h-12 md:h-14">
            <div className="hidden sm:inline-flex border border-slate-300 bg-slate-50 p-0.5" role="group" aria-label="Identity mode">
              <button
                type="button"
                onClick={() => setMode('team')}
                className={`px-2.5 py-1 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  mode === 'team' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Teams
              </button>
              <button
                type="button"
                onClick={() => setMode('program')}
                className={`px-2.5 py-1 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  mode === 'program' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Programs
              </button>
            </div>
            <button
              type="button"
              onClick={() => fetchAnalysis(true)}
              disabled={loadingAnalysis}
              className="inline-flex items-center gap-1.5 border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              title="Re-fetch season YAML records from Duosmium"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingAnalysis ? 'animate-spin' : ''}`} />
              <span>{loadingAnalysis && analysis ? 'Updating' : 'Sync'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Contextual Season / Division / State Filter Strip */}
      <div className="bg-white border-b border-slate-200 px-4 lg:px-6 py-2.5">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <span className="font-medium">Season</span>
              <select
                aria-label="Season Year"
                value={year}
                onChange={(e) => handleYearChange(e.target.value)}
                className="border border-slate-300 bg-white px-2 py-1 text-xs font-mono font-medium text-slate-900 focus:outline-none focus:border-blue-600"
              >
                {(catalog?.years || ['2027', '2026', '2025', '2024', '2023', '2022']).map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <span className="font-medium">Division</span>
              <select
                aria-label="Division"
                value={division}
                onChange={(e) => handleDivisionChange(e.target.value as Division)}
                className="border border-slate-300 bg-white px-2 py-1 text-xs font-mono font-medium text-slate-900 focus:outline-none focus:border-blue-600"
              >
                <option value="C">Div C</option>
                <option value="B">Div B</option>
                <option value="A">Div A</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <span className="font-medium">State</span>
              <select
                aria-label="State Filter"
                value={stateFilter}
                onChange={(e) => setStateFilter(e.target.value)}
                className="border border-slate-300 bg-white px-2 py-1 text-xs font-mono font-medium text-slate-900 focus:outline-none focus:border-blue-600"
              >
                <option value="ALL">All States (National)</option>
                {stateOptions.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer ml-1">
              <input
                type="checkbox"
                checked={includeTrials}
                onChange={(e) => setIncludeTrials(e.target.checked)}
                className="accent-blue-700"
              />
              <span>Include Trial Events</span>
            </label>

            {/* Mobile Identity Mode */}
            <div className="sm:hidden inline-flex border border-slate-300 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setMode('team')}
                className={`px-2 py-0.5 text-xs ${mode === 'team' ? 'bg-white font-medium' : 'text-slate-600'}`}
              >
                Teams
              </button>
              <button
                type="button"
                onClick={() => setMode('program')}
                className={`px-2 py-0.5 text-xs ${mode === 'program' ? 'bg-white font-medium' : 'text-slate-600'}`}
              >
                Programs
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowTuning((v) => !v)}
            className="inline-flex items-center gap-1.5 border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
            <span>Model Parameters</span>
          </button>
        </div>

        {showTuning && (
          <div className="max-w-7xl mx-auto mt-2.5 pt-2.5 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <label className="flex flex-col gap-1">
              <span className="flex justify-between text-slate-600">
                <span>Prev-Year Carryover (β)</span>
                <span className="font-mono tabular-nums text-slate-900">{Math.round(carryoverWeight * 100)}%</span>
              </span>
              <input
                type="range"
                min={0}
                max={1.0}
                step={0.05}
                value={carryoverWeight}
                onChange={(e) => setCarryoverWeight(Number(e.target.value))}
                className="accent-blue-700"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="flex justify-between text-slate-600">
                <span>Base Weekly Drift (λ)</span>
                <span className="font-mono tabular-nums text-slate-900">{(weeklyDecay * 100).toFixed(1)}% / wk</span>
              </span>
              <input
                type="range"
                min={0.01}
                max={0.08}
                step={0.005}
                value={weeklyDecay}
                onChange={(e) => setWeeklyDecay(Number(e.target.value))}
                className="accent-blue-700"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="flex justify-between text-slate-600">
                <span>Online Tournament Weight</span>
                <span className="font-mono tabular-nums text-slate-900">{onlineWeight.toFixed(2)}×</span>
              </span>
              <input
                type="range"
                min={0.3}
                max={1.0}
                step={0.05}
                value={onlineWeight}
                onChange={(e) => setOnlineWeight(Number(e.target.value))}
                className="accent-blue-700"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="flex justify-between text-slate-600">
                <span>Bayesian Shrinkage Prior (α)</span>
                <span className="font-mono tabular-nums text-slate-900">{priorStrength.toFixed(2)}</span>
              </span>
              <input
                type="range"
                min={0.1}
                max={1.0}
                step={0.05}
                value={priorStrength}
                onChange={(e) => setPriorStrength(Number(e.target.value))}
                className="accent-blue-700"
              />
            </label>
          </div>
        )}
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 lg:px-6 py-5">
        {analysisError && (
          <div className="mb-4 border border-red-200 bg-red-50 px-4 py-3 flex items-center justify-between text-xs text-red-900">
            <span>{analysisError}</span>
            <button
              type="button"
              onClick={() => fetchAnalysis(false)}
              className="border border-red-300 bg-white px-2.5 py-1 font-medium text-red-800 hover:bg-red-50 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {activeTab === 'rankings' && (
          <div className={`space-y-4 transition-opacity ${loadingAnalysis && analysis ? 'opacity-60' : 'opacity-100'}`}>
            {/* 4-Column KPI Summary Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border border-slate-200">
              <div className="p-3.5 bg-white">
                <div className="text-xs text-slate-500">Duosmium Tournaments</div>
                <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-900">
                  {!analysis ? '—' : analysis.audit.tournamentsTotal}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {analysis
                    ? `${analysis.audit.tournamentsOnline} online · ${
                        analysis.audit.prevYearLoaded
                          ? `${analysis.audit.prevYearLoaded} priors`
                          : `${analysis.audit.tournamentsSpecialScoring} drop-worst`
                      }`
                    : 'Loading SciolyFF archive…'}
                </div>
              </div>
              <div className="p-3.5 bg-white">
                <div className="text-xs text-slate-500">
                  {mode === 'team' ? 'Ranked Team Slots' : 'Ranked School Programs'}
                </div>
                <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-900">
                  {!analysis ? '—' : analysis.rankings.length}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {analysis ? `${analysis.audit.multiTeamSchoolsCount.toLocaleString()} multi-team schools` : '—'}
                </div>
              </div>
              <div className="p-3.5 bg-white">
                <div className="text-xs text-slate-500">Clean Event Observations</div>
                <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-900">
                  {!analysis ? '—' : totalObs.toLocaleString()}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {analysis ? `${analysis.events.length} events · C++ ${analysis.audit.computeTimeMs.toLocaleString()} ms` : '—'}
                </div>
              </div>
              <div className="p-3.5 bg-white">
                <div className="text-xs text-slate-500">Projected #1 Contender</div>
                <div className="mt-1 text-sm font-display font-bold text-blue-700 truncate">
                  {topContender ? topContender.displayName : '—'}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  {topContender
                    ? `E[Score] ${topContender.expectedScore.toFixed(1)} · Win ${(topContender.winProb * 100).toFixed(1)}%`
                    : '—'}
                </div>
              </div>
            </div>

            {/* Sub-View Bar: Overall vs Event Matrix / Detail + Search */}
            <div className="border border-slate-200 bg-white px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex border border-slate-300 bg-slate-50 p-0.5">
                  <button
                    type="button"
                    onClick={() => setSubMode('overall')}
                    className={`px-3 py-1 text-xs font-medium cursor-pointer ${
                      subMode === 'overall' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Overall Championship
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubMode('event')}
                    className={`px-3 py-1 text-xs font-medium cursor-pointer ${
                      subMode === 'event' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Event-by-Event Predictor
                  </button>
                </div>

                {subMode === 'event' && analysis && (
                  <>
                    <div className="inline-flex border border-slate-300 bg-slate-50 p-0.5">
                      <button
                        type="button"
                        onClick={() => setEventStyle('matrix')}
                        className={`px-2.5 py-1 text-xs font-medium cursor-pointer ${
                          eventStyle === 'matrix' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Wide Matrix (Duosmium)
                      </button>
                      <button
                        type="button"
                        onClick={() => setEventStyle('detail')}
                        className={`px-2.5 py-1 text-xs font-medium cursor-pointer ${
                          eventStyle === 'detail' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Single-Event Detail
                      </button>
                    </div>

                    {eventStyle === 'detail' && (
                      <label className="flex items-center gap-2 text-xs text-slate-600">
                        <span className="font-medium">Event:</span>
                        <select
                          aria-label="Event Selector"
                          value={selectedEvent}
                          onChange={(e) => setSelectedEvent(e.target.value)}
                          className="border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-900 focus:outline-none focus:border-blue-600"
                        >
                          {analysis.events.map((ev) => (
                            <option key={ev.name} value={ev.name}>
                              {ev.name} {ev.trial ? '(Trial)' : ''} · {ev.observations.toLocaleString()} obs
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                <button
                  type="button"
                  onClick={() => setShowMetricHelp((v) => !v)}
                  className={`inline-flex items-center gap-1 border px-2.5 py-1.5 text-xs font-medium cursor-pointer shrink-0 ${
                    showMetricHelp
                      ? 'border-blue-600 bg-blue-50 text-blue-800'
                      : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>What Skill θ &amp; Elo Mean</span>
                </button>
                <div className="relative flex-1 lg:w-68">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter school, slot, or state…"
                    aria-label="Search teams or schools"
                    className="w-full border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>
            </div>

            {showMetricHelp && (
              <div className="border border-blue-200 bg-blue-50/60 px-4 py-3 text-xs text-slate-700 grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <span className="font-semibold text-slate-900">Skill θ (±σ):</span> Latent log-odds ability centered at{' '}
                  <span className="font-mono">0.0</span>. Every <span className="font-mono">+1.0</span> gap predicts a{' '}
                  <span className="font-mono">73%</span> head-to-head win rate; <span className="font-mono">±σ</span> shrinks as teams play more connected invitationals.
                </div>
                <div>
                  <span className="font-semibold text-slate-900">Scioly Elo (1500 base):</span> Chronological rating that adjusts for{' '}
                  <span className="font-medium">opponent strength at each meet</span>, rewarding wins at elite invites while damping broken-build crashes.
                </div>
                <div>
                  <span className="font-semibold text-slate-900">Proj Team Sc &amp; Clean Filtering:</span> Sums expected event finishes (lowest wins). Single-event inflated squads are excluded, and Div B includes unplayed preseason carryover priors.
                </div>
              </div>
            )}

            {/* Initial Boot Skeleton ONLY when no analysis exists yet */}
            {loadingAnalysis && !analysis && (
              <div className="border border-slate-200 bg-white divide-y divide-slate-100">
                {Array.from({ length: 10 }).map((_, idx) => (
                  <div key={idx} className="h-10 px-4 flex items-center gap-4 animate-pulse">
                    <div className="w-8 h-3 bg-slate-200" />
                    <div className="w-56 h-3 bg-slate-200" />
                    <div className="ml-auto w-24 h-3 bg-slate-200" />
                  </div>
                ))}
              </div>
            )}

            {/* Empty State */}
            {!loadingAnalysis &&
              analysis &&
              ((subMode === 'overall' && filteredOverall.length === 0) ||
                (subMode === 'event' && eventStyle === 'matrix' && filteredOverall.length === 0) ||
                (subMode === 'event' && eventStyle === 'detail' && filteredEventRows.length === 0)) && (
                <div className="border border-slate-200 bg-white p-8 text-center">
                  <p className="text-sm font-medium text-slate-900">
                    No contenders match the current season, state, or search filter.
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Try clearing the search query or switching back to All States.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setStateFilter('ALL');
                    }}
                    className="mt-3 border border-slate-300 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 cursor-pointer"
                  >
                    Reset Filters
                  </button>
                </div>
              )}

            {/* Overall Championship Rankings Table */}
            {analysis && subMode === 'overall' && filteredOverall.length > 0 && (
              <div className="border border-slate-200 bg-white overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <tr>
                      <th className="py-2.5 px-3 text-right w-14">Rank</th>
                      <th className="py-2.5 px-3">Contender</th>
                      <th className="py-2.5 px-2 w-14">State</th>
                      <th
                        className="py-2.5 px-3 text-right whitespace-nowrap"
                        title="Projected Team Score from Monte Carlo simulation across official events"
                      >
                        Proj Score
                      </th>
                      <th className="py-2.5 px-2 text-right whitespace-nowrap">Elo</th>
                      <th className="py-2.5 px-3 text-right">80% Interval</th>
                      <th className="py-2.5 px-2 text-right">Win %</th>
                      <th className="py-2.5 px-2 text-right">Top 5%</th>
                      <th className="py-2.5 px-2 text-right">Top 10%</th>
                      <th className="py-2.5 px-2 text-right">Mean σ</th>
                      <th className="py-2.5 px-3 text-right">Evidence</th>
                      <th className="py-2.5 px-2 text-right">Prev Yr</th>
                      <th className="py-2.5 px-3 text-right">Legacy (Δ)</th>
                      <th className="py-2.5 px-2 text-center w-12">Plot</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleOverall.map((row) => {
                      const isCompared = comparedSet.has(row.competitorId);
                      return (
                        <tr
                          key={row.competitorId}
                          onClick={() => setInspectedTeam(row)}
                          className="h-10 hover:bg-blue-50/45 cursor-pointer transition-colors"
                        >
                          <td className="px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {row.rank}
                          </td>
                          <td className="px-3 font-medium text-slate-900 whitespace-nowrap">
                            <span>{row.displayName}</span>
                            {row.isCarryoverProjection && (
                              <span className="ml-1.5 border border-blue-200 bg-blue-50 px-1 py-0.5 text-[10px] font-mono text-blue-700">
                                Preseason
                              </span>
                            )}
                          </td>
                          <td className="px-2 font-mono text-slate-600 whitespace-nowrap">{row.state}</td>
                          <td className="px-3 text-right font-mono tabular-nums font-semibold text-blue-700">
                            {row.expectedScore.toFixed(1)}
                          </td>
                          <td className="px-2 text-right font-mono tabular-nums font-medium text-slate-800">
                            {Math.round(row.currentElo)}
                          </td>
                          <td className="px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {row.scoreLow80.toFixed(0)}–{row.scoreHigh80.toFixed(0)}
                          </td>
                          <td className="px-2 text-right font-mono tabular-nums text-slate-800">
                            {row.winProb > 0.0005 ? `${(row.winProb * 100).toFixed(1)}%` : '—'}
                          </td>
                          <td className="px-2 text-right font-mono tabular-nums text-slate-700">
                            {row.top5Prob > 0.0005 ? `${(row.top5Prob * 100).toFixed(1)}%` : '—'}
                          </td>
                          <td className="px-2 text-right font-mono tabular-nums text-slate-700">
                            {row.top10Prob > 0.0005 ? `${(row.top10Prob * 100).toFixed(1)}%` : '—'}
                          </td>
                          <td className="px-2 text-right font-mono tabular-nums text-slate-500">
                            ±{row.meanSigma.toFixed(2)}
                          </td>
                          <td className="px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {row.tournamentsAttended === 0 ? 'Prior' : `${row.tournamentsAttended}T · ${row.eventResultsCount}E`}
                          </td>
                          <td className="px-2 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {row.prevYearRank !== null ? `#${row.prevYearRank}` : '—'}
                          </td>
                          <td className="px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <span className="text-slate-500">#{row.legacyRank}</span>{' '}
                            <span
                              className={
                                row.rankDeltaVsLegacy > 0
                                  ? 'text-emerald-700'
                                  : row.rankDeltaVsLegacy < 0
                                    ? 'text-amber-700'
                                    : 'text-slate-400'
                              }
                            >
                              ({row.rankDeltaVsLegacy >= 0 ? `+${row.rankDeltaVsLegacy}` : row.rankDeltaVsLegacy})
                            </span>
                          </td>
                          <td
                            className="px-2 text-center"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCompareTeam(row.competitorId);
                            }}
                          >
                            <button
                              type="button"
                              aria-label={`Stack ${row.displayName} in comparison`}
                              title={isCompared ? 'Stacked in Team Comparison' : 'Add to Team Comparison'}
                              className={`p-1 border cursor-pointer ${
                                isCompared
                                  ? 'border-blue-600 bg-blue-600 text-white'
                                  : 'border-slate-200 bg-white text-slate-400 hover:text-blue-700 hover:border-blue-300'
                              }`}
                            >
                              {isCompared ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {overallLimit < filteredOverall.length && (
                  <div
                    ref={overallSentinelRef}
                    className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600"
                  >
                    <span className="font-mono">
                      Showing {visibleOverall.length} of {filteredOverall.length} contenders (scroll to load more)
                    </span>
                    <button
                      type="button"
                      onClick={() => setOverallLimit(filteredOverall.length)}
                      className="border border-slate-300 bg-white hover:bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-800 cursor-pointer"
                    >
                      Show all {filteredOverall.length}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Event-by-Event Wide Matrix (Duosmium style) */}
            {analysis && subMode === 'event' && eventStyle === 'matrix' && filteredOverall.length > 0 && (
              <Suspense fallback={<div className="h-72 border border-slate-200 bg-white animate-pulse" />}>
                <EventMatrixView
                  analysis={analysis}
                  rows={filteredOverall}
                  comparedIds={comparedIds}
                  onToggleCompare={toggleCompareTeam}
                  onInspectTeam={(row) => setInspectedTeam(row)}
                  onOpenSingleEvent={(evName) => {
                    setSelectedEvent(evName);
                    setEventStyle('detail');
                  }}
                />
              </Suspense>
            )}

            {/* Single-Event Deep Leaderboard */}
            {analysis && subMode === 'event' && eventStyle === 'detail' && filteredEventRows.length > 0 && (
              <div className="border border-slate-200 bg-white overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <tr>
                      <th className="py-2.5 px-3 text-right w-14">Rank</th>
                      <th className="py-2.5 px-3">Contender</th>
                      <th className="py-2.5 px-2 w-16">State</th>
                      <th className="py-2.5 px-2 text-right">Elo</th>
                      <th className="py-2.5 px-3 text-right">Skill θ ± σ</th>
                      <th className="py-2.5 px-3 text-right">E[Place] (80% CI)</th>
                      <th className="py-2.5 px-2 text-right">Top-3 Rate</th>
                      <th className="py-2.5 px-2 text-right">Obs</th>
                      <th className="py-2.5 px-2 text-right">Prev θ</th>
                      <th className="py-2.5 px-3">Recent Finishes</th>
                      <th className="py-2.5 px-3 text-right">Legacy (Δ)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleEventRows.map((row) => {
                      const delta = row.legacyRank - row.rank;
                      const overallRef = overallLookup.get(row.competitorId);
                      return (
                        <tr
                          key={row.competitorId}
                          onClick={() => overallRef && setInspectedTeam(overallRef)}
                          className={`h-10 transition-colors ${
                            overallRef ? 'hover:bg-blue-50/45 cursor-pointer' : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <td className="px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {row.rank}
                          </td>
                          <td className="px-3 font-medium text-slate-900 whitespace-nowrap">
                            {row.displayName}
                          </td>
                          <td className="px-2 font-mono text-slate-600 whitespace-nowrap">{row.state}</td>
                          <td className="px-2 text-right font-mono tabular-nums font-medium text-slate-800">
                            {Math.round(row.currentElo)}
                          </td>
                          <td className="px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <span className="text-slate-900 font-medium">
                              {row.theta >= 0 ? `+${row.theta.toFixed(2)}` : row.theta.toFixed(2)}
                            </span>{' '}
                            <span className="text-slate-400">±{row.sigma.toFixed(2)}</span>
                          </td>
                          <td className="px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <span className="font-semibold text-blue-700">{row.expectedPlace.toFixed(1)}</span>{' '}
                            <span className="text-slate-500">
                              ({row.placeLow80.toFixed(0)}–{row.placeHigh80.toFixed(0)})
                            </span>
                          </td>
                          <td className="px-2 text-right font-mono tabular-nums text-slate-700">
                            {Math.round(row.winRateTop3 * 100)}%
                          </td>
                          <td className="px-2 text-right font-mono tabular-nums text-slate-700">
                            {row.evidenceCount}
                          </td>
                          <td className="px-2 text-right font-mono tabular-nums text-slate-500">
                            {row.prevYearTheta !== null
                              ? row.prevYearTheta >= 0
                                ? `+${row.prevYearTheta.toFixed(2)}`
                                : row.prevYearTheta.toFixed(2)
                              : '—'}
                          </td>
                          <td className="px-3 font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                            {row.recentPlacings
                              .slice(0, 4)
                              .map((p) => `${p.place}/${p.fieldSize}`)
                              .join(' · ')}
                          </td>
                          <td className="px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <span className="text-slate-500">#{row.legacyRank}</span>{' '}
                            <span
                              className={
                                delta > 0 ? 'text-emerald-700' : delta < 0 ? 'text-amber-700' : 'text-slate-400'
                              }
                            >
                              ({delta >= 0 ? `+${delta}` : delta})
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {eventDetailLimit < filteredEventRows.length && (
                  <div
                    ref={eventDetailSentinelRef}
                    className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600"
                  >
                    <span className="font-mono">
                      Showing {visibleEventRows.length} of {filteredEventRows.length} teams (scroll to load more)
                    </span>
                    <button
                      type="button"
                      onClick={() => setEventDetailLimit(filteredEventRows.length)}
                      className="border border-slate-300 bg-white hover:bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-800 cursor-pointer"
                    >
                      Show all {filteredEventRows.length}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'compare' && analysis && (
          <div className={loadingAnalysis ? 'opacity-60 transition-opacity' : ''}>
            <Suspense fallback={<div className="h-80 border border-slate-200 bg-white animate-pulse" />}>
              <TeamComparisonView
                analysis={analysis}
                selectedIds={comparedIds}
                onAddTeam={addCompareTeam}
                onRemoveTeam={(id) => setComparedIds((prev) => prev.filter((x) => x !== id))}
                onInspectTeam={(team) => setInspectedTeam(team)}
              />
            </Suspense>
          </div>
        )}

        {activeTab === 'backtest' && analysis && (
          <Suspense fallback={<div className="h-80 border border-slate-200 bg-white animate-pulse" />}>
            <BacktestView
              tournaments={analysis.tournaments}
              selectedTournamentId={backtestTournamentId}
              onSelectTournament={(id) => {
                setBacktestTournamentId(id);
                fetchBacktest(id);
              }}
              backtest={backtest}
              loading={loadingBacktest}
              error={backtestError}
            />
          </Suspense>
        )}

        {activeTab === 'audit' && analysis && (
          <Suspense fallback={<div className="h-80 border border-slate-200 bg-white animate-pulse" />}>
            <AuditView data={analysis} />
          </Suspense>
        )}
      </main>

      {inspectedTeam && (
        <Suspense fallback={null}>
          <TeamInspector
            team={inspectedTeam}
            onClose={() => setInspectedTeam(null)}
            onSelectEvent={(evName) => {
              setInspectedTeam(null);
              setActiveTab('rankings');
              setSubMode('event');
              setEventStyle('detail');
              setSelectedEvent(evName);
            }}
            onCompareTeam={(compId) => {
              addCompareTeam(compId);
              setInspectedTeam(null);
              setActiveTab('compare');
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
