export type Division = 'A' | 'B' | 'C';
export type IdentityMode = 'team' | 'program';

export interface DuosmiumCatalogEntry {
  filename: string;
  year: string;
  title: string;
  division: Division;
  official: boolean;
  preliminary: boolean;
  date: string;
  isoDate: string;
  location: string;
  teamCount: number;
  events: string[];
  state?: string;
}

export type PlacingStatus = 'OK' | 'NS' | 'DQ' | 'UNKNOWN' | 'EXEMPT';

export interface NormalizedEventDef {
  rawName: string;
  canonicalName: string;
  trial: boolean;
}

export interface NormalizedTeamEntry {
  number: string;
  school: string;
  suffix: string;
  city: string;
  state: string;
  baseState: string;
  track: string;
  exhibition: boolean;
  disqualified: boolean;
  teamKey: string;
  programKey: string;
}

export interface NormalizedPlacing {
  teamNumber: string;
  eventCanonical: string;
  place: number | null;
  points: number | null;
  status: PlacingStatus;
  dropped: boolean;
  exempt: boolean;
  track: string;
  trial: boolean;
}

export interface NormalizedTournament {
  id: string;
  title: string;
  shortName: string;
  year: string;
  division: Division;
  isoDate: string;
  location: string;
  state: string;
  baseState: string;
  level: 'Invitational' | 'Regionals' | 'States' | 'Nationals' | 'Other';
  isOnline: boolean;
  worstPlacingsDropped: number;
  nOffset: number;
  events: NormalizedEventDef[];
  teams: NormalizedTeamEntry[];
  placings: NormalizedPlacing[];
  audit: {
    trialEventsCount: number;
    exhibitionTeamsCount: number;
    nsCount: number;
    dqCount: number;
    unknownCount: number;
    specialScoring: boolean;
  };
}

export interface AnalysisParams {
  year: string;
  division: Division;
  state: string; // 'ALL' or baseState like 'CA', 'OH', 'MI'
  mode: IdentityMode;
  includeTrials: boolean;
  onlineWeight: number; // default 0.72 for PL, 0.50 fixed for legacy
  weeklyDecay: number; // default 0.035 drift rate for PL
  priorStrength: number; // shrinkage precision
  carryoverWeight: number; // cross-year Empirical Bayes prior weight (0..1)
  referenceDate?: string;
  selectedEvent?: string;
}

export interface EventRankingRow {
  competitorId: string;
  displayName: string;
  school: string;
  suffix: string;
  state: string;
  rank: number;
  theta: number;
  sigma: number;
  currentElo: number;
  expectedPlace: number;
  placeLow80: number;
  placeHigh80: number;
  evidenceCount: number;
  winRateTop3: number;
  legacyRank: number;
  legacyScore: number;
  legacyExpectedPlace: number;
  prevYearTheta: number | null;
  prevYearRank: number | null;
  recentPlacings: {
    tournamentId: string;
    tournamentName: string;
    date: string;
    place: number;
    fieldSize: number;
    percentile: number;
    isOnline: boolean;
    squadLabel?: string;
    eloAfter?: number;
    eloDelta?: number;
    fieldAvgElo?: number;
  }[];
}

export interface OverallRankingRow {
  competitorId: string;
  displayName: string;
  school: string;
  suffix: string;
  rawSquadLabels: string[];
  state: string;
  baseState: string;
  rank: number;
  expectedScore: number;
  medianScore: number;
  scoreLow80: number;
  scoreHigh80: number;
  meanSigma: number;
  currentElo: number;
  isCarryoverProjection?: boolean;
  winProb: number;
  top5Prob: number;
  top10Prob: number;
  tournamentsAttended: number;
  eventResultsCount: number;
  eventsCovered: number;
  dqCount: number;
  nsCount: number;
  connectedComponentSize: number;
  legacyRank: number;
  legacyScore: number;
  rankDeltaVsLegacy: number;
  prevYearRank: number | null;
  prevYearScore: number | null;
  prevYearTournaments: number;
  scoreHistogram: { binLabel: string; minScore: number; maxScore: number; count: number }[];
  eventBreakdown: {
    eventName: string;
    rank: number;
    expectedPlace: number;
    placeLow80: number;
    placeHigh80: number;
    theta: number;
    sigma: number;
    currentElo: number;
    evidenceCount: number;
    legacyRank: number;
    legacyExpectedPlace: number;
    prevYearTheta: number | null;
  }[];
  tournamentHistory: {
    tournamentId: string;
    tournamentName: string;
    date: string;
    level: string;
    isOnline: boolean;
    actualTotalScore: number | null;
    actualPlacement: number | null;
    fieldSize: number;
    percentile: number;
    eventsEntered: number;
    squadLabel?: string;
    eloAfter?: number;
    eloDelta?: number;
    fieldAvgElo?: number;
  }[];
}

export interface SeasonAuditSummary {
  tournamentsTotal: number;
  tournamentsOnline: number;
  tournamentsSpecialScoring: number;
  officialEventsCount: number;
  trialEventsFilteredCount: number;
  exhibitionRowsExcluded: number;
  nsEntriesSeparated: number;
  dqEntriesTracked: number;
  unknownEntriesSeparated: number;
  multiTeamSchoolsCount: number;
  graphComponentsCount: number;
  largestComponentTeams: number;
  prevYearLoaded: string | null;
  prevYearTournamentsCount: number;
  carryoverPriorsApplied: number;
  singleEventDroppedCount: number;
  outlierPlacementsDownweighted: number;
  divBPreseasonProjectedCount: number;
  computeTimeMs: number;
}

export interface EventCorrelationMatrix {
  events: string[];
  matrix: number[][];
  overlaps: number[][];
}

export interface AnalysisResponse {
  params: AnalysisParams;
  events: {
    name: string;
    trial: boolean;
    observations: number;
    driftRate: number;
    prevYearCorr: number;
    overlapTeams: number;
  }[];
  rankings: OverallRankingRow[];
  eventRankings: Record<string, EventRankingRow[]>;
  eventCorrelationMatrix?: EventCorrelationMatrix;
  audit: SeasonAuditSummary;
  tournaments: {
    id: string;
    title: string;
    date: string;
    state: string;
    level: string;
    isOnline: boolean;
    teamCount: number;
    worstPlacingsDropped: number;
  }[];
  availableStates: string[];
}

export interface ModelBacktestMetrics {
  modelName: string;
  eventMAE: number;
  overallScoreMAE: number;
  spearmanRho: number;
  kendallTau: number;
  pairwiseLogLoss: number;
  pairwiseBrier: number;
  top5Accuracy: number;
  top10Accuracy: number;
  ci80Coverage: number;
  calibrationBins: {
    binCenter: number;
    predictedProb: number;
    actualRate: number;
    count: number;
  }[];
}

export interface BacktestTeamRow {
  competitorId: string;
  displayName: string;
  school: string;
  suffix: string;
  state: string;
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
}

export interface BacktestEventComparison {
  eventName: string;
  plMAE: number;
  legacyMAE: number;
  baselineMAE: number;
  plLogLoss: number;
  legacyLogLoss: number;
  pairsEvaluated: number;
}

export interface BacktestResponse {
  targetTournament: {
    id: string;
    title: string;
    date: string;
    state: string;
    level: string;
    isOnline: boolean;
    fieldSize: number;
    officialEvents: number;
    worstPlacingsDropped: number;
  };
  trainingTournamentsCount: number;
  observedTeamsInTraining: number;
  unseenTeamsInTarget: number;
  computeTimeMs: number;
  metrics: {
    plackettLuce: ModelBacktestMetrics;
    legacy: ModelBacktestMetrics;
    recencyBaseline: ModelBacktestMetrics;
  };
  teams: BacktestTeamRow[];
  eventMetrics: BacktestEventComparison[];
}
