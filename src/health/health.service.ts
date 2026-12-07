import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

const CACHE_MS = 1_000;

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);
  private inflight?: Promise<boolean>;
  private cached?: { ok: boolean; at: number };
  private lastOk?: boolean;

  /** Срок кэша результата пробы (переопределяется в тестах). */
  cacheMs = CACHE_MS;

  constructor(private readonly prisma: PrismaService) {}

  /** Готовность по БД: одна проверка за раз, результат кэшируется на `cacheMs`. */
  isReady(): Promise<boolean> {
    if (this.cached && Date.now() - this.cached.at < this.cacheMs) {
      return Promise.resolve(this.cached.ok);
    }
    this.inflight ??= this.probe().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private async probe(): Promise<boolean> {
    let ok = true;
    let reason = '';
    try {
      await this.prisma.ping();
    } catch (error) {
      ok = false;
      reason = error instanceof Error ? error.message : String(error);
    }
    this.cached = { ok, at: Date.now() };
    if (ok && this.lastOk === false) {
      this.logger.warn('Database is available again');
    } else if (!ok && this.lastOk !== false) {
      this.logger.warn(`Database is unavailable: ${reason}`);
    }
    this.lastOk = ok;
    return ok;
  }
}
