import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { ConfigService } from '../config/config.service.js';

const STARTUP_BUDGET_MS = 30_000;
const RETRY_DELAY_MS = 1_000;
const ATTEMPT_TIMEOUT_MS = 5_000;
const READY_TIMEOUT_MS = 2_000;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);
  private readonly secrets: string[];

  /** Общий бюджет ожидания БД на старте (переопределяется в тестах). */
  startupBudgetMs = STARTUP_BUDGET_MS;
  /** Пауза между попытками проверки БД. */
  retryDelayMs = RETRY_DELAY_MS;
  /** Верхняя граница одной попытки: зависший сокет не съедает весь бюджет. */
  attemptTimeoutMs = ATTEMPT_TIMEOUT_MS;
  /** Таймаут пробы готовности (/ready). */
  readyTimeoutMs = READY_TIMEOUT_MS;

  constructor(config: ConfigService) {
    const { databaseUrl } = config.get();
    super({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    this.secrets = extractSecrets(databaseUrl);
  }

  async onModuleInit(): Promise<void> {
    const deadline = Date.now() + this.startupBudgetMs;
    for (let attempt = 1; ; attempt++) {
      try {
        await this.withTimeout(
          async () => {
            await this.$connect();
            await this.checkDatabase();
          },
          Math.min(this.attemptTimeoutMs, Math.max(deadline - Date.now(), 1)),
        );
        return;
      } catch (error) {
        const reason = this.sanitize(error);
        this.logger.warn(
          `Database check failed, attempt ${attempt}: ${reason}`,
        );
        if (Date.now() + this.retryDelayMs >= deadline) {
          await this.$disconnect().catch(() => undefined);
          throw new Error(
            `Database is unavailable after ${attempt} attempts: ${reason}`,
          );
        }
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
      }
    }
  }

  /** SELECT 1; бросает при недоступной БД. Используется стартовой проверкой и `ping`. */
  async checkDatabase(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }

  /** Проба готовности с таймаутом; в ошибке нет секретов строки подключения. */
  async ping(): Promise<void> {
    try {
      await this.withTimeout(() => this.checkDatabase(), this.readyTimeoutMs);
    } catch (error) {
      throw new Error(this.sanitize(error));
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  private async withTimeout(
    run: () => Promise<void>,
    timeoutMs: number,
  ): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`attempt timed out after ${timeoutMs} ms`)),
        timeoutMs,
      );
    });
    try {
      await Promise.race([run(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Сначала по значению пароля (сырому и декодированному), затем по шаблону userinfo. */
  private sanitize(error: unknown): string {
    let text = error instanceof Error ? error.message : String(error);
    for (const secret of this.secrets) text = text.split(secret).join('***');
    return text.replace(/\/\/[^@\s/]*@/g, '//***@');
  }
}

function extractSecrets(url: string): string[] {
  try {
    const raw = new URL(url).password;
    const decoded = decodeURIComponent(raw);
    return [...new Set([raw, decoded])]
      .filter((secret) => secret.length > 0)
      .sort((a, b) => b.length - a.length);
  } catch {
    return [];
  }
}
