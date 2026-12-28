import path from 'path';

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

const CONTENT_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

/** Uploaded photos live outside the app folder so they survive a new container. */
export function avatarDirectory(): string {
  return process.env.AVATAR_DIR || path.join(process.cwd(), 'data', 'avatars');
}

/** Reads the type from the file itself. The name and type sent by the browser are not trusted. */
export function detectImageExtension(bytes: Buffer): string | null {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (['GIF87a', 'GIF89a'].includes(bytes.toString('latin1', 0, 6))) return 'gif';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Returns the content type for a name this app could have created, or null for anything else. */
export function avatarContentType(file: string): string | null {
  const match = /^[0-9a-f-]{36}\.(jpg|png|webp|gif)$/.exec(file);
  return match ? CONTENT_TYPES[match[1]] : null;
}
