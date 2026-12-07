import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '../config/config.service.js';
import { PrismaService } from './prisma.service.js';

const SECRET = 's3cretPass';

function makeConfig(url: string): ConfigService {
  return { get: () => ({ databaseUrl: url }) } as ConfigService;
}

describe('PrismaService startup check', () => {
  let service: PrismaService;
  let connect: ReturnType<typeof vi.fn>;
  let disconnect: ReturnType<typeof vi.fn>;
  let query: ReturnType<typeof vi.fn>;
  let warn: ReturnType<typeof vi.spyOn>;

  function setup(url = `postgresql://user:${SECRET}@localhost:5999/db`): void {
    service = new PrismaService(makeConfig(url));
    connect = vi.fn().mockResolvedValue(undefined);
    disconnect = vi.fn().mockResolvedValue(undefined);
    query = vi.fn().mockResolvedValue([{ '?column?': 1 }]);
    Object.assign(service, {
      $connect: connect,
      $disconnect: disconnect,
      $queryRaw: query,
    });
  }

  /** Запускает onModuleInit и прокручивает время; ошибку возвращает, а не бросает. */
  async function runInit(advanceMs: number): Promise<Error | undefined> {
    const result = service.onModuleInit().then(
      () => undefined,
      (e: Error) => e,
    );
    await vi.advanceTimersByTimeAsync(advanceMs);
    return result;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    setup();
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('onModuleInit: $connect, затем SELECT 1, старт проходит', async () => {
    await expect(runInit(0)).resolves.toBeUndefined();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('успех на 3-й попытке; каждая неудача логируется warn с номером', async () => {
    query
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValue([]);
    await expect(runInit(5_000)).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0][0])).toContain('attempt 1');
    expect(String(warn.mock.calls[1][0])).toContain('attempt 2');
  });

  it('исчерпание бюджета: ошибка с числом попыток, без пароля из URL', async () => {
    query.mockRejectedValue(
      new Error(`connect failed postgresql://user:${SECRET}@localhost:5999/db`),
    );
    const err = await runInit(60_000);
    expect(err).toBeInstanceOf(Error);
    expect(err?.message).toMatch(/Database is unavailable after \d+ attempts/);
    expect(err?.message).not.toContain(SECRET);
    for (const call of warn.mock.calls) {
      expect(String(call[0])).not.toContain(SECRET);
    }
    expect(query.mock.calls.length).toBeLessThanOrEqual(31);
  });

  it('бюджет меньше паузы: ровно одна попытка и ошибка', async () => {
    service.startupBudgetMs = 500;
    service.retryDelayMs = 1_000;
    query.mockRejectedValue(new Error('down'));
    const err = await runInit(5_000);
    expect(err?.message).toContain('after 1 attempts');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('перед ошибкой закрывает пул ($disconnect)', async () => {
    query.mockRejectedValue(new Error('down'));
    await runInit(60_000);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('зависший запрос обрывается по таймауту попытки и не съедает весь бюджет', async () => {
    query.mockImplementation(() => new Promise(() => {}));
    const err = await runInit(60_000);
    expect(err?.message).toMatch(/Database is unavailable/);
    expect(err?.message).toMatch(/timed out/i);
    expect(query.mock.calls.length).toBeGreaterThan(1);
  });

  it('ошибка $connect тоже ретраится и санитизируется', async () => {
    connect
      .mockRejectedValueOnce(
        new Error(`bad postgresql://user:${SECRET}@localhost:5999/db`),
      )
      .mockResolvedValue(undefined);
    await expect(runInit(5_000)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain(SECRET);
  });

  it('публичный checkDatabase: SELECT 1 и проброс ошибки', async () => {
    await expect(service.checkDatabase()).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(1);
    query.mockRejectedValueOnce(new Error('down'));
    await expect(service.checkDatabase()).rejects.toThrow('down');
  });

  describe.each([
    ['p@ss', 'p%40ss'],
    ['p/ss', 'p%2Fss'],
    ['p:ss', 'p%3Ass'],
    ['p#ss', 'p%23ss'],
  ])('пароль со спецсимволами %s', (plain, encoded) => {
    it.each([
      ['сырой в URL', (p: string) => `postgresql://u:${p}@host:5999/db`],
      ['закодированный', () => `postgresql://u:${encoded}@host:5999/db`],
    ])('не утекает в ошибке (%s)', async (_name, makeText) => {
      setup(`postgresql://u:${encoded}@host:5999/db`);
      warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
      query.mockRejectedValue(new Error(`failed ${makeText(plain)}`));
      const err = await runInit(60_000);
      const all = [err?.message, ...warn.mock.calls.map((c: unknown[]) => String(c[0]))]
        .filter(Boolean)
        .join('\n');
      expect(all).not.toContain(plain);
      expect(all).not.toContain(encoded);
      expect(all).not.toMatch(/ss@host/);
    });
  });
});

describe('PrismaService.ping (проба готовности)', () => {
  let service: PrismaService;
  let query: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    service = new PrismaService(
      makeConfig(`postgresql://user:${SECRET}@localhost:5999/db`),
    );
    query = vi.fn().mockResolvedValue([{ '?column?': 1 }]);
    Object.assign(service, { $queryRaw: query });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('при доступной БД выполняет SELECT 1 и резолвится', async () => {
    await expect(service.ping()).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('по таймауту readyTimeoutMs бросает ошибку', async () => {
    query.mockReturnValue(new Promise(() => {}));
    const result = service.ping().then(
      () => undefined,
      (e: Error) => e,
    );
    await vi.advanceTimersByTimeAsync(service.readyTimeoutMs);
    expect((await result)?.message).toContain('timed out');
  });

  it('ошибка БД пробрасывается без пароля из строки подключения', async () => {
    query.mockRejectedValue(
      new Error(`connect failed postgresql://user:${SECRET}@localhost:5999/db`),
    );
    const error = await service.ping().catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain(SECRET);
  });
});
