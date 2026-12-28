import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { parseTelemetryQuery } from '@/lib/telemetry-query';

export async function GET(request: NextRequest) {
  const query = parseTelemetryQuery(new URL(request.url).searchParams);
  if (typeof query === 'string') return NextResponse.json({ error: query }, { status: 400 });

  try {
    const conditions: Prisma.Sql[] = [Prisma.sql`session_uid = ${query.sessionUID}`];
    if (query.carIndex !== null) conditions.push(Prisma.sql`car_index = ${query.carIndex}`);
    if (query.from) conditions.push(Prisma.sql`time >= ${query.from}`);
    if (query.to) conditions.push(Prisma.sql`time <= ${query.to}`);

    // The table name comes from a fixed list. Every other value is sent as a bound parameter.
    const rows = await prisma.$queryRaw(Prisma.sql`
      SELECT * FROM ${Prisma.raw(query.table)}
      WHERE ${Prisma.join(conditions, ' AND ')}
      ORDER BY time ASC
      LIMIT ${query.limit}
    `);

    return NextResponse.json(rows);
  } catch (error: any) {
    console.error('[API] Telemetry error:', error.message);
    return NextResponse.json({ error: 'Failed to fetch telemetry' }, { status: 500 });
  }
}
