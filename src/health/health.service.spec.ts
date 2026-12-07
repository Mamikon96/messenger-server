import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { HealthService } from './health.service.js';

describe('HealthService.isReady', () => {
  let service: HealthService;
  let ping: ReturnType<typeof vi.fn>;
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    ping = vi.fn().mockResolvedValue(undefined);
    service = new HealthService({ ping } as unknown as PrismaService);
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('БД доступна: true, без логов', async () => {
    await expect(service.isReady()).resolves.toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('БД недоступна: false', async () => {
    ping.mockRejectedValue(new Error('down'));
    await expect(service.isReady()).resolves.toBe(false);
  });

  it('параллельные вызовы дают одну проверку БД (single-flight)', async () => {
    let resolve!: () => void;
    ping.mockReturnValue(new Promise<void>((r) => (resolve = r)));
    const results = Promise.all([
      service.isReady(),
      service.isReady(),
      service.isReady(),
    ]);
    resolve();
    await expect(results).resolves.toEqual([true, true, true]);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it('результат кэшируется на cacheMs, затем проверка повторяется', async () => {
    await service.isReady();
    await vi.advanceTimersByTimeAsync(service.cacheMs - 1);
    await service.isReady();
    expect(ping).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await service.isReady();
    expect(ping).toHaveBeenCalledTimes(2);
  });

  it('warn один раз на переход ok→fail и один на fail→ok, не на каждую проверку', async () => {
    await service.isReady();
    expect(warn).not.toHaveBeenCalled();

    ping.mockRejectedValue(new Error('down'));
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(service.cacheMs);
      await service.isReady();
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('down');

    ping.mockResolvedValue(undefined);
    await vi.advanceTimersByTimeAsync(service.cacheMs);
    await service.isReady();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(error).not.toHaveBeenCalled();
  });
});
