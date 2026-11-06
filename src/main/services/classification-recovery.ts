import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ClassificationMove } from '../../shared/contracts';
import { isWithin, identitiesEqual, identityFromStats } from './filesystem';
import { syncDirectory, writeJsonAtomic } from './preferences';

export interface RecoveryRecord {
  version: 1;
  operation: 'classify' | 'undo';
  root: string;
  planId: string;
  createdAt: string;
  updatedAt: string;
  moves: ClassificationMove[];
  completedMoveIds: string[];
  currentMoveId?: string | null;
  createdFolders: string[];
  removedSourceFolders: RemovedSourceFolder[];
  phase: 'moving' | 'rolling-back' | 'committed';
  committedAt?: string;
}

export interface RemovedSourceFolder { path: string; mode: number }
export const removedSourceFolderSchema = z.object({ path: z.string(), mode: z.number().int() });

const identitySchema = z.object({
  size: z.number(),
  mtimeMs: z.number(),
  ino: z.number(),
  dev: z.number(),
});

export const moveSchema: z.ZodType<ClassificationMove> = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  targetFolder: z.string(),
  kind: z.enum(['media', 'sidecar']),
  groupId: z.string(),
  timeLapseGroupId: z.string().optional(),
  follows: z.string().optional(),
  purpose: z.enum(['ordinary', 'proxy', 'timelapse', 'skip']).optional(),
  purposeLabel: z.string().optional(),
  purposeReason: z.string().optional(),
  identity: identitySchema,
});

const recoverySchema: z.ZodType<RecoveryRecord> = z.object({
  version: z.literal(1),
  operation: z.enum(['classify', 'undo']),
  root: z.string(),
  planId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  moves: z.array(moveSchema),
  completedMoveIds: z.array(z.string()),
  currentMoveId: z.string().min(1).nullable().optional(),
  createdFolders: z.array(z.string()),
  removedSourceFolders: z.array(removedSourceFolderSchema).default([]),
  phase: z.enum(['moving', 'rolling-back', 'committed']),
  committedAt: z.string().optional(),
}).superRefine((record, context) => {
  const ids = new Set(record.moves.map((move) => move.id));
  const completed = new Set(record.completedMoveIds);
  const validChild = (value: string) => path.isAbsolute(value) && path.resolve(value) === value
    && value !== path.resolve(record.root) && isWithin(record.root, value);
  const invalidIds = ids.size !== record.moves.length || completed.size !== record.completedMoveIds.length
    || [...completed].some((id) => !ids.has(id))
    || record.currentMoveId && (!ids.has(record.currentMoveId) || completed.has(record.currentMoveId));
  const invalidCommit = record.phase === 'committed' && (!record.committedAt || completed.size !== ids.size || record.currentMoveId);
  const invalidPaths = !path.isAbsolute(record.root)
    || record.moves.some((move) => !validChild(move.source) || !validChild(move.target) || move.source === move.target || path.dirname(move.target) !== move.targetFolder)
    || new Set(record.moves.map((move) => move.source)).size !== record.moves.length
    || new Set(record.moves.map((move) => move.target)).size !== record.moves.length
    || record.createdFolders.some((folder) => !validChild(folder))
    || record.removedSourceFolders.some((folder) => !validChild(folder.path));
  if (invalidIds || invalidCommit || invalidPaths) {
    context.addIssue({ code: 'custom', message: '归类恢复记录的路径或移动状态不完整' });
  }
});

const MAX_RECORD_BYTES = 256 * 1024 * 1024;
const generationSchema = z.string().uuid();
const checkpointSchema = z.object({
  version: z.literal(2), generation: generationSchema, planId: z.string(),
  events: z.number().int().min(0).max(MAX_RECORD_BYTES),
  phase: z.enum(['moving', 'rolling-back', 'committed']), updatedAt: z.string(),
}).strict();
const planSchema = z.object({ version: z.literal(2), generation: generationSchema, record: recoverySchema }).strict();
const vectorSchema = z.object({ keep: z.number().int().nonnegative(), append: z.array(z.string()) }).strict();
const eventSchema = z.object({
  generation: generationSchema, sequence: z.number().int().positive(),
  completed: vectorSchema, created: vectorSchema,
  removed: z.object({ keep: z.number().int().nonnegative(), append: z.array(removedSourceFolderSchema) }).strict(),
  currentMoveId: z.string().min(1).nullable().optional(),
  phase: z.enum(['moving', 'rolling-back', 'committed']), updatedAt: z.string(), committedAt: z.string().optional(),
}).strict();
const JOURNAL_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:plan\.json(?:\.[0-9]+\.[0-9]+\.tmp)?|events\.jsonl)$/u;

function delta<T>(values: T[], previousLength: number, reset = false) {
  const keep = reset ? 0 : Math.min(values.length, previousLength);
  return { keep, append: values.slice(keep) };
}

function applyDelta<T>(values: T[], change: { keep: number; append: T[] }): void {
  if (change.keep > values.length) throw new Error('归类日志缺少前序状态');
  values.length = change.keep;
  for (const value of change.append) values.push(value);
}

async function readRegular(file: string): Promise<string> {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > MAX_RECORD_BYTES) throw new Error('归类日志不是普通文件或超过大小限制');
    const buffer = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) throw new Error('归类日志被截断');
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (!identitiesEqual(identityFromStats(before), identityFromStats(after)) || before.ctimeMs !== after.ctimeMs) throw new Error('归类日志在读取期间发生变化');
    return buffer.toString('utf8');
  } finally { await handle.close(); }
}

export class ClassificationRecoveryStore {
  readonly checkpointPath: string;
  readonly directory: string;
  private writer: {
    generation: string; planId: string; events: number; bytes: number; dev: number; ino: number;
    completed: number; created: number; removed: number;
  } | null = null;

  constructor(private readonly storageDirectory: string) {
    this.checkpointPath = path.join(storageDirectory, 'classification-recovery.json');
    this.directory = path.join(storageDirectory, 'classification-journal');
  }

  private file(generation: string, kind: 'plan.json' | 'events.jsonl'): string {
    return path.join(this.directory, `${generationSchema.parse(generation)}.${kind}`);
  }

  async start(record: RecoveryRecord): Promise<void> {
    this.writer = null;
    const generation = randomUUID();
    const plan = planSchema.parse({ version: 2, generation, record });
    if (Buffer.byteLength(`${JSON.stringify(plan, null, 2)}\n`) > MAX_RECORD_BYTES) throw new Error('归类计划日志超过大小限制');
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(this.directory)).isDirectory()) throw new Error('归类日志目录不是普通目录');
    await writeJsonAtomic(this.file(generation, 'plan.json'), plan);
    const handle = await fs.open(this.file(generation, 'events.jsonl'), 'wx', 0o600);
    let stats;
    try { await handle.sync(); stats = await handle.stat(); } finally { await handle.close(); }
    await syncDirectory(this.directory);
    await writeJsonAtomic(this.checkpointPath, {
      version: 2, generation, planId: record.planId, events: 0, phase: record.phase, updatedAt: record.updatedAt,
    });
    this.writer = { generation, planId: record.planId, events: 0, bytes: 0, dev: stats.dev, ino: stats.ino,
      completed: record.completedMoveIds.length, created: record.createdFolders.length, removed: record.removedSourceFolders.length };
  }

  async write(record: RecoveryRecord, resetCompleted = false): Promise<void> {
    const writer = this.writer;
    if (!writer || writer.planId !== record.planId) throw new Error('需要重新建立归类日志快照');
    try {
      const event = eventSchema.parse({ generation: writer.generation, sequence: writer.events + 1,
        completed: delta(record.completedMoveIds, writer.completed, resetCompleted),
        created: delta(record.createdFolders, writer.created), removed: delta(record.removedSourceFolders, writer.removed),
        currentMoveId: record.currentMoveId, phase: record.phase, updatedAt: record.updatedAt, committedAt: record.committedAt,
      });
      const line = `${JSON.stringify(event)}\n`;
      const bytes = Buffer.byteLength(line);
      if (writer.bytes + bytes > MAX_RECORD_BYTES) throw new Error('归类状态日志超过大小限制');
      const handle = await fs.open(this.file(writer.generation, 'events.jsonl'), constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stats = await handle.stat();
        if (!stats.isFile() || stats.dev !== writer.dev || stats.ino !== writer.ino || stats.size !== writer.bytes) throw new Error('归类状态日志已变化');
        await handle.writeFile(line, 'utf8');
        await handle.sync();
      } finally { await handle.close(); }
      await writeJsonAtomic(this.checkpointPath, {
        version: 2, generation: writer.generation, planId: record.planId, events: event.sequence, phase: record.phase, updatedAt: record.updatedAt,
      });
      writer.events = event.sequence; writer.bytes += bytes;
      writer.completed = record.completedMoveIds.length; writer.created = record.createdFolders.length; writer.removed = record.removedSourceFolders.length;
    } catch (error) {
      // A failed checkpoint may already be renamed; never truncate or reuse that generation.
      this.writer = null;
      throw error;
    }
  }

  async load(): Promise<RecoveryRecord | null> {
    let raw: string;
    try { raw = await readRegular(this.checkpointPath); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
    const parsed = JSON.parse(raw);
    if (parsed.version === 1) return recoverySchema.parse(parsed);
    const checkpoint = checkpointSchema.parse(parsed);
    if (!(await fs.lstat(this.directory)).isDirectory()) throw new Error('归类日志目录不是普通目录');
    const plan = planSchema.parse(JSON.parse(await readRegular(this.file(checkpoint.generation, 'plan.json'))));
    if (plan.generation !== checkpoint.generation || plan.record.planId !== checkpoint.planId) throw new Error('归类计划与检查点不匹配');
    const record = plan.record;
    const journal = await readRegular(this.file(checkpoint.generation, 'events.jsonl'));
    let offset = 0;
    for (let index = 0; index < checkpoint.events; index++) {
      const end = journal.indexOf('\n', offset);
      if (end < 0) throw new Error('归类状态日志缺少已确认的记录');
      const event = eventSchema.parse(JSON.parse(journal.slice(offset, end)));
      if (event.generation !== checkpoint.generation || event.sequence !== index + 1) throw new Error('归类状态日志来源或顺序不一致');
      applyDelta(record.completedMoveIds, event.completed);
      applyDelta(record.createdFolders, event.created);
      applyDelta(record.removedSourceFolders, event.removed);
      record.currentMoveId = event.currentMoveId; record.phase = event.phase;
      record.updatedAt = event.updatedAt; record.committedAt = event.committedAt;
      offset = end + 1;
    }
    if (record.phase !== checkpoint.phase || record.updatedAt !== checkpoint.updatedAt) throw new Error('归类检查点与状态日志不一致');
    return recoverySchema.parse(record);
  }

  private async cleanup(): Promise<void> {
    if (!(await fs.lstat(this.directory)).isDirectory()) return;
    for (const name of await fs.readdir(this.directory)) {
      if (JOURNAL_FILE.test(name)) await fs.unlink(path.join(this.directory, name));
    }
    await syncDirectory(this.directory);
  }

  async clear(record: RecoveryRecord): Promise<void> {
    await fs.rm(this.checkpointPath, { force: true });
    try { await syncDirectory(this.storageDirectory); }
    catch (error) { await this.start(record).catch(() => undefined); throw error; }
    this.writer = null;
    await this.cleanup().catch(() => undefined);
  }

  async discard(): Promise<void> {
    await fs.rm(this.checkpointPath, { force: true });
    this.writer = null;
    await syncDirectory(this.storageDirectory).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
    await this.cleanup().catch(() => undefined);
  }
}
