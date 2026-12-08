import type {
  ScheduleFrequency,
  WorkflowRunRecord,
  WorkflowSchedule,
} from '../../shared/types.js';
import type { EngineRegistry } from '../engines/registry.js';
import type { ArchiveVault } from '../storage/archiveVault.js';
import { AppError, type IGuildRepository } from '../storage/repository.js';
import { startDagWorkflow, type RunEventListener } from './workflowService.js';

function parseTimeOfDay(timeOfDay: string): { hour: number; minute: number } {
  const m = String(timeOfDay || '09:00').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return { hour: 9, minute: 0 };
  return {
    hour: Math.max(0, Math.min(23, Number(m[1]))),
    minute: Math.max(0, Math.min(59, Number(m[2]))),
  };
}

/**
 * Pure deterministic next-run calculator (local timezone) for daily / weekly / interval schedules.
 */
export function computeNextRunAt(
  schedule: Pick<WorkflowSchedule, 'frequency' | 'timeOfDay' | 'daysOfWeek' | 'intervalMinutes'>,
  fromDate: Date = new Date(),
): string {
  if (schedule.frequency === 'interval') {
    const mins = Math.max(15, Number(schedule.intervalMinutes) || 120);
    return new Date(fromDate.getTime() + mins * 60_000).toISOString();
  }

  const { hour, minute } = parseTimeOfDay(schedule.timeOfDay);

  if (schedule.frequency === 'daily') {
    const cand = new Date(fromDate.getTime());
    cand.setSeconds(0, 0);
    cand.setHours(hour, minute, 0, 0);
    if (cand.getTime() <= fromDate.getTime()) {
      cand.setDate(cand.getDate() + 1);
    }
    return cand.toISOString();
  }

  // weekly: find earliest matching day-of-week strictly in the future
  const validDays =
    Array.isArray(schedule.daysOfWeek) && schedule.daysOfWeek.length > 0
      ? new Set(schedule.daysOfWeek.map((d) => ((Number(d) % 7) + 7) % 7))
      : new Set([1, 2, 3, 4, 5]);

  for (let offset = 0; offset <= 8; offset += 1) {
    const cand = new Date(fromDate.getTime());
    cand.setDate(cand.getDate() + offset);
    cand.setHours(hour, minute, 0, 0);
    if (validDays.has(cand.getDay()) && cand.getTime() > fromDate.getTime()) {
      return cand.toISOString();
    }
  }
  return new Date(fromDate.getTime() + 24 * 3600_000).toISOString();
}

export interface UpsertScheduleInput {
  id?: string;
  name: string;
  workflowId: string;
  requirement: string;
  targetRepo: string;
  frequency: ScheduleFrequency;
  timeOfDay?: string;
  daysOfWeek?: number[];
  intervalMinutes?: number;
  bypassApprovals?: boolean;
  enabled?: boolean;
}

export class WorkflowScheduler {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private readonly repo: IGuildRepository,
    private readonly engines: EngineRegistry,
    private readonly vault: ArchiveVault,
    private readonly emit: RunEventListener,
  ) {}

  start(pollMs: number = 30_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, pollMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  createOrUpdate(input: UpsertScheduleInput): WorkflowSchedule {
    const wf = this.repo.getWorkflow(input.workflowId);
    if (!wf) throw new AppError('NOT_FOUND', `未找到任务流程 ${input.workflowId}`, 404);
    const cleanName = (input.name || '').trim();
    if (cleanName.length < 2) throw new AppError('VALIDATION_ERROR', '定时任务名称至少 2 个字', 400);
    const reqText = (input.requirement || '').trim();
    if (reqText.length < 2) throw new AppError('VALIDATION_ERROR', '请填写定时触发时的预设需求内容', 400);

    const existing = input.id ? this.repo.getSchedule(input.id) : undefined;
    const now = new Date();
    const frequency: ScheduleFrequency =
      input.frequency === 'weekly' || input.frequency === 'interval' ? input.frequency : 'daily';
    const timeOfDay = input.timeOfDay?.trim() || existing?.timeOfDay || '09:00';
    const daysOfWeek =
      Array.isArray(input.daysOfWeek) && input.daysOfWeek.length > 0
        ? input.daysOfWeek.map(Number)
        : existing?.daysOfWeek || [1, 2, 3, 4, 5];
    const intervalMinutes = Math.max(15, Number(input.intervalMinutes ?? existing?.intervalMinutes ?? 120));
    const enabled = input.enabled !== undefined ? Boolean(input.enabled) : existing?.enabled ?? true;

    const schedule: WorkflowSchedule = {
      id: existing?.id || `SCH-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: cleanName,
      workflowId: wf.id,
      requirement: reqText,
      targetRepo: typeof input.targetRepo === 'string' ? input.targetRepo.trim() : '',
      frequency,
      timeOfDay,
      daysOfWeek,
      intervalMinutes,
      bypassApprovals: Boolean(input.bypassApprovals),
      enabled,
      lastRunAt: existing?.lastRunAt,
      lastRunId: existing?.lastRunId,
      nextRunAt: enabled ? computeNextRunAt({ frequency, timeOfDay, daysOfWeek, intervalMinutes }, now) : undefined,
      createdAt: existing?.createdAt || now.toISOString(),
      updatedAt: now.toISOString(),
    };

    if (schedule.targetRepo) this.repo.touchRecentDirectory(schedule.targetRepo);
    return this.repo.upsertSchedule(schedule);
  }

  /**
   * Check due schedules. Includes strict overlap guard so a still-running or awaiting-approval
   * previous run never stacks duplicate executions.
   */
  async tick(now: Date = new Date()): Promise<string[]> {
    if (this.ticking) return [];
    this.ticking = true;
    const triggeredIds: string[] = [];

    try {
      const schedules = this.repo.listSchedules();
      for (const sch of schedules) {
        if (!sch.enabled || !sch.nextRunAt) continue;
        if (new Date(sch.nextRunAt).getTime() > now.getTime()) continue;

        // Overlap guard: skip if previous scheduled run is still active or waiting for human input/approval
        if (sch.lastRunId) {
          const prev = this.repo.getRun(sch.lastRunId);
          if (
            prev &&
            (prev.status === 'running' || prev.status === 'waiting_approval' || prev.status === 'waiting_input')
          ) {
            continue;
          }
        }

        const res = this.triggerSchedule(sch.id, { executionMode: 'live', now });
        if (res.ok) triggeredIds.push(sch.id);
      }
    } finally {
      this.ticking = false;
    }

    return triggeredIds;
  }

  triggerSchedule(
    scheduleId: string,
    opts: { executionMode?: 'live' | 'dry_run'; now?: Date } = {},
  ): { ok: boolean; schedule?: WorkflowSchedule; run?: WorkflowRunRecord; error?: string } {
    const sch = this.repo.getSchedule(scheduleId);
    if (!sch) return { ok: false, error: `未找到定时任务 ${scheduleId}` };

    const now = opts.now || new Date();
    const prep = startDagWorkflow(
      this.repo,
      this.engines,
      this.vault,
      {
        workflowId: sch.workflowId,
        requirement: `[定时任务：${sch.name}]\n${sch.requirement}`,
        targetRepo: sch.targetRepo,
        mode: 'full',
        executionMode: opts.executionMode || 'live',
        bypassApprovals: sch.bypassApprovals,
      },
      this.emit,
    );

    if (!prep.ok || !prep.run) {
      return { ok: false, error: prep.error };
    }

    const updated = this.repo.upsertSchedule({
      ...sch,
      lastRunAt: now.toISOString(),
      lastRunId: prep.run.id,
      nextRunAt: sch.enabled ? computeNextRunAt(sch, now) : undefined,
    });
    this.emit('schedule:triggered', { schedule: updated, run: prep.run });
    return { ok: true, schedule: updated, run: prep.run };
  }
}
