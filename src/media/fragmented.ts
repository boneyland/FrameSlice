/** Where the contents of a box in an MP4 or MOV file are. */
type Box = { start: number; end: number };

/** Finds the first box of a kind between two places in a file, reading only the headers of those before it. */
async function findBox(file: Blob, kind: string, { start, end }: Box): Promise<Box | null> {
  for (let at = start; at + 8 <= end; ) {
    const header = new DataView(await file.slice(at, at + 16).arrayBuffer());
    if (header.byteLength < 8) return null;
    const name = String.fromCharCode(...new Uint8Array(header.buffer, 4, 4));
    let size = header.getUint32(0);
    let headerSize = 8;
    if (size === 1 && header.byteLength === 16) {
      size = Number(header.getBigUint64(8));
      headerSize = 16;
    } else if (size === 0) {
      // It goes on to the end.
      size = end - at;
    }
    if (size < headerSize) return null;
    if (name === kind) return { start: at + headerSize, end: Math.min(at + size, end) };
    at += size;
  }
  return null;
}

/**
 * Whether an MP4 or MOV file is stored in fragments, each with its own index, as some screen recorders and browsers do.
 * Mediabunny knows, but doesn't tell.
 */
export async function isFragmented(file: Blob): Promise<boolean> {
  const movie = await findBox(file, 'moov', { start: 0, end: file.size });
  return movie !== null && (await findBox(file, 'mvex', movie)) !== null;
}
