import path from 'node:path';
import type { MediaMetadata } from '../../shared/contracts';
import { shareRead, type SharedRead } from '../../shared/shared-read';
import { assertRealFile, identityFromStats } from './filesystem';
import { getMediaMetadata } from './metadata';
import { createThumbnailQueue } from './thumbnail-queue';

export function createMetadataService(read = getMediaMetadata) {
  const queue = createThumbnailQueue(4);
  const pending = new Map<string, SharedRead<MediaMetadata>>();
  return { async get(file: string, signal?: AbortSignal, refresh = false): Promise<MediaMetadata> {
    signal?.throwIfAborted();
    const observed = await assertRealFile(file); signal?.throwIfAborted();
    const key = JSON.stringify([path.resolve(file), identityFromStats(observed), observed.ctimeMs]);
    let shared = refresh ? undefined : pending.get(key);
    if (!shared) {
      const controller = new AbortController();
      const promise = queue.run(() => read(file, controller.signal), refresh ? 1 : 0, controller.signal).finally(() => {
        if (pending.get(key) === created) pending.delete(key);
      });
      const created = shareRead(promise, () => {
        controller.abort(); if (pending.get(key) === created) pending.delete(key);
      });
      pending.set(key, created); shared = created;
    }
    return shared.read(signal);
  } };
}
export type MetadataService = ReturnType<typeof createMetadataService>;
