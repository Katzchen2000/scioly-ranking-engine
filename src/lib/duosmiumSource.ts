import fs from 'node:fs';
import path from 'node:path';
import { parseCatalogEntry, parseSciolyFFYaml } from './sciolyff.ts';
import type { Division, DuosmiumCatalogEntry, NormalizedTournament } from './types.ts';

const CACHE_ROOT = path.resolve(process.cwd(), '.cache', 'duosmium');
const CATALOG_CACHE_PATH = path.resolve(CACHE_ROOT, 'tournaments.json');
const YAML_CACHE_DIR = path.resolve(CACHE_ROOT, 'yaml');
const SEASON_CACHE_DIR = path.resolve(CACHE_ROOT, 'seasons');

const DUOSMIUM_CATALOG_URL = 'https://www.duosmium.org/results/tournaments.json';
const RAW_YAML_BASE = 'https://raw.githubusercontent.com/Duosmium/duosmium/main/data/results';
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;

const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;

let memoryCatalog: { fetchedAt: number; entries: DuosmiumCatalogEntry[] } | null = null;
const memorySeasons = new Map<string, NormalizedTournament[]>();

function assertSafeChildPath(baseDir: string, childName: string): string {
  const resolved = path.resolve(baseDir, childName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error(`Invalid cache path: ${childName}`);
  }
  return resolved;
}

export async function getDuosmiumCatalog(forceRefresh = false): Promise<DuosmiumCatalogEntry[]> {
  if (!forceRefresh && memoryCatalog && Date.now() - memoryCatalog.fetchedAt < CATALOG_TTL_MS) {
    return memoryCatalog.entries;
  }

  await fs.promises.mkdir(CACHE_ROOT, { recursive: true });

  if (!forceRefresh && fs.existsSync(CATALOG_CACHE_PATH)) {
    try {
      const stat = await fs.promises.stat(CATALOG_CACHE_PATH);
      if (Date.now() - stat.mtimeMs < CATALOG_TTL_MS) {
        const raw = JSON.parse(await fs.promises.readFile(CATALOG_CACHE_PATH, 'utf8'));
        const entries = (Array.isArray(raw) ? raw : [])
          .map((x) => parseCatalogEntry(x as Record<string, unknown>))
          .filter((x): x is DuosmiumCatalogEntry => x !== null);
        if (entries.length > 0) {
          memoryCatalog = { fetchedAt: stat.mtimeMs, entries };
          return entries;
        }
      }
    } catch {
      // fall through to live fetch
    }
  }

  try {
    const res = await fetch(DUOSMIUM_CATALOG_URL, {
      headers: { 'User-Agent': 'SciolyAnalyticsEngine/1.0' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(`Duosmium catalog fetch failed (${res.status})`);
    }
    const raw = (await res.json()) as unknown[];
    const entries = raw
      .map((x) => parseCatalogEntry(x as Record<string, unknown>))
      .filter((x): x is DuosmiumCatalogEntry => x !== null);

    await fs.promises.writeFile(CATALOG_CACHE_PATH, JSON.stringify(raw), 'utf8');
    memoryCatalog = { fetchedAt: Date.now(), entries };
    return entries;
  } catch (err) {
    // Fall back to stale disk cache if available
    if (fs.existsSync(CATALOG_CACHE_PATH)) {
      const raw = JSON.parse(await fs.promises.readFile(CATALOG_CACHE_PATH, 'utf8')) as unknown[];
      const entries = raw
        .map((x) => parseCatalogEntry(x as Record<string, unknown>))
        .filter((x): x is DuosmiumCatalogEntry => x !== null);
      memoryCatalog = { fetchedAt: Date.now(), entries };
      return entries;
    }
    throw err;
  }
}

async function fetchOrLoadYaml(filename: string): Promise<string | null> {
  if (!SAFE_FILENAME_RE.test(filename)) {
    throw new Error(`Invalid tournament filename: ${filename}`);
  }
  await fs.promises.mkdir(YAML_CACHE_DIR, { recursive: true });
  const localPath = assertSafeChildPath(YAML_CACHE_DIR, `${filename}.yaml`);

  if (fs.existsSync(localPath)) {
    return fs.promises.readFile(localPath, 'utf8');
  }

  const url = `${RAW_YAML_BASE}/${encodeURIComponent(filename)}.yaml`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SciolyAnalyticsEngine/1.0' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      return null;
    }
    const text = await res.text();
    await fs.promises.writeFile(localPath, text, 'utf8');
    return text;
  } catch {
    return null;
  }
}

export async function getSeasonTournaments(
  year: string,
  division: Division,
  forceRefresh = false
): Promise<NormalizedTournament[]> {
  if (!/^\d{4}$/.test(year)) {
    throw new Error(`Invalid year: ${year}`);
  }
  if (division !== 'A' && division !== 'B' && division !== 'C') {
    throw new Error(`Invalid division: ${division}`);
  }

  const key = `${year}_${division}`;
  if (!forceRefresh && memorySeasons.has(key)) {
    return memorySeasons.get(key)!;
  }

  await fs.promises.mkdir(SEASON_CACHE_DIR, { recursive: true });
  const seasonFile = assertSafeChildPath(SEASON_CACHE_DIR, `${key}.json`);

  if (!forceRefresh && fs.existsSync(seasonFile)) {
    try {
      const parsed = JSON.parse(await fs.promises.readFile(seasonFile, 'utf8')) as NormalizedTournament[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        memorySeasons.set(key, parsed);
        return parsed;
      }
    } catch {
      // re-fetch below
    }
  }

  const catalog = await getDuosmiumCatalog(forceRefresh);
  const matching = catalog.filter((t) => t.year === year && t.division === division && !t.preliminary);

  // Bounded concurrency YAML download & parse
  const CONCURRENCY = 18;
  const results: NormalizedTournament[] = [];
  let cursor = 0;

  async function worker() {
    while (cursor < matching.length) {
      const idx = cursor++;
      const entry = matching[idx];
      const yamlText = await fetchOrLoadYaml(entry.filename);
      if (!yamlText) continue;
      try {
        const parsed = parseSciolyFFYaml(yamlText, entry.filename);
        if (parsed.teams.length >= 2 && parsed.placings.length > 0) {
          results.push(parsed);
        }
      } catch {
        // Skip malformed external YAML gracefully
      }
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, matching.length)) }, () => worker());
  await Promise.all(workers);

  results.sort((a, b) => a.isoDate.localeCompare(b.isoDate));
  if (results.length > 0) {
    await fs.promises.writeFile(seasonFile, JSON.stringify(results), 'utf8');
  }
  memorySeasons.set(key, results);
  return results;
}
