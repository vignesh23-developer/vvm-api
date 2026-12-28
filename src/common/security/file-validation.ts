import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'crypto';

interface FileKind {
  mime: string;
  ext: string;
  aliases: string[];
  matches: (b: Buffer) => boolean;
}

const ascii = (b: Buffer, start: number, end: number) =>
  b.subarray(start, end).toString('latin1');

const KINDS: Record<string, FileKind> = {
  jpeg: {
    mime: 'image/jpeg',
    ext: 'jpg',
    aliases: ['jpg', 'jpeg', 'jfif'],
    matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
  },
  png: {
    mime: 'image/png',
    ext: 'png',
    aliases: ['png'],
    matches: (b) => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
  },
  gif: {
    mime: 'image/gif',
    ext: 'gif',
    aliases: ['gif'],
    matches: (b) => ['GIF87a', 'GIF89a'].includes(ascii(b, 0, 6))
  },
  webp: {
    mime: 'image/webp',
    ext: 'webp',
    aliases: ['webp'],
    matches: (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP'
  },
  avif: {
    mime: 'image/avif',
    ext: 'avif',
    aliases: ['avif'],
    matches: (b) =>
      ascii(b, 4, 8) === 'ftyp' && /^(avif|avis)/.test(ascii(b, 8, 12))
  },
  heic: {
    mime: 'image/heic',
    ext: 'heic',
    aliases: ['heic', 'heif'],
    matches: (b) =>
      ascii(b, 4, 8) === 'ftyp' &&
      /^(heic|heix|hevc|hevx|mif1|msf1)/.test(ascii(b, 8, 12))
  },
  pdf: {
    mime: 'application/pdf',
    ext: 'pdf',
    aliases: ['pdf'],
    matches: (b) => ascii(b, 0, 5) === '%PDF-'
  },
  mp4: {
    mime: 'video/mp4',
    ext: 'mp4',
    aliases: ['mp4', 'm4v', 'mov'],
    matches: (b) =>
      ascii(b, 4, 8) === 'ftyp' && !/^(avif|avis|hei|hev|mif|msf)/.test(ascii(b, 8, 12))
  },
  webm: {
    mime: 'video/webm',
    ext: 'webm',
    aliases: ['webm', 'mkv'],
    matches: (b) => b.subarray(0, 4).toString('hex') === '1a45dfa3'
  }
};

export const IMAGE_KINDS = ['jpeg', 'png', 'gif', 'webp'];
// SVG is left out on purpose: it can carry scripts.
export const PROPERTY_MEDIA_KINDS = [
  ...IMAGE_KINDS,
  'avif',
  'heic',
  'pdf',
  'mp4',
  'webm'
];

const MB = 1024 * 1024;
export const IMAGE_MAX_BYTES = 5 * MB;
export const LISTING_IMAGE_MAX_BYTES = 10 * MB;
export const PROPERTY_MEDIA_MAX_BYTES = 50 * MB;

/** Multer options: rejects oversized requests while they are being received. */
export const uploadLimits = (fileSize: number, files: number) => ({
  limits: { fileSize, files }
});

export interface ValidatedFile {
  contentType: string;
  extension: string;
  /** Generated name: nothing supplied by the client ends up in a storage key. */
  safeName: string;
}

/**
 * Checks size, extension, declared MIME type and the actual leading bytes.
 * The returned content type comes from the bytes, never from the client.
 */
export function validateUpload(
  file:
    | {
        originalname?: string;
        mimetype?: string;
        size?: number;
        buffer?: Buffer;
      }
    | undefined,
  allowedKinds: string[],
  maxBytes: number
): ValidatedFile {
  const buffer = file?.buffer;
  if (!file || !Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new BadRequestException('No file uploaded');
  }
  if (buffer.length > maxBytes) {
    throw new BadRequestException(
      `File size exceeds the ${Math.floor(maxBytes / MB)}MB limit`
    );
  }

  const kind = allowedKinds.map((k) => KINDS[k]).find((k) => k.matches(buffer));
  if (!kind) {
    throw new BadRequestException('Invalid file type');
  }

  const name = file.originalname ?? '';
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  const family = kind.mime.split('/')[0];
  // Same family is enough: phones often save a WebP or PNG as ".jpg", and the
  // stored name and type come from the content anyway.
  const familyExtensions = allowedKinds
    .map((k) => KINDS[k])
    .filter((k) => k.mime.split('/')[0] === family)
    .flatMap((k) => k.aliases);
  if (ext && !familyExtensions.includes(ext)) {
    throw new BadRequestException('File extension does not match its content');
  }

  const declared = (file.mimetype ?? '').toLowerCase();
  if (
    declared &&
    declared !== 'application/octet-stream' &&
    declared.split('/')[0] !== family
  ) {
    throw new BadRequestException('File type does not match its content');
  }

  return {
    contentType: kind.mime,
    extension: kind.ext,
    safeName: `${randomUUID()}.${kind.ext}`
  };
}
