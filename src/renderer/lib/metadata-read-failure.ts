import type { MediaMetadata, MetadataField } from '../../shared/contracts';
import { errorMessage } from './format';

function retainMissingFields(current: MetadataField[], previous: MetadataField[]): MetadataField[] {
  const currentKeys = new Set(current.map((field) => `${field.group}\0${field.label}`));
  return [...current, ...previous.filter((field) => !currentKeys.has(`${field.group}\0${field.label}`))];
}

export function retainMetadataOnFailure(current: MediaMetadata, previous: MediaMetadata | null): MediaMetadata {
  if (!current.warning || previous?.path !== current.path) return current;
  const before = previous.fileInfo?.identity;
  const after = current.fileInfo?.identity;
  if (before && after && (before.dev !== after.dev || before.ino !== after.ino)) return current;
  const summary = retainMissingFields(current.summary, previous.summary);
  const fields = retainMissingFields(current.fields, previous.fields);
  if (summary.length === current.summary.length && fields.length === current.fields.length && (current.fileInfo || !previous.fileInfo)) return current;
  return { ...current, fileInfo: current.fileInfo ?? previous.fileInfo, summary, fields, warning: `${current.warning}；保留上次读取的信息，本次尚未确认。` };
}

export function metadataReadFailure(filePath: string, previous: MediaMetadata | null, error: unknown): MediaMetadata {
  return retainMetadataOnFailure({ path: filePath, summary: [], fields: [], source: 'filesystem', warning: errorMessage(error) }, previous);
}
