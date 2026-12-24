import type { Recipe } from '../../core/ffmpeg-command';
import type { Clip } from '../clip';
import type { Destination } from '../destination';

/** An error whose message is written for the user. */
export class ExportError extends Error {}

export type ExportRequest = {
  /** One for each of the recipe's inputs. */
  clips: Clip[];
  recipe: Recipe;
  destination: Destination;
  /** Aborting stops the export; the returned promise then rejects. */
  signal: AbortSignal;
  onProgress(fraction: number): void;
  /** Says what is happening before there is any progress. */
  onStatus(text: string): void;
};

/** Resolves to things the user should know about the result, such as missing sound. */
export type RunExport = (request: ExportRequest) => Promise<string[]>;
