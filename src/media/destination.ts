import { BufferTarget, StreamTarget, type Target } from 'mediabunny';
import type { Container } from '../core/ffmpeg-command';

/** Where an export goes: straight to a file on disk where supported, otherwise via memory and a download. */
export type Destination = {
  /** For Mediabunny, which writes in its own order. */
  target: Target;
  streaming: boolean;
  name: string;
  /** For everything else: appends the next piece of the file. Use either this or `target`. */
  write(bytes: Uint8Array): Promise<void>;
  /** Called once the export has succeeded. Returns the size in bytes. */
  finish(): Promise<number>;
  /** Called if the export fails or is cancelled. */
  discard(): Promise<void>;
};

type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle>;

type FileType = Container | 'srt' | 'png';

const mimeTypes: Record<FileType, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  webp: 'image/webp',
  srt: 'application/x-subrip',
  png: 'image/png',
};

const descriptions: Record<FileType, string> = {
  mp4: 'MP4 video',
  webm: 'WEBM video',
  webp: 'WebP animation',
  srt: 'SRT subtitles',
  png: 'PNG image',
};

export function exportName(sourceName: string, type: FileType, suffix = 'edited'): string {
  return `${sourceName.replace(/\.[^.]+$/, '')}-${suffix}.${type}`;
}

/** Must be called directly from a click. Resolves to null if the user closes the save dialog. */
export async function chooseDestination(sourceName: string, type: FileType, suffix?: string): Promise<Destination | null> {
  const name = exportName(sourceName, type, suffix);
  const picker = (window as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (!picker) return download(name, mimeTypes[type]);

  try {
    const handle = await picker.call(window, {
      suggestedName: name,
      types: [{ description: descriptions[type], accept: { [mimeTypes[type]]: [`.${type}`] } }],
    });
    return await fileOnDisk(handle);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    // Some embedded pages forbid the picker; a normal download still works there.
    if (error instanceof DOMException && error.name === 'SecurityError') return download(name, mimeTypes[type]);
    throw error;
  }
}

async function fileOnDisk(handle: FileSystemFileHandle): Promise<Destination> {
  const file = await handle.createWritable();
  // The browser writes to a temporary file and only replaces the real one on close(),
  // so the close is held back until the whole export is known to be good.
  const writable = new WritableStream({ write: (chunk) => file.write(chunk) });
  return {
    target: new StreamTarget(writable, { chunked: true }),
    streaming: true,
    name: handle.name,
    write: (bytes) => file.write(bytes as Uint8Array<ArrayBuffer>),
    async finish() {
      await file.close();
      return (await handle.getFile()).size;
    },
    discard: () => file.abort().catch(() => {}),
  };
}

function download(name: string, type: string): Destination {
  const target = new BufferTarget();
  const pieces: BlobPart[] = [];
  return {
    target,
    streaming: false,
    name,
    async write(bytes) {
      pieces.push(bytes as Uint8Array<ArrayBuffer>);
    },
    async finish() {
      const blob = new Blob(pieces.length ? pieces : [target.buffer!], { type });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      return blob.size;
    },
    discard: async () => {},
  };
}
