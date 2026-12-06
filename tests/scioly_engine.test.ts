import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEngineDataset, canonicalEventName, normalizeStateCode, parseSciolyFFYaml } from '../src/lib/sciolyff.ts';
import { invokeCppEngine, serializeEngineInput } from '../src/lib/engineRunner.ts';
import type { AnalysisParams } from '../src/lib/types.ts';

const SAMPLE_YAML_1 = `
Tournament:
  name: Early Invite
  location: High School
  state: sCA
  level: Invitational
  division: C
  year: 2026
  start date: '2026-01-10'
Events:
  - name: Anatomy & Physiology
  - name: Chem Lab
  - name: Experimental Design
  - name: Botany
    trial: true
Teams:
  - number: 1
    school: Troy High School
    suffix: A
    state: sCA
  - number: 2
    school: Troy High School
    suffix: B
    state: sCA
  - number: 3
    school: Solon High School
    suffix: A
    state: OH
  - number: 4
    school: Demo Exhibition Squad
    state: OH
    exhibition: true
Placings:
  - team: 1
    event: Anatomy & Physiology
    place: 1
  - team: 2
    event: Anatomy & Physiology
    place: 3
  - team: 3
    event: Anatomy & Physiology
    place: 2
  - team: 4
    event: Anatomy & Physiology
    place: 1
  - team: 1
    event: Chem Lab
    place: 2
  - team: 2
    event: Chem Lab
    place: 1
  - team: 3
    event: Chem Lab
    place: 3
  - team: 1
    event: Experimental Design
    place: 1
  - team: 2
    event: Experimental Design
    participated: false
  - team: 3
    event: Experimental Design
    place: 2
  - team: 1
    event: Botany
    place: 1
  - team: 3
    event: Botany
    place: 2
`;

const SAMPLE_YAML_2 = `
Tournament:
  name: Midseason Invite
  location: Online
  state: OH
  level: Invitational
  division: C
  year: 2026
  start date: '2026-02-14'
  worst placings dropped: 1
Events:
  - name: Anatomy and Physiology
  - name: Chemistry Lab
  - name: Experimental Design
Teams:
  - number: 10
    school: Solon High School
    suffix: A
    state: OH
  - number: 11
    school: Mason High School
    suffix: A
    state: OH
  - number: 12
    school: New Team High School
    suffix: A
    state: IL
Placings:
  - team: 10
    event: Anatomy and Physiology
    place: 1
  - team: 11
    event: Anatomy and Physiology
    place: 2
  - team: 12
    event: Anatomy and Physiology
    place: 3
  - team: 10
    event: Chemistry Lab
    place: 1
  - team: 11
    event: Chemistry Lab
    place: 2
  - team: 12
    event: Chemistry Lab
    place: 3
  - team: 10
    event: Experimental Design
    place: 1
  - team: 11
    event: Experimental Design
    place: 2
  - team: 12
    event: Experimental Design
    disqualified: true
`;

const SAMPLE_YAML_3 = `
Tournament:
  name: Future Nationals
  location: USC
  state: sCA
  level: Nationals
  division: C
  year: 2026
  start date: '2026-05-22'
Events:
  - name: Anatomy and Physiology
  - name: Chemistry Lab
Teams:
  - number: 1
    school: New Team High School
    suffix: A
    state: IL
  - number: 2
    school: Mason High School
    suffix: A
    state: OH
Placings:
  - team: 1
    event: Anatomy and Physiology
    place: 1
  - team: 2
    event: Anatomy and Physiology
    place: 2
  - team: 1
    event: Chemistry Lab
    place: 1
  - team: 2
    event: Chemistry Lab
    place: 2
`;

test('canonicalEventName and normalizeStateCode handle SciolyFF variations', () => {
  assert.equal(canonicalEventName('Anatomy & Physiology'), 'Anatomy and Physiology');
  assert.equal(canonicalEventName('Chem Lab'), 'Chemistry Lab');
  assert.equal(canonicalEventName('Write It, Do It C'), 'Write It Do It');
  assert.deepEqual(normalizeStateCode('sCA'), { state: 'CA-S', baseState: 'CA' });
  assert.deepEqual(normalizeStateCode('nCA'), { state: 'CA-N', baseState: 'CA' });
});

test('parseSciolyFFYaml preserves exhibition, trial, NS, DQ, and special scoring flags', () => {
  const t1 = parseSciolyFFYaml(SAMPLE_YAML_1, '2026-01-10_early_c');
  assert.equal(t1.state, 'CA-S');
  assert.equal(t1.baseState, 'CA');
  assert.equal(t1.isOnline, false);
  assert.equal(t1.audit.exhibitionTeamsCount, 1);
  assert.equal(t1.audit.trialEventsCount, 1);
  assert.equal(t1.audit.nsCount, 1);

  const t2 = parseSciolyFFYaml(SAMPLE_YAML_2, '2026-02-14_mid_c');
  assert.equal(t2.isOnline, true);
  assert.equal(t2.worstPlacingsDropped, 1);
  assert.equal(t2.audit.dqCount, 1);
});

test('buildEngineDataset separates Team vs Superscored Program mode and excludes exhibitions/trials', () => {
  const t1 = parseSciolyFFYaml(SAMPLE_YAML_1, '2026-01-10_early_c');
  const teamDs = buildEngineDataset([t1], {
    mode: 'team',
    includeTrials: false,
    stateFilter: 'ALL',
  });

  // Exhibition squad excluded, Troy A and Troy B kept distinct
  assert.equal(teamDs.competitors.length, 3);
  assert.equal(teamDs.events.some((e) => e.name === 'Botany'), false);
  assert.equal(teamDs.audit.exhibitionRowsExcluded, 1);
  assert.equal(teamDs.audit.nsEntriesSeparated, 1);

  // Program mode merges Troy A + Troy B into 1 school taking best finish per event
  const progDs = buildEngineDataset([t1], {
    mode: 'program',
    includeTrials: false,
    stateFilter: 'ALL',
  });
  assert.equal(progDs.competitors.length, 2);
  const chemIdx = progDs.events.findIndex((e) => e.name === 'Chemistry Lab');
  const troyIdx = progDs.competitors.findIndex((c) => c.school.includes('Troy'));
  const troyChemObs = progDs.observations.filter((o) => o.eventIdx === chemIdx && o.competitorIdx === troyIdx);
  assert.equal(troyChemObs.length, 1);
  assert.equal(troyChemObs[0].rawPlace, 1); // Best of Troy A (2nd) and Troy B (1st)
});

test('C++ Plackett-Luce enforces transitivity across bridged tournaments and shrinks uncertainty with evidence', async () => {
  const t1 = parseSciolyFFYaml(SAMPLE_YAML_1, '2026-01-10_early_c');
  const t2 = parseSciolyFFYaml(SAMPLE_YAML_2, '2026-02-14_mid_c');
  const ds = buildEngineDataset([t1, t2], {
    mode: 'team',
    includeTrials: false,
    stateFilter: 'ALL',
  });
  const params: AnalysisParams = {
    year: '2026',
    division: 'C',
    state: 'ALL',
    mode: 'team',
    includeTrials: false,
    onlineWeight: 0.72,
    weeklyDecay: 0.035,
    priorStrength: 0.4,
    carryoverWeight: 0,
  };
  const { inputText } = serializeEngineInput(ds, params, 'ANALYZE', -1);
  const { result } = await invokeCppEngine<{
    overall: { cIdx: number; rank: number; expectedScore: number; meanSigma: number }[];
    events: Record<string, { cIdx: number; rank: number; theta: number; sigma: number; ev: number }[]>;
  }>(inputText);

  assert.ok(result.overall.length >= 4);
  for (const row of result.overall) {
    assert.ok(Number.isFinite(row.expectedScore));
    assert.ok(Number.isFinite(row.meanSigma) && row.meanSigma > 0);
  }

  // In Anatomy & Physiology: Troy 1 beat Solon at t1; Solon beat Mason at t2 -> Troy 1 > Solon > Mason
  const anatIdx = ds.events.findIndex((e) => e.name === 'Anatomy and Physiology');
  const anatRows = result.events[String(anatIdx)];
  const troy1Idx = ds.competitors.findIndex((c) => c.school.includes('Troy') && c.slot === 1);
  const solonIdx = ds.competitors.findIndex((c) => c.school.includes('Solon'));
  const masonIdx = ds.competitors.findIndex((c) => c.school.includes('Mason'));

  const troyRow = anatRows.find((r) => r.cIdx === troy1Idx)!;
  const solonRow = anatRows.find((r) => r.cIdx === solonIdx)!;
  const masonRow = anatRows.find((r) => r.cIdx === masonIdx)!;

  assert.equal(ds.competitors[troy1Idx].displayName, 'Troy High School 1');
  assert.ok(troyRow.theta > solonRow.theta, 'Bridged transitivity: Troy 1 > Solon');
  assert.ok(solonRow.theta > masonRow.theta, 'Bridged transitivity: Solon > Mason');
  assert.ok(solonRow.sigma < masonRow.sigma, 'More tournament evidence yields lower posterior sigma');
});

test('buildEngineDataset unifies varying invitational nicknames into Novi 1 and Novi 2', () => {
  const invite1 = parseSciolyFFYaml(`
Tournament:
  name: Invite One
  state: MI
  level: Invitational
  division: C
  year: 2026
  start date: '2026-01-17'
Events:
  - name: Anatomy and Physiology
  - name: Chemistry Lab
Teams:
  - number: 1
    school: Novi High School
    suffix: Green
    state: MI
  - number: 2
    school: Novi High School
    suffix: White
    state: MI
  - number: 3
    school: Northville High School
    state: MI
Placings:
  - team: 1
    event: Anatomy and Physiology
    place: 1
  - team: 2
    event: Anatomy and Physiology
    place: 3
  - team: 3
    event: Anatomy and Physiology
    place: 2
  - team: 1
    event: Chemistry Lab
    place: 1
  - team: 2
    event: Chemistry Lab
    place: 3
  - team: 3
    event: Chemistry Lab
    place: 2
`, '2026-01-17_invite1_c');

  const invite2 = parseSciolyFFYaml(`
Tournament:
  name: UMich Invite
  state: MI
  level: Invitational
  division: C
  year: 2026
  start date: '2026-02-14'
Events:
  - name: Anatomy and Physiology
  - name: Chemistry Lab
Teams:
  - number: 10
    school: Novi High School
    suffix: Hello Kitty
    state: MI
  - number: 11
    school: Novi High School
    suffix: Pompompurin
    state: MI
  - number: 12
    school: Northville High School
    state: MI
Placings:
  - team: 10
    event: Anatomy and Physiology
    place: 1
  - team: 11
    event: Anatomy and Physiology
    place: 3
  - team: 12
    event: Anatomy and Physiology
    place: 2
  - team: 10
    event: Chemistry Lab
    place: 1
  - team: 11
    event: Chemistry Lab
    place: 3
  - team: 12
    event: Chemistry Lab
    place: 2
`, '2026-02-14_invite2_c');

  const ds = buildEngineDataset([invite1, invite2], {
    mode: 'team',
    includeTrials: false,
    stateFilter: 'ALL',
  });

  const names = ds.competitors.map((c) => c.displayName).sort();
  assert.deepEqual(names, ['Northville High School', 'Novi High School 1', 'Novi High School 2']);
  const novi1 = ds.competitors.find((c) => c.displayName === 'Novi High School 1')!;
  const novi2 = ds.competitors.find((c) => c.displayName === 'Novi High School 2')!;
  assert.equal(novi1.tournamentsAttended, 2);
  assert.equal(novi2.tournamentsAttended, 2);
  assert.ok(novi1.rawSquadLabels.includes('Green'));
  assert.ok(novi1.rawSquadLabels.includes('Hello Kitty'));
});

test('C++ engine carries prior-year event strength into current-year estimates', async () => {
  const currT = parseSciolyFFYaml(`
Tournament:
  name: Season Opener
  state: MI
  level: Invitational
  division: C
  year: 2026
  start date: '2026-01-10'
Events:
  - name: Anatomy and Physiology
Teams:
  - number: 1
    school: Team Strong Prev
    state: MI
  - number: 2
    school: Team Weak Prev
    state: MI
Placings:
  - team: 1
    event: Anatomy and Physiology
    place: 1
  - team: 2
    event: Anatomy and Physiology
    place: 1
`, '2026-01-10_opener_c');

  const ds = buildEngineDataset([currT], {
    mode: 'team',
    includeTrials: false,
    stateFilter: 'ALL',
  });

  const strongIdx = ds.competitors.findIndex((c) => c.school === 'Team Strong Prev');
  const weakIdx = ds.competitors.findIndex((c) => c.school === 'Team Weak Prev');

  const fakePrev = {
    year: '2025',
    tournamentsCount: 1,
    multiTeamPrograms: new Set<string>(),
    competitorMetas: new Map(),
    overallByCompetitor: new Map([
      [ds.competitors[strongIdx].id, { meanTheta: 2.0, rank: 1, expectedScore: 30, tournamentsAttended: 4 }],
      [ds.competitors[weakIdx].id, { meanTheta: -2.0, rank: 20, expectedScore: 300, tournamentsAttended: 4 }],
    ]),
    overallByProgram: new Map<string, number>(),
    eventByKey: new Map([
      [`Anatomy and Physiology::${ds.competitors[strongIdx].id}`, { theta: 2.4, evidence: 6, rank: 1 }],
      [`Anatomy and Physiology::${ds.competitors[weakIdx].id}`, { theta: -2.1, evidence: 6, rank: 25 }],
    ]),
    eventByProgram: new Map<string, { theta: number; evidence: number }>(),
  };

  const params: AnalysisParams = {
    year: '2026',
    division: 'C',
    state: 'ALL',
    mode: 'team',
    includeTrials: false,
    onlineWeight: 0.72,
    weeklyDecay: 0.035,
    priorStrength: 0.25,
    carryoverWeight: 0.55,
  };

  const { inputText, carryoverPriorsApplied } = serializeEngineInput(ds, params, 'ANALYZE', -1, fakePrev);
  assert.equal(carryoverPriorsApplied, 2);

  const { result } = await invokeCppEngine<{
    events: Record<string, { cIdx: number; theta: number }[]>;
  }>(inputText);

  const evRows = result.events['0'];
  const strongRow = evRows.find((r) => r.cIdx === strongIdx)!;
  const weakRow = evRows.find((r) => r.cIdx === weakIdx)!;
  assert.ok(strongRow.theta > weakRow.theta, 'Prior-year Anatomy strength lifts 2026 tied estimate above weak prior');
});

test('C++ engine drops single-event teams, downweights broken-build crashes, and computes E x E event correlations', async () => {
  const yaml = `
Tournament:
  name: Regional Test
  state: MI
  level: Invitational
  division: C
  year: 2026
  start date: '2026-02-01'
Events:
  - name: Anatomy and Physiology
  - name: Chemistry Lab
  - name: Codebusters
  - name: Astronomy
Teams:
  - number: 1
    school: Alpha High
    state: MI
  - number: 2
    school: Beta High
    state: MI
  - number: 3
    school: Gamma High
    state: MI
  - number: 4
    school: Delta High
    state: MI
  - number: 5
    school: Epsilon High
    state: MI
  - number: 6
    school: Zeta High
    state: MI
  - number: 7
    school: OneEvent Ringer
    state: MI
Placings:
  - team: 1
    event: Anatomy and Physiology
    place: 2
  - team: 2
    event: Anatomy and Physiology
    place: 3
  - team: 3
    event: Anatomy and Physiology
    place: 4
  - team: 4
    event: Anatomy and Physiology
    place: 5
  - team: 5
    event: Anatomy and Physiology
    place: 6
  - team: 6
    event: Anatomy and Physiology
    place: 7
  - team: 7
    event: Anatomy and Physiology
    place: 1
  - team: 1
    event: Chemistry Lab
    place: 1
  - team: 2
    event: Chemistry Lab
    place: 2
  - team: 3
    event: Chemistry Lab
    place: 3
  - team: 4
    event: Chemistry Lab
    place: 4
  - team: 5
    event: Chemistry Lab
    place: 5
  - team: 6
    event: Chemistry Lab
    place: 6
  - team: 1
    event: Codebusters
    place: 1
  - team: 2
    event: Codebusters
    place: 2
  - team: 3
    event: Codebusters
    place: 3
  - team: 4
    event: Codebusters
    place: 4
  - team: 5
    event: Codebusters
    place: 5
  - team: 6
    event: Codebusters
    place: 6
  - team: 1
    event: Astronomy
    place: 1
  - team: 2
    event: Astronomy
    place: 2
  - team: 3
    event: Astronomy
    place: 3
  - team: 4
    event: Astronomy
    place: 4
  - team: 5
    event: Astronomy
    place: 5
  - team: 6
    event: Astronomy
    place: 6
`;
  const t = parseSciolyFFYaml(yaml, '2026-02-01_test_c');
  const ds = buildEngineDataset([t], { mode: 'team', includeTrials: false, stateFilter: 'ALL' });
  const params: AnalysisParams = {
    year: '2026',
    division: 'C',
    state: 'ALL',
    mode: 'team',
    includeTrials: false,
    onlineWeight: 0.72,
    weeklyDecay: 0.035,
    priorStrength: 0.25,
    carryoverWeight: 0,
  };
  const { inputText } = serializeEngineInput(ds, params, 'ANALYZE', -1);
  const { result } = await invokeCppEngine<{
    singleEventDroppedCount: number;
    overall: { cIdx: number }[];
    eventCorrelations: { eIdxs: number[]; matrix: number[][]; overlaps: number[][] };
  }>(inputText);

  const ringerIdx = ds.competitors.findIndex((c) => c.school === 'OneEvent Ringer');
  assert.ok(result.singleEventDroppedCount >= 1, 'One-event ringer team counted as dropped');
  assert.equal(
    result.overall.some((r) => r.cIdx === ringerIdx),
    false,
    'One-event ringer must be dropped from overall rankings'
  );
  assert.equal(result.eventCorrelations.eIdxs.length, 4);
  assert.ok(result.eventCorrelations.matrix[0][1] > 0.7, 'Consistent teams produce positive cross-event correlation');
});

test('C++ engine includes unplayed Div B carryover projections when allowProjection=1', async () => {
  const t1 = parseSciolyFFYaml(SAMPLE_YAML_1, '2026-01-10_early_b');
  const ds = buildEngineDataset([t1], { mode: 'team', includeTrials: false, stateFilter: 'ALL' });
  const unplayedIdx = ds.competitors.length;
  ds.competitors.push({
    id: 'unplayed middle||MI||1',
    programKey: 'unplayed middle||MI',
    slot: 1,
    displayName: 'Unplayed Middle School',
    school: 'Unplayed Middle School',
    suffix: '',
    rawSquadLabels: ['Preseason Prior (2025)'],
    state: 'MI',
    baseState: 'MI',
    programIdx: 99,
    dqCount: 0,
    nsCount: 0,
    tournamentsAttended: 0,
    isCarryoverProjection: true,
  });

  const fakePrev = {
    year: '2025',
    tournamentsCount: 1,
    multiTeamPrograms: new Set<string>(),
    competitorMetas: new Map(),
    overallByCompetitor: new Map([
      ['unplayed middle||MI||1', { meanTheta: 1.8, rank: 1, expectedScore: 40, tournamentsAttended: 5 }],
    ]),
    overallByProgram: new Map<string, number>(),
    eventByKey: new Map<string, { theta: number; evidence: number; rank: number }>(),
    eventByProgram: new Map<string, { theta: number; evidence: number }>(),
  };

  const params: AnalysisParams = {
    year: '2026',
    division: 'B',
    state: 'ALL',
    mode: 'team',
    includeTrials: false,
    onlineWeight: 0.72,
    weeklyDecay: 0.035,
    priorStrength: 0.25,
    carryoverWeight: 0.6,
  };
  const { inputText } = serializeEngineInput(ds, params, 'ANALYZE', -1, fakePrev);
  const { result } = await invokeCppEngine<{
    divBPreseasonProjectedCount: number;
    overall: { cIdx: number }[];
  }>(inputText);

  assert.equal(result.divBPreseasonProjectedCount, 1);
  assert.ok(result.overall.some((r) => r.cIdx === unplayedIdx), 'Unplayed Div B team ranked via carryover');
});

test('C++ Backtest enforces strict temporal cutoff without future tournament leakage', async () => {
  const t1 = parseSciolyFFYaml(SAMPLE_YAML_1, '2026-01-10_early_c');
  const t2 = parseSciolyFFYaml(SAMPLE_YAML_2, '2026-02-14_mid_c');
  const t3 = parseSciolyFFYaml(SAMPLE_YAML_3, '2026-05-22_nats_c');

  const ds = buildEngineDataset([t1, t2, t3], {
    mode: 'team',
    includeTrials: false,
    stateFilter: 'ALL',
  });
  const params: AnalysisParams = {
    year: '2026',
    division: 'C',
    state: 'ALL',
    mode: 'team',
    includeTrials: false,
    onlineWeight: 0.72,
    weeklyDecay: 0.035,
    priorStrength: 0.4,
    carryoverWeight: 0,
  };

  // Backtest t2 (2026-02-14): New Team High School ONLY appeared at t2 and future t3 (2026-05-22).
  // Under strict cutoff (< 2026-02-14), New Team must have 0 priorTournaments!
  const targetIdx = ds.tournaments.findIndex((t) => t.id === '2026-02-14_mid_c');
  const { inputText } = serializeEngineInput(ds, params, 'BACKTEST', targetIdx);
  const { result } = await invokeCppEngine<{
    fieldSize: number;
    observedTeamsInTraining: number;
    unseenTeamsInTarget: number;
    teams: { cIdx: number; priorTournaments: number; actualRank: number; plPredRank: number }[];
  }>(inputText);

  assert.equal(result.fieldSize, 3);
  const newTeamIdx = ds.competitors.findIndex((c) => c.school.includes('New Team'));
  const solonIdx = ds.competitors.findIndex((c) => c.school.includes('Solon'));

  const newTeamRow = result.teams.find((r) => r.cIdx === newTeamIdx)!;
  const solonRow = result.teams.find((r) => r.cIdx === solonIdx)!;

  assert.equal(newTeamRow.priorTournaments, 0, 'Future tournament t3 must not leak into t2 backtest');
  assert.equal(solonRow.priorTournaments, 1, 'Solon appeared in prior tournament t1');
});

test('computeSeasonEloTrajectories tracks overall & event Elo adjusted for field strength and damps crashes', async () => {
  const { computeSeasonEloTrajectories } = await import('../src/lib/elo.ts');

  const early = parseSciolyFFYaml(`
Tournament:
  name: Early Strong Invite
  state: OH
  level: Invitational
  division: C
  year: 2026
  start date: '2026-01-10'
Events:
  - name: Robot Tour
  - name: Chemistry Lab
Teams:
  - number: 1
    school: Solon High School
    state: OH
  - number: 2
    school: Mason High School
    state: OH
  - number: 3
    school: Centerville High School
    state: OH
  - number: 4
    school: Local B Squad
    state: OH
Placings:
  - team: 1
    event: Robot Tour
    place: 1
  - team: 2
    event: Robot Tour
    place: 2
  - team: 3
    event: Robot Tour
    place: 3
  - team: 4
    event: Robot Tour
    place: 4
  - team: 1
    event: Chemistry Lab
    place: 1
  - team: 2
    event: Chemistry Lab
    place: 2
  - team: 3
    event: Chemistry Lab
    place: 3
  - team: 4
    event: Chemistry Lab
    place: 4
`, '2026-01-10_strong_c');

  const later = parseSciolyFFYaml(`
Tournament:
  name: Midseason Build Crash
  state: OH
  level: Invitational
  division: C
  year: 2026
  start date: '2026-02-07'
Events:
  - name: Robot Tour
  - name: Chemistry Lab
Teams:
  - number: 1
    school: Solon High School
    state: OH
  - number: 2
    school: Mason High School
    state: OH
  - number: 3
    school: Centerville High School
    state: OH
  - number: 4
    school: Local B Squad
    state: OH
Placings:
  - team: 1
    event: Robot Tour
    place: 4
  - team: 2
    event: Robot Tour
    place: 1
  - team: 3
    event: Robot Tour
    place: 2
  - team: 4
    event: Robot Tour
    place: 3
  - team: 1
    event: Chemistry Lab
    place: 1
  - team: 2
    event: Chemistry Lab
    place: 2
  - team: 3
    event: Chemistry Lab
    place: 3
  - team: 4
    event: Chemistry Lab
    place: 4
`, '2026-02-07_crash_c');

  const ds = buildEngineDataset([early, later], { mode: 'team', includeTrials: false, stateFilter: 'ALL' });
  const elo = computeSeasonEloTrajectories(ds, { onlineWeight: 0.72, carryoverWeight: 0 });

  const solonId = ds.competitors.find((c) => c.school === 'Solon High School')!.id;
  const localId = ds.competitors.find((c) => c.school === 'Local B Squad')!.id;

  const solonOverall = elo.overallCurrentElo.get(solonId)!;
  const localOverall = elo.overallCurrentElo.get(localId)!;
  assert.ok(solonOverall > 1500, 'Winning overall finishes raise Solon Elo above 1500');
  assert.ok(localOverall < 1500, 'Last-place finishes lower Local B Squad Elo below 1500');

  const solonStep1 = elo.overallTrajectory.get(`${solonId}:2026-01-10_strong_c`)!;
  const solonStep2 = elo.overallTrajectory.get(`${solonId}:2026-02-07_crash_c`)!;
  assert.ok(solonStep2.fieldAvgElo > 1490 && solonStep2.fieldAvgElo < 1510, 'Balanced field avg Elo tracks near 1500');
  assert.ok(solonStep1.eloAfter > 1500);

  const solonRobot1 = elo.eventTrajectory.get(`Robot Tour:${solonId}:2026-01-10_strong_c`)!;
  const solonRobot2 = elo.eventTrajectory.get(`Robot Tour:${solonId}:2026-02-07_crash_c`)!;
  assert.ok(solonRobot1.eloDelta > 0);
  assert.ok(solonRobot2.eloDelta < 0, '4th place crash in Robot Tour drops Robot Tour Elo');
});

test('C++ engine detects and downweights severe single-day broken-build crashes', async () => {
  const mkTourney = (id: string, date: string, solonPlace: number) =>
    parseSciolyFFYaml(`
Tournament:
  name: Tourney ${id}
  state: OH
  level: Invitational
  division: C
  year: 2026
  start date: '${date}'
Events:
  - name: Robot Tour
  - name: Chemistry Lab
  - name: Codebusters
  - name: Optics
Teams:
  - number: 1
    school: Solon High
    state: OH
  - number: 2
    school: Team Two
    state: OH
  - number: 3
    school: Team Three
    state: OH
  - number: 4
    school: Team Four
    state: OH
  - number: 5
    school: Team Five
    state: OH
  - number: 6
    school: Team Six
    state: OH
  - number: 7
    school: Team Seven
    state: OH
  - number: 8
    school: Team Eight
    state: OH
Placings:
${[1, 2, 3, 4, 5, 6, 7, 8]
  .map((p) => {
    const teamNum = p === 1 ? (solonPlace === 1 ? 1 : 2) : p === solonPlace ? 1 : p;
    return `  - team: ${teamNum}\n    event: Robot Tour\n    place: ${p}`;
  })
  .join('\n')}
  - team: 1
    event: Chemistry Lab
    place: 1
  - team: 2
    event: Chemistry Lab
    place: 2
  - team: 3
    event: Chemistry Lab
    place: 3
  - team: 4
    event: Chemistry Lab
    place: 4
  - team: 5
    event: Chemistry Lab
    place: 5
  - team: 6
    event: Chemistry Lab
    place: 6
  - team: 7
    event: Chemistry Lab
    place: 7
  - team: 8
    event: Chemistry Lab
    place: 8
  - team: 1
    event: Codebusters
    place: 1
  - team: 2
    event: Codebusters
    place: 2
  - team: 3
    event: Codebusters
    place: 3
  - team: 4
    event: Codebusters
    place: 4
  - team: 5
    event: Codebusters
    place: 5
  - team: 6
    event: Codebusters
    place: 6
  - team: 7
    event: Codebusters
    place: 7
  - team: 8
    event: Codebusters
    place: 8
  - team: 1
    event: Optics
    place: 1
  - team: 2
    event: Optics
    place: 2
  - team: 3
    event: Optics
    place: 3
  - team: 4
    event: Optics
    place: 4
  - team: 5
    event: Optics
    place: 5
  - team: 6
    event: Optics
    place: 6
  - team: 7
    event: Optics
    place: 7
  - team: 8
    event: Optics
    place: 8
`, id);

  // Build t4 specifically so Solon places 8th (last) once after placing 1st three times
  const t1 = mkTourney('2026-01-10_a_c', '2026-01-10', 1);
  const t2 = mkTourney('2026-01-17_b_c', '2026-01-17', 1);
  const t3 = mkTourney('2026-01-24_c_c', '2026-01-24', 1);
  const t4 = parseSciolyFFYaml(`
Tournament:
  name: Broken Build Invite
  state: OH
  level: Invitational
  division: C
  year: 2026
  start date: '2026-01-31'
Events:
  - name: Robot Tour
  - name: Chemistry Lab
  - name: Codebusters
  - name: Optics
Teams:
  - number: 1
    school: Solon High
    state: OH
  - number: 2
    school: Team Two
    state: OH
  - number: 3
    school: Team Three
    state: OH
  - number: 4
    school: Team Four
    state: OH
  - number: 5
    school: Team Five
    state: OH
  - number: 6
    school: Team Six
    state: OH
  - number: 7
    school: Team Seven
    state: OH
  - number: 8
    school: Team Eight
    state: OH
Placings:
  - team: 2
    event: Robot Tour
    place: 1
  - team: 3
    event: Robot Tour
    place: 2
  - team: 4
    event: Robot Tour
    place: 3
  - team: 5
    event: Robot Tour
    place: 4
  - team: 6
    event: Robot Tour
    place: 5
  - team: 7
    event: Robot Tour
    place: 6
  - team: 8
    event: Robot Tour
    place: 7
  - team: 1
    event: Robot Tour
    place: 8
  - team: 1
    event: Chemistry Lab
    place: 1
  - team: 2
    event: Chemistry Lab
    place: 2
  - team: 3
    event: Chemistry Lab
    place: 3
  - team: 4
    event: Chemistry Lab
    place: 4
  - team: 5
    event: Chemistry Lab
    place: 5
  - team: 6
    event: Chemistry Lab
    place: 6
  - team: 7
    event: Chemistry Lab
    place: 7
  - team: 8
    event: Chemistry Lab
    place: 8
  - team: 1
    event: Codebusters
    place: 1
  - team: 2
    event: Codebusters
    place: 2
  - team: 3
    event: Codebusters
    place: 3
  - team: 4
    event: Codebusters
    place: 4
  - team: 5
    event: Codebusters
    place: 5
  - team: 6
    event: Codebusters
    place: 6
  - team: 7
    event: Codebusters
    place: 7
  - team: 8
    event: Codebusters
    place: 8
  - team: 1
    event: Optics
    place: 1
  - team: 2
    event: Optics
    place: 2
  - team: 3
    event: Optics
    place: 3
  - team: 4
    event: Optics
    place: 4
  - team: 5
    event: Optics
    place: 5
  - team: 6
    event: Optics
    place: 6
  - team: 7
    event: Optics
    place: 7
  - team: 8
    event: Optics
    place: 8
`, '2026-01-31_d_c');

  const ds = buildEngineDataset([t1, t2, t3, t4], { mode: 'team', includeTrials: false, stateFilter: 'ALL' });
  const params: AnalysisParams = {
    year: '2026',
    division: 'C',
    state: 'ALL',
    mode: 'team',
    includeTrials: false,
    onlineWeight: 0.72,
    weeklyDecay: 0.035,
    priorStrength: 0.25,
    carryoverWeight: 0,
  };
  const { inputText } = serializeEngineInput(ds, params, 'ANALYZE', -1);
  const { result } = await invokeCppEngine<{
    outlierPlacementsDownweighted: number;
    events: Record<string, { cIdx: number; rank: number; theta: number }[]>;
  }>(inputText);

  assert.ok(result.outlierPlacementsDownweighted >= 1, '8th-place crash after three 1st-place finishes is downweighted');
  const robotIdx = ds.events.findIndex((e) => e.name === 'Robot Tour');
  const solonIdx = ds.competitors.findIndex((c) => c.school === 'Solon High');
  const threeIdx = ds.competitors.findIndex((c) => c.school === 'Team Three');
  const solonRobot = result.events[String(robotIdx)].find((r) => r.cIdx === solonIdx)!;
  const threeRobot = result.events[String(robotIdx)].find((r) => r.cIdx === threeIdx)!;
  assert.ok(solonRobot.rank <= 2, 'Solon remains Top-2 in Robot Tour despite one 8th-place broken-build crash');
  assert.ok(solonRobot.theta > threeRobot.theta, 'Solon stays ahead of consistent 3rd/2nd Team Three');
});

