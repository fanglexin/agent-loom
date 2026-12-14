import type { BotService } from '../domains/botService.js';
import type { WorkflowScheduler } from '../domains/schedulerService.js';
import type { TaskQueueService } from '../domains/taskQueueService.js';
import type { EngineRegistry } from '../engines/registry.js';
import type { ArchiveVault } from '../storage/archiveVault.js';
import type { IGuildRepository } from '../storage/repository.js';
import type { SseHub } from './sseHub.js';

export interface AppContext {
  repo: IGuildRepository;
  engines: EngineRegistry;
  vault: ArchiveVault;
  sse: SseHub;
  scheduler: WorkflowScheduler;
  taskQueue: TaskQueueService;
  bots: BotService;
}
