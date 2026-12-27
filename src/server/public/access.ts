// Rules for the public, read-only listener. Anything not listed here is refused.

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const uuid = new RegExp(`^${UUID}$`);
const date = /^\d{4}-\d{2}-\d{2}$/;
const isoTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const int64 = /^-?\d{1,19}$/;

type Params = Record<string, (value: string) => boolean>;

const isUuid = (value: string) => uuid.test(value);
const isDate = (value: string) => date.test(value) && !Number.isNaN(Date.parse(value));

// /api/telemetry is left out on purpose: it builds SQL from its query string.
const API_ROUTES: Array<{ path: RegExp; params: Params; required?: string[] }> = [
  { path: /^\/api\/players$/, params: {} },
  { path: new RegExp(`^/api/players/${UUID}$`), params: {} },
  { path: /^\/api\/players\/h2h$/, params: { a: isUuid, b: isUuid }, required: ['a', 'b'] },
  { path: /^\/api\/players\/track-records$/, params: { profileId: isUuid } },
  { path: /^\/api\/standings$/, params: { seasonId: isUuid, from: isDate, to: isDate } },
  { path: /^\/api\/seasons$/, params: {} },
  { path: new RegExp(`^/api/seasons/${UUID}$`), params: {} },
  { path: /^\/api\/sessions$/, params: {} },
  { path: new RegExp(`^/api/sessions/${UUID}/events$`), params: {} },
  {
    path: /^\/api\/replay$/,
    params: {
      sessionUID: (value) => int64.test(value),
      limitFrames: (value) => /^\d{1,3}$/.test(value) && Number(value) >= 1 && Number(value) <= 400,
      cursor: (value) => isoTime.test(value) && !Number.isNaN(Date.parse(value)),
    },
    required: ['sessionUID', 'limitFrames'],
  },
];

const PAGES = [
  /^\/$/,
  /^\/(players|players\/h2h|standings|seasons|sessions)$/,
  new RegExp(`^/(players|seasons|sessions)/${UUID}$`),
];

const ASSETS = [
  /^\/_next\/static\/[\w\-./[\]%]+\.(js|css|woff2?|map|json|svg|png|ico)$/,
  /^\/avatars\/[\w-]+\.(jpe?g|png|webp|gif)$/,
];

export type PublicTarget =
  | { kind: 'api' | 'page' | 'asset'; url: string }
  | { kind: 'access' }
  | { kind: 'refused'; status: 400 | 404 };

const refuse = (status: 400 | 404): PublicTarget => ({ kind: 'refused', status });

export function resolvePublicTarget(rawUrl: string): PublicTarget {
  if (rawUrl.length > 1024 || !rawUrl.startsWith('/') || rawUrl.startsWith('//')) return refuse(404);
  const split = rawUrl.indexOf('?');
  const path = split < 0 ? rawUrl : rawUrl.slice(0, split);
  const query = split < 0 ? '' : rawUrl.slice(split + 1);
  if (/%2e|%2f|%5c|%00|\\/i.test(path) || path.split('/').includes('..')) return refuse(404);

  if (path === '/api/access') return { kind: 'access' };

  const route = API_ROUTES.find((item) => item.path.test(path));
  if (route) {
    const clean = new URLSearchParams();
    for (const [key, value] of new URLSearchParams(query)) {
      if (!Object.prototype.hasOwnProperty.call(route.params, key) || clean.has(key)) return refuse(400);
      if (!route.params[key](value)) return refuse(400);
      clean.set(key, value);
    }
    if (route.required?.some((key) => !clean.has(key))) return refuse(400);
    clean.sort();
    const text = clean.toString();
    return { kind: 'api', url: text ? `${path}?${text}` : path };
  }

  if (ASSETS.some((item) => item.test(path))) return { kind: 'asset', url: path };
  if (PAGES.some((item) => item.test(path))) {
    return { kind: 'page', url: /^[\w\-.~%=&+:]+$/.test(query) ? `${path}?${query}` : path };
  }
  return refuse(404);
}

const carLabel = (index: unknown) => (typeof index === 'number' ? `Car ${index + 1}` : 'Car');

// Real F1 drivers use ids below 255. The game reports 255 (2025) or 65535 (2026) for network players.
const isGameDriver = (id: unknown) => typeof id === 'number' && id >= 0 && id < 255;

type Json = Record<string, any>;

function publicParticipant(row: Json): Json {
  const clean: Json = {
    id: row.id,
    carIndex: row.carIndex,
    teamId: row.teamId,
    aiControlled: row.aiControlled,
    humanProfileId: row.humanProfileId ?? null,
    name: row.humanProfile?.name ?? (row.aiControlled === true && isGameDriver(row.driverId) ? row.name : carLabel(row.carIndex)),
  };
  if ('humanProfile' in row) clean.humanProfile = sanitizePublicJson(row.humanProfile);
  if ('session' in row) clean.session = sanitizePublicJson(row.session);
  return clean;
}

/** Copies an API response, hiding in-game names that do not belong to a saved player profile. */
export function sanitizePublicJson(value: any): any {
  if (Array.isArray(value)) return value.map(sanitizePublicJson);
  if (value === null || typeof value !== 'object') return value;
  if ('carIndex' in value && 'name' in value) return publicParticipant(value);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizePublicJson(item)]));
}

/** Same rule for live events. Live packets carry no profile, so every human is shown by car number. */
export function sanitizePublicEvent(event: string, data: any): any {
  if (event !== 'participants') return data;
  return {
    sessionUID: data.sessionUID,
    numActive: data.numActive,
    drivers: (Array.isArray(data.drivers) ? data.drivers : []).map((driver: Json) => ({
      i: driver.i,
      name: driver.ai === 1 && isGameDriver(driver.did) ? driver.name : carLabel(driver.i),
      team: driver.team,
      num: driver.num,
      ai: driver.ai,
    })),
  };
}
