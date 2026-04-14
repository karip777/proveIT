const CONTAINER_TYPES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'udta']);

interface Atom {
  type: string;
  dataStart: number;
  dataEnd: number;
}

function readAtom(buffer: Buffer, offset: number, end: number): Atom | null {
  if (offset + 8 > end) return null;

  const size32 = buffer.readUInt32BE(offset);
  const type = buffer.toString('ascii', offset + 4, offset + 8);

  let headerSize = 8;
  let size = size32;

  if (size32 === 1) {
    if (offset + 16 > end) return null;
    const size64 = Number(buffer.readBigUInt64BE(offset + 8));
    if (!Number.isFinite(size64) || size64 < 16) return null;
    size = size64;
    headerSize = 16;
  } else if (size32 === 0) {
    size = end - offset;
  }

  if (size < headerSize) return null;
  const atomEnd = offset + size;
  if (atomEnd > end) return null;

  return {
    type,
    dataStart: offset + headerSize,
    dataEnd: atomEnd,
  };
}

function readMvhdDurationSeconds(buffer: Buffer, atom: Atom): number | null {
  if (atom.dataStart + 4 > atom.dataEnd) return null;

  const version = buffer.readUInt8(atom.dataStart);

  if (version === 0) {
    if (atom.dataStart + 20 > atom.dataEnd) return null;
    const timescale = buffer.readUInt32BE(atom.dataStart + 12);
    const duration = buffer.readUInt32BE(atom.dataStart + 16);
    return timescale > 0 ? duration / timescale : null;
  }

  if (version === 1) {
    if (atom.dataStart + 32 > atom.dataEnd) return null;
    const timescale = buffer.readUInt32BE(atom.dataStart + 20);
    const duration = Number(buffer.readBigUInt64BE(atom.dataStart + 24));
    return timescale > 0 ? duration / timescale : null;
  }

  return null;
}

function findMvhdDurationSeconds(buffer: Buffer, start: number, end: number): number | null {
  let offset = start;

  while (offset + 8 <= end) {
    const atom = readAtom(buffer, offset, end);
    if (!atom) break;

    if (atom.type === 'mvhd') {
      return readMvhdDurationSeconds(buffer, atom);
    }

    if (CONTAINER_TYPES.has(atom.type)) {
      const nestedDuration = findMvhdDurationSeconds(buffer, atom.dataStart, atom.dataEnd);
      if (nestedDuration !== null) return nestedDuration;
    }

    offset = atom.dataEnd;
  }

  return null;
}

export function extractVideoDurationSeconds(buffer: Buffer): number | null {
  const duration = findMvhdDurationSeconds(buffer, 0, buffer.length);
  return duration !== null && Number.isFinite(duration) && duration >= 0 ? duration : null;
}
