import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import path from 'path';
import { avatarDirectory, detectImageExtension, MAX_AVATAR_BYTES } from '@/lib/avatars';

const FORM_OVERHEAD_BYTES = 16 * 1024;

export async function POST(request: NextRequest) {
  const length = Number(request.headers.get('content-length'));
  if (!length) return NextResponse.json({ error: 'Upload size is missing' }, { status: 411 });
  if (length > MAX_AVATAR_BYTES + FORM_OVERHEAD_BYTES) {
    return NextResponse.json({ error: 'Photo must be 5 MB or smaller' }, { status: 413 });
  }

  const file = await request.formData().then((form) => form.get('file'), () => null);
  if (!(file instanceof File)) return NextResponse.json({ error: 'No file provided' }, { status: 400 });

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.length > MAX_AVATAR_BYTES) {
      return NextResponse.json({ error: 'Photo must be 5 MB or smaller' }, { status: 413 });
    }
    const extension = detectImageExtension(bytes);
    if (!extension) {
      return NextResponse.json({ error: 'Photo must be a JPEG, PNG, WebP or GIF' }, { status: 400 });
    }

    const filename = `${randomUUID()}.${extension}`;
    const directory = avatarDirectory();
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, filename), bytes, { flag: 'wx' });

    return NextResponse.json({ url: `/avatars/${filename}` }, { status: 201 });
  } catch (error: any) {
    console.error('[API] Avatar upload error:', error.message);
    return NextResponse.json({ error: 'Photo could not be saved' }, { status: 500 });
  }
}
