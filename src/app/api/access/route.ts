import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// The public listener answers this path itself with readOnly: true and never forwards it here.
export async function GET() {
  return NextResponse.json({ readOnly: false });
}
