import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import path from 'path';
import { avatarContentType, avatarDirectory } from '@/lib/avatars';

// Next.js only serves files that were in public/ at startup, so uploads need their own route.
export async function GET(_: NextRequest, { params }: { params: { file: string } }) {
  const contentType = avatarContentType(params.file);
  if (!contentType) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  try {
    const bytes = await readFile(path.join(avatarDirectory(), params.file));
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error: any) {
    if (error.code !== 'ENOENT') console.error('[Avatars] Read error:', error.message);
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
}
