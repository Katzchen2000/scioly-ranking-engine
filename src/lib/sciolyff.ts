import { load as loadYaml } from 'js-yaml';
import type {
  Division,
  DuosmiumCatalogEntry,
  IdentityMode,
  NormalizedEventDef,
  NormalizedPlacing,
  NormalizedTeamEntry,
  NormalizedTournament,
  PlacingStatus,
} from './types.ts';

const EVENT_ALIASES: Record<string, string> = {
  'write it do it': 'Write It Do It',
  'write it, do it': 'Write It Do It',
  'anatomy and physiology': 'Anatomy and Physiology',
  'anatomy & physiology': 'Anatomy and Physiology',
  'chem lab': 'Chemistry Lab',
  'chemistry lab': 'Chemistry Lab',
  'disease detective': 'Disease Detectives',
  'disease detectives': 'Disease Detectives',
  'rocks and minerals': 'Rocks and Minerals',
  'rocks & minerals': 'Rocks and Minerals',
  'code busters': 'Codebusters',
  'codebusters': 'Codebusters',
  'experimental design': 'Experimental Design',
  'fermi questions': 'Fermi Questions',
  'microbe mission': 'Microbe Mission',
  'dynamic planet': 'Dynamic Planet',
  'geologic mapping': 'Geologic Mapping',
  'wind power': 'Wind Power',
  'air trajectory': 'Air Trajectory',
  'detector building': 'Detector Building',
  'robot tour': 'Robot Tour',
  'electric vehicle': 'Electric Vehicle',
  'engineering cad': 'Engineering CAD',
  'hovercraft': 'Hovercraft',
  'boomilever': 'Boomilever',
  'bungee drop': 'Bungee Drop',
  'circuit lab': 'Circuit Lab',
  'designer genes': 'Designer Genes',
  'materials science': 'Materials Science',
  'remote sensing': 'Remote Sensing',
  'water quality': 'Water Quality',
  'ping pong parachute': 'Ping Pong Parachute',
  'ping-pong parachute': 'Ping Pong Parachute',
  'protein modeling': 'Protein Modeling',
  'wright stuff': 'Wright Stuff',
  'bridge': 'Bridge',
  'bridges': 'Bridge',
  'cell biology': 'Cell Biology',
  'environmental chemistry': 'Environmental Chemistry',
  'green generation': 'Green Generation',
  'its about time': "It's About Time",
  "it's about time": "It's About Time",
  'wifi lab': 'WiFi Lab',
  'wi-fi lab': 'WiFi Lab',
  'trajectory': 'Trajectory',
  'scrambler': 'Scrambler',
  'tower': 'Tower',
  'towers': 'Tower',
  'wheeled vehicle': 'Wheeled Vehicle',
  'roller coaster': 'Roller Coaster',
  'road scholar': 'Road Scholar',
  'crime busters': 'Crime Busters',
  'meteorology': 'Meteorology',
  'solar system': 'Solar System',
  'reach for the stars': 'Reach for the Stars',
  'fast facts': 'Fast Facts',
  'can\'t judge a powder': "Can't Judge a Powder",
  'cant judge a powder': "Can't Judge a Powder",
  'potions and poisons': 'Potions and Poisons',
  'potions & poisons': 'Potions and Poisons',
  'crave the wave': 'Crave the Wave',
  'sounds of music': 'Sounds of Music',
  'storm the castle': 'Storm the Castle',
  'mission possible': 'Mission Possible',
  'helicopters': 'Helicopter',
  'helicopter': 'Helicopter',
};

export function canonicalEventName(rawName: string): string {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s+[BC]$/i, '')
    .replace(/\s*\(Trial\)$/i, '')
    .trim();
  const key = cleaned.toLowerCase();
  if (EVENT_ALIASES[key]) {
    return EVENT_ALIASES[key];
  }
  return cleaned;
}

export function normalizeStateCode(rawState: unknown): { state: string; baseState: string } {
  const s = String(rawState || '').trim();
  if (!s) return { state: 'UNK', baseState: 'UNK' };
  const lower = s.toLowerCase();
  if (lower === 'sca' || lower === 'ca-s' || lower === 'southern california') {
    return { state: 'CA-S', baseState: 'CA' };
  }
  if (lower === 'nca' || lower === 'ca-n' || lower === 'northern california') {
    return { state: 'CA-N', baseState: 'CA' };
  }
  if (lower === 'eny' || lower === 'ny-e') return { state: 'NY-E', baseState: 'NY' };
  if (lower === 'wny' || lower === 'ny-w') return { state: 'NY-W', baseState: 'NY' };
  if (lower === 'sepa') return { state: 'PA-SE', baseState: 'PA' };
  const upper = s.toUpperCase();
  const base = upper.includes('-') ? upper.split('-')[0] : upper;
  return { state: upper, baseState: base };
}

export function normalizeSchoolName(rawSchool: unknown): string {
  return String(rawSchool || '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function normalizeSuffix(rawSuffix: unknown): string {
  const s = String(rawSuffix ?? '').trim().replace(/\s+/g, ' ');
  return s;
}

export function extractIsoDate(tournamentObj: Record<string, unknown>, filename: string): string {
  const candidates = [
    tournamentObj['awards date'],
    tournamentObj['end date'],
    tournamentObj['start date'],
    tournamentObj['date'],
  ];
  for (const c of candidates) {
    if (c instanceof Date && !Number.isNaN(c.getTime())) {
      return c.toISOString().slice(0, 10);
    }
    if (typeof c === 'string') {
      const m = c.trim().match(/^(\d{4}-\d{2}-\d{2})/);
      if (m) return m[1];
      const parsed = Date.parse(c);
      if (!Number.isNaN(parsed)) {
        return new Date(parsed).toISOString().slice(0, 10);
      }
    }
  }
  const fnMatch = filename.match(/^(\d{4}-\d{2}-\d{2})/);
  if (fnMatch) return fnMatch[1];
  return '2000-01-01';
}

export function parseCatalogEntry(raw: Record<string, unknown>): DuosmiumCatalogEntry | null {
  const filename = String(raw.filename || '').trim();
  const year = String(raw.year || '').trim();
  const div = String(raw.division || '').trim().toUpperCase();
  if (!filename || !year || (div !== 'A' && div !== 'B' && div !== 'C')) {
    return null;
  }
  const fnDate = filename.match(/^(\d{4}-\d{2}-\d{2})/);
  const parsedDate = fnDate
    ? fnDate[1]
    : !Number.isNaN(Date.parse(String(raw.date || '')))
      ? new Date(String(raw.date)).toISOString().slice(0, 10)
      : `${year}-01-01`;

  return {
    filename,
    year,
    title: String(raw.title || filename),
    division: div as Division,
    official: Boolean(raw.official),
    preliminary: Boolean(raw.preliminary),
    date: String(raw.date || parsedDate),
    isoDate: parsedDate,
    location: String(raw.location || ''),
    teamCount: Number(raw.teamCount || 0),
    events: Array.isArray(raw.events) ? raw.events.map(String) : [],
  };
}

export function parseSciolyFFYaml(yamlText: string, filename: string): NormalizedTournament {
  const doc = (loadYaml(yamlText) || {}) as Record<string, unknown>;
  const tMeta = (doc['Tournament'] || {}) as Record<string, unknown>;
  const rawEvents = Array.isArray(doc['Events']) ? (doc['Events'] as Record<string, unknown>[]) : [];
  const rawTeams = Array.isArray(doc['Teams']) ? (doc['Teams'] as Record<string, unknown>[]) : [];
  const rawPlacings = Array.isArray(doc['Placings']) ? (doc['Placings'] as Record<string, unknown>[]) : [];

  const year = String(tMeta['year'] || filename.slice(0, 4));
  const divRaw = String(tMeta['division'] || 'C').toUpperCase();
  const division: Division = divRaw === 'A' || divRaw === 'B' ? divRaw : 'C';
  const isoDate = extractIsoDate(tMeta, filename);
  const location = String(tMeta['location'] || '');
  const { state, baseState } = normalizeStateCode(tMeta['state']);

  const levelRaw = String(tMeta['level'] || '').toLowerCase();
  const level: NormalizedTournament['level'] = levelRaw.includes('national')
    ? 'Nationals'
    : levelRaw.includes('state')
      ? 'States'
      : levelRaw.includes('regional')
        ? 'Regionals'
        : levelRaw.includes('invitational')
          ? 'Invitational'
          : 'Other';

  const fallbackTitle =
    level === 'Nationals'
      ? `${year} Science Olympiad National Tournament`
      : level === 'States'
        ? `${year} ${baseState} State Tournament`
        : level === 'Regionals'
          ? `${year} ${baseState} Regional (${location || filename})`
          : filename;

  const title = String(tMeta['name'] || tMeta['short name'] || fallbackTitle);
  const shortName = String(tMeta['short name'] || tMeta['name'] || fallbackTitle);

  const isOnline =
    /\bonline\b/i.test(location) ||
    /\bsatellite\b/i.test(location) ||
    /\bmini\s*so\b/i.test(title) ||
    /\bonline\b/i.test(title);

  const worstPlacingsDropped = Number(tMeta['worst placings dropped'] || 0) || 0;
  const nOffset = Number(tMeta['n offset'] || 0) || 0;

  const events: NormalizedEventDef[] = [];
  const eventTrialMap = new Map<string, boolean>();
  const rawToCanonical = new Map<string, string>();
  let trialEventsCount = 0;

  for (const ev of rawEvents) {
    const rawName = String(ev['name'] || '').trim();
    if (!rawName) continue;
    const canonicalName = canonicalEventName(rawName);
    const trial = Boolean(ev['trial'] || ev['trialed']);
    if (trial) trialEventsCount++;
    rawToCanonical.set(rawName, canonicalName);
    eventTrialMap.set(canonicalName, trial || Boolean(eventTrialMap.get(canonicalName)));
    if (!events.some((e) => e.canonicalName === canonicalName)) {
      events.push({ rawName, canonicalName, trial });
    }
  }

  const teams: NormalizedTeamEntry[] = [];
  const teamMap = new Map<string, NormalizedTeamEntry>();
  let exhibitionTeamsCount = 0;

  for (const tm of rawTeams) {
    const num = String(tm['number'] ?? '').trim();
    if (!num) continue;
    const school = normalizeSchoolName(tm['school']);
    const suffix = normalizeSuffix(tm['suffix']);
    const city = String(tm['city'] || '').trim();
    const tState = normalizeStateCode(tm['state'] || state);
    const track = String(tm['track'] || '').trim();
    const exhibition =
      Boolean(tm['exhibition']) || /\bexhibition\b/i.test(track) || /\bexhibition\b/i.test(suffix);
    if (exhibition) exhibitionTeamsCount++;
    const disqualified = Boolean(tm['disqualified']);

    const programKey = `${school.toLowerCase()}||${tState.baseState}`;
    const teamKey = `${school.toLowerCase()}||${tState.baseState}||${suffix.toLowerCase()}`;

    const entry: NormalizedTeamEntry = {
      number: num,
      school,
      suffix,
      city,
      state: tState.state,
      baseState: tState.baseState,
      track,
      exhibition,
      disqualified,
      teamKey,
      programKey,
    };
    teams.push(entry);
    teamMap.set(num, entry);
  }

  const placings: NormalizedPlacing[] = [];
  let nsCount = 0;
  let dqCount = 0;
  let unknownCount = 0;

  for (const pl of rawPlacings) {
    const teamNumber = String(pl['team'] ?? '').trim();
    const rawEvent = String(pl['event'] ?? '').trim();
    if (!teamNumber || !rawEvent) continue;
    const eventCanonical = rawToCanonical.get(rawEvent) || canonicalEventName(rawEvent);
    const trial = Boolean(eventTrialMap.get(eventCanonical));

    let status: PlacingStatus = 'OK';
    if (pl['participated'] === false) {
      status = 'NS';
      nsCount++;
    } else if (pl['disqualified'] === true) {
      status = 'DQ';
      dqCount++;
    } else if (pl['unknown'] === true) {
      status = 'UNKNOWN';
      unknownCount++;
    } else if (pl['exempt'] === true) {
      status = 'EXEMPT';
    }

    const rawPlace = pl['place'];
    const place =
      typeof rawPlace === 'number' && Number.isFinite(rawPlace) && rawPlace > 0
        ? Math.round(rawPlace)
        : null;
    if (status === 'OK' && place === null) {
      status = 'UNKNOWN';
      unknownCount++;
    }

    const rawPoints = pl['points'] ?? pl['raw'] ?? null;
    const points =
      typeof rawPoints === 'number' && Number.isFinite(rawPoints) ? rawPoints : null;

    const track = String(pl['track'] || teamMap.get(teamNumber)?.track || '').trim();
    const dropped = Boolean(pl['dropped']);
    const exempt = Boolean(pl['exempt']);

    placings.push({
      teamNumber,
      eventCanonical,
      place,
      points,
      status,
      dropped,
      exempt,
      track,
      trial,
    });
  }

  return {
    id: filename,
    title,
    shortName,
    year,
    division,
    isoDate,
    location,
    state,
    baseState,
    level,
    isOnline,
    worstPlacingsDropped,
    nOffset,
    events,
    teams,
    placings,
    audit: {
      trialEventsCount,
      exhibitionTeamsCount,
      nsCount,
      dqCount,
      unknownCount,
      specialScoring: worstPlacingsDropped > 0 || nOffset !== 0,
    },
  };
}

export function parseExplicitTeamTier(suffix: string): number | null {
  const s = String(suffix || '')
    .trim()
    .replace(/^\((.*)\)$/, '$1')
    .trim()
    .toLowerCase()
    .replace(/^team\s+/, '')
    .trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number.parseInt(s, 10);
    return n >= 1 && n <= 20 ? n : null;
  }
  const map: Record<string, number> = {
    a: 1,
    alpha: 1,
    varsity: 1,
    i: 1,
    b: 2,
    beta: 2,
    jv: 2,
    ii: 2,
    c: 3,
    gamma: 3,
    iii: 3,
    d: 4,
    delta: 4,
    iv: 4,
    e: 5,
    epsilon: 5,
    f: 6,
  };
  return map[s] ?? null;
}

export interface CompactEngineObservation {
  tournamentIdx: number;
  eventIdx: number;
  competitorIdx: number;
  densePlace: number;
  rawPlace: number;
  fieldSize: number;
  points: number; // -1 if none
  squadLabel: string;
}

export interface CompactCompetitorMeta {
  id: string;
  programKey: string;
  slot: number;
  displayName: string;
  school: string;
  suffix: string;
  rawSquadLabels: string[];
  state: string;
  baseState: string;
  programIdx: number;
  dqCount: number;
  nsCount: number;
  tournamentsAttended: number;
  isCarryoverProjection?: boolean;
}

export interface CompactEngineDataset {
  tournaments: {
    id: string;
    title: string;
    date: string;
    daysBeforeRef: number;
    state: string;
    level: string;
    isOnline: boolean;
    worstPlacingsDropped: number;
    teamCount: number;
  }[];
  events: {
    name: string;
    trial: boolean;
  }[];
  competitors: CompactCompetitorMeta[];
  observations: CompactEngineObservation[];
  actualTournamentStandings: Map<
    string,
    { competitorId: string; actualPlace: number; actualScore: number }[]
  >;
  audit: {
    exhibitionRowsExcluded: number;
    nsEntriesSeparated: number;
    dqEntriesTracked: number;
    unknownEntriesSeparated: number;
    trialEventsFilteredCount: number;
    multiTeamSchoolsCount: number;
  };
}

export function buildEngineDataset(
  tournaments: NormalizedTournament[],
  options: {
    mode: IdentityMode;
    includeTrials: boolean;
    stateFilter: string;
    referenceDate?: string;
    knownMultiTeamPrograms?: Set<string>;
  }
): CompactEngineDataset {
  const sorted = [...tournaments].sort((a, b) => a.isoDate.localeCompare(b.isoDate));
  const refDateStr =
    options.referenceDate ||
    (sorted.length > 0 ? sorted[sorted.length - 1].isoDate : '2026-05-30');
  const refMs = Date.parse(refDateStr);

  const eventMap = new Map<string, { idx: number; trial: boolean }>();
  const events: { name: string; trial: boolean }[] = [];

  const compMap = new Map<string, number>();
  const competitors: CompactCompetitorMeta[] = [];
  const compRawSquads = new Map<number, Set<string>>();
  const programIdMap = new Map<string, number>();
  const schoolTeamsSeen = new Map<string, Set<string>>();
  const schoolMaxSlot = new Map<string, number>();

  let exhibitionRowsExcluded = 0;
  let nsEntriesSeparated = 0;
  let dqEntriesTracked = 0;
  let unknownEntriesSeparated = 0;
  let trialEventsFilteredCount = 0;

  const compTournaments = new Map<number, Set<number>>();
  const compActualStandingMap = new Map<
    string,
    { competitorId: string; actualPlace: number; actualScore: number }[]
  >();

  const outTournaments: CompactEngineDataset['tournaments'] = [];
  const observations: CompactEngineObservation[] = [];

  for (const t of sorted) {
    const tMs = Date.parse(t.isoDate);
    const daysBeforeRef = Math.max(0, Math.round((refMs - tMs) / 86400000));
    const tIdx = outTournaments.length;

    const teamLookup = new Map<string, NormalizedTeamEntry>();
    for (const tm of t.teams) {
      teamLookup.set(tm.number, tm);
      if (!tm.exhibition) {
        if (!schoolTeamsSeen.has(tm.programKey)) {
          schoolTeamsSeen.set(tm.programKey, new Set());
        }
        schoolTeamsSeen.get(tm.programKey)!.add(tm.teamKey);
      }
    }

    // Precompute each raw team number's within-tournament official score strictly from THIS tournament
    // so multi-team schools with arbitrary invitational suffixes (e.g. "Green", "Hello Kitty", "Pekka")
    // can be deterministically mapped to Slot 1, Slot 2, ... without future tournament leakage.
    const officialEventsInTourney =
      t.events.filter((e) => options.includeTrials || !e.trial).length || 23;
    const activeTeamCountEst = Math.max(
      2,
      t.teams.filter((tm) => !tm.exhibition).length
    );
    const rawTeamScores = new Map<string, number[]>();
    for (const pl of t.placings) {
      const tm = teamLookup.get(pl.teamNumber);
      if (!tm || tm.exhibition || /\bexhibition\b/i.test(pl.track)) continue;
      if (pl.trial && !options.includeTrials) continue;
      if (pl.status !== 'OK' || pl.place === null) continue;
      if (!rawTeamScores.has(tm.number)) rawTeamScores.set(tm.number, []);
      rawTeamScores.get(tm.number)!.push(pl.place);
    }

    const computeRawTeamScore = (teamNumber: string): number => {
      const list = [...(rawTeamScores.get(teamNumber) || [])];
      const penalty = activeTeamCountEst + 1;
      while (list.length < officialEventsInTourney) {
        list.push(penalty);
      }
      list.sort((a, b) => a - b);
      const keep = Math.max(1, list.length - t.worstPlacingsDropped);
      return list.slice(0, keep).reduce((acc, v) => acc + v, 0);
    };

    // Assign ordinal slots (1, 2, 3, ...) within each school at this tournament
    const slotByTeamNumber = new Map<string, number>();
    const schoolGroups = new Map<string, NormalizedTeamEntry[]>();
    for (const tm of t.teams) {
      if (tm.exhibition) continue;
      if (!schoolGroups.has(tm.programKey)) schoolGroups.set(tm.programKey, []);
      schoolGroups.get(tm.programKey)!.push(tm);
    }

    for (const [programKey, groupTeams] of schoolGroups.entries()) {
      if (groupTeams.length === 1) {
        slotByTeamNumber.set(groupTeams[0].number, 1);
        schoolMaxSlot.set(programKey, Math.max(schoolMaxSlot.get(programKey) || 0, 1));
      } else {
        const tiers = groupTeams.map((tm) => parseExplicitTeamTier(tm.suffix));
        const allDistinctExplicit =
          tiers.every((x) => x !== null) && new Set(tiers).size === groupTeams.length;

        const ordered = [...groupTeams].sort((a, b) => {
          const ta = parseExplicitTeamTier(a.suffix);
          const tb = parseExplicitTeamTier(b.suffix);
          if (allDistinctExplicit) {
            return (ta ?? 99) - (tb ?? 99);
          }
          if (ta !== null && tb !== null && ta !== tb) {
            return ta - tb;
          }
          if (ta !== null && tb === null) return -1;
          if (ta === null && tb !== null) return 1;
          const sa = computeRawTeamScore(a.number);
          const sb = computeRawTeamScore(b.number);
          if (sa !== sb) return sa - sb;
          return a.number.localeCompare(b.number, undefined, { numeric: true });
        });

        ordered.forEach((tm, idx) => {
          const slot = idx + 1;
          slotByTeamNumber.set(tm.number, slot);
          schoolMaxSlot.set(programKey, Math.max(schoolMaxSlot.get(programKey) || 0, slot));
        });
      }
    }

    const getOrCreateCompetitor = (tm: NormalizedTeamEntry): number => {
      const slot = options.mode === 'program' ? 1 : slotByTeamNumber.get(tm.number) || 1;
      const id = options.mode === 'program' ? tm.programKey : `${tm.programKey}::${slot}`;
      const existing = compMap.get(id);
      if (existing !== undefined) {
        const label = tm.suffix || '(Primary)';
        compRawSquads.get(existing)!.add(label);
        return existing;
      }

      let pIdx = programIdMap.get(tm.programKey);
      if (pIdx === undefined) {
        pIdx = programIdMap.size;
        programIdMap.set(tm.programKey, pIdx);
      }

      const displayName =
        options.mode === 'program'
          ? tm.school
          : slot >= 2
            ? `${tm.school} ${slot}`
            : tm.school;

      const idx = competitors.length;
      competitors.push({
        id,
        programKey: tm.programKey,
        slot,
        displayName,
        school: tm.school,
        suffix: options.mode === 'program' ? 'Program' : String(slot),
        rawSquadLabels: [],
        state: tm.state,
        baseState: tm.baseState,
        programIdx: pIdx,
        dqCount: 0,
        nsCount: 0,
        tournamentsAttended: 0,
      });
      compRawSquads.set(idx, new Set([tm.suffix || '(Primary)']));
      compMap.set(id, idx);
      compTournaments.set(idx, new Set());
      return idx;
    };

    // Group valid placings by event to compute clean dense competitive ranks
    const eventBuckets = new Map<
      string,
      { compIdx: number; rawPlace: number; points: number; trial: boolean; squadLabel: string }[]
    >();
    const perCompScoreAcc = new Map<number, number[]>();
    const activeTeamsInTourney = new Set<number>();

    for (const pl of t.placings) {
      const tm = teamLookup.get(pl.teamNumber);
      if (!tm) continue;

      if (tm.exhibition || /\bexhibition\b/i.test(pl.track)) {
        exhibitionRowsExcluded++;
        continue;
      }

      if (pl.trial && !options.includeTrials) {
        trialEventsFilteredCount++;
        continue;
      }

      const compIdx = getOrCreateCompetitor(tm);

      if (pl.status === 'NS') {
        competitors[compIdx].nsCount++;
        nsEntriesSeparated++;
        continue;
      }
      if (pl.status === 'DQ') {
        competitors[compIdx].dqCount++;
        dqEntriesTracked++;
        continue;
      }
      if (pl.status === 'UNKNOWN' || pl.place === null) {
        unknownEntriesSeparated++;
        continue;
      }

      activeTeamsInTourney.add(compIdx);
      compTournaments.get(compIdx)!.add(tIdx);

      if (!eventBuckets.has(pl.eventCanonical)) {
        eventBuckets.set(pl.eventCanonical, []);
      }
      eventBuckets.get(pl.eventCanonical)!.push({
        compIdx,
        rawPlace: pl.place,
        points: pl.points !== null ? pl.points : -1,
        trial: pl.trial,
        squadLabel: tm.suffix || '',
      });
    }

    for (const [evName, rawList] of eventBuckets.entries()) {
      // Keep best finish per competitor ID per event at this tournament (handles superscoring in Program Mode
      // and guards against any duplicate team slots)
      const dedupedMap = new Map<
        number,
        { compIdx: number; rawPlace: number; points: number; trial: boolean; squadLabel: string }
      >();
      for (const item of rawList) {
        const prev = dedupedMap.get(item.compIdx);
        if (!prev || item.rawPlace < prev.rawPlace) {
          dedupedMap.set(item.compIdx, item);
        }
      }
      const list = Array.from(dedupedMap.values()).sort((a, b) => a.rawPlace - b.rawPlace);
      if (list.length < 2) continue;

      let evInfo = eventMap.get(evName);
      if (!evInfo) {
        evInfo = { idx: events.length, trial: list[0].trial };
        eventMap.set(evName, evInfo);
        events.push({ name: evName, trial: list[0].trial });
      }

      // Compute clean dense ranks 1..N (preserving ties!)
      const n = list.length;
      let prevRaw = -1;
      let currentRank = 1;
      for (let i = 0; i < n; i++) {
        if (i > 0 && list[i].rawPlace > prevRaw) {
          currentRank = i + 1;
        }
        prevRaw = list[i].rawPlace;
        observations.push({
          tournamentIdx: tIdx,
          eventIdx: evInfo.idx,
          competitorIdx: list[i].compIdx,
          densePlace: currentRank,
          rawPlace: list[i].rawPlace,
          fieldSize: n,
          points: list[i].points,
          squadLabel: list[i].squadLabel,
        });

        if (!list[i].trial) {
          if (!perCompScoreAcc.has(list[i].compIdx)) {
            perCompScoreAcc.set(list[i].compIdx, []);
          }
          perCompScoreAcc.get(list[i].compIdx)!.push(currentRank);
        }
      }
    }

    // Build actual tournament standings (used for backtesting ground truth & team history)
    const standings: { competitorId: string; actualPlace: number; actualScore: number }[] = [];
    for (const [cIdx, scores] of perCompScoreAcc.entries()) {
      const filled = [...scores];
      const penaltyRank = Math.max(activeTeamsInTourney.size + 1, 2);
      while (filled.length < officialEventsInTourney) {
        filled.push(penaltyRank);
      }
      filled.sort((a, b) => a - b);
      const keepCount = Math.max(1, filled.length - t.worstPlacingsDropped);
      const total = filled.slice(0, keepCount).reduce((acc, v) => acc + v, 0);
      standings.push({
        competitorId: competitors[cIdx].id,
        actualPlace: 0,
        actualScore: total,
      });
    }
    standings.sort((a, b) => a.actualScore - b.actualScore);
    for (let i = 0; i < standings.length; i++) {
      standings[i].actualPlace = i + 1;
    }
    compActualStandingMap.set(t.id, standings);

    outTournaments.push({
      id: t.id,
      title: t.title,
      date: t.isoDate,
      daysBeforeRef,
      state: t.state,
      level: t.level,
      isOnline: t.isOnline,
      worstPlacingsDropped: t.worstPlacingsDropped,
      teamCount: activeTeamsInTourney.size,
    });
  }

  for (let i = 0; i < competitors.length; i++) {
    const c = competitors[i];
    c.tournamentsAttended = compTournaments.get(i)?.size || 0;
    c.rawSquadLabels = Array.from(compRawSquads.get(i) || []);
    const isMulti =
      (schoolMaxSlot.get(c.programKey) || 1) >= 2 ||
      Boolean(options.knownMultiTeamPrograms?.has(c.programKey));
    if (options.mode === 'team') {
      if (isMulti || c.slot >= 2) {
        c.displayName = `${c.school} ${c.slot}`;
        c.suffix = String(c.slot);
      } else {
        c.displayName = c.school;
        c.suffix = '';
      }
    }
  }

  let multiTeamSchoolsCount = 0;
  for (const s of schoolTeamsSeen.values()) {
    if (s.size > 1) multiTeamSchoolsCount++;
  }

  return {
    tournaments: outTournaments,
    events,
    competitors,
    observations,
    actualTournamentStandings: compActualStandingMap,
    audit: {
      exhibitionRowsExcluded,
      nsEntriesSeparated,
      dqEntriesTracked,
      unknownEntriesSeparated,
      trialEventsFilteredCount,
      multiTeamSchoolsCount,
    },
  };
}
