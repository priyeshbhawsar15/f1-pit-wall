export const TELEMETRY_TABLES = ['telemetry_samples', 'motion_samples', 'lap_data_samples', 'car_damage_samples'] as const;

export type TelemetryTable = (typeof TELEMETRY_TABLES)[number];

export interface TelemetryQuery {
  table: TelemetryTable;
  sessionUID: bigint;
  carIndex: number | null;
  from: Date | null;
  to: Date | null;
  limit: number;
}

const MAX_ROWS = 5000;
// Date() alone accepts loose text such as "' OR '1'='1", so check the shape first.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const INT64_MAX = BigInt('9223372036854775807');

function parseInteger(value: string, min: number, max: number): number | null {
  if (!/^\d{1,9}$/.test(value)) return null;
  const parsed = Number(value);
  return parsed >= min && parsed <= max ? parsed : null;
}

function parseTime(value: string | null): Date | null | undefined {
  if (!value) return null;
  if (!ISO_TIME.test(value)) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

/** Turns the query string into typed values. Returns a message when something is not valid. */
export function parseTelemetryQuery(params: URLSearchParams): TelemetryQuery | string {
  const table = TELEMETRY_TABLES.find((name) => name === (params.get('table') || 'telemetry_samples'));
  if (!table) return 'Invalid table';

  const rawUID = params.get('sessionUID');
  if (!rawUID) return 'sessionUID required';
  if (!/^-?\d{1,19}$/.test(rawUID)) return 'sessionUID must be a whole number';
  const sessionUID = BigInt(rawUID);
  if (sessionUID > INT64_MAX || sessionUID < -INT64_MAX - BigInt(1)) return 'sessionUID is out of range';

  const rawCar = params.get('carIndex');
  const carIndex = rawCar === null ? null : parseInteger(rawCar, 0, 255);
  if (rawCar !== null && carIndex === null) return 'carIndex must be a whole number from 0 to 255';

  const from = parseTime(params.get('from'));
  const to = parseTime(params.get('to'));
  if (from === undefined || to === undefined) return 'from and to must be valid dates';

  const limit = parseInteger(params.get('limit') || '500', 1, MAX_ROWS);
  if (limit === null) return `limit must be a whole number from 1 to ${MAX_ROWS}`;

  return { table, sessionUID, carIndex, from, to, limit };
}
