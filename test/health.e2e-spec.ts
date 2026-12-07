import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { HealthService } from '../src/health/health.service.js';
import { createTestApp } from './support/create-app.js';

describe('Health (e2e, BE-68)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let health: HealthService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    health = app.get(HealthService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    health.cacheMs = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('GET /api/health/live → 200 без сессии, Origin и обращения к БД', async () => {
    const ping = vi.spyOn(prisma, 'ping');
    const res = await request(app.getHttpServer()).get('/api/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(ping).not.toHaveBeenCalled();
  });

  it('GET /api/health/ready → 200 при доступной БД', async () => {
    const res = await request(app.getHttpServer()).get('/api/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('ready → 503 без деталей при ошибке БД, без logger.error', async () => {
    vi.spyOn(prisma, 'ping').mockRejectedValue(
      new Error('connect failed postgres://u:pw@db:5432/x'),
    );
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(Logger.prototype, 'error');
    const res = await request(app.getHttpServer()).get('/api/health/ready');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'unavailable' });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).not.toContain('postgres://');
    expect(error).not.toHaveBeenCalled();
  });

  it('ready → 503 по таймауту проверки', async () => {
    prisma.readyTimeoutMs = 20;
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    vi.spyOn(prisma, 'checkDatabase').mockReturnValue(new Promise(() => {}));
    try {
      const res = await request(app.getHttpServer()).get('/api/health/ready');
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: 'unavailable' });
    } finally {
      prisma.readyTimeoutMs = 2_000;
    }
  });

  it('параллельные ready дают один вызов БД', async () => {
    const check = vi
      .spyOn(prisma, 'checkDatabase')
      .mockImplementation(
        () => new Promise((resolve) => setTimeout(resolve, 50)),
      );
    const server = app.getHttpServer();
    const responses = await Promise.all([
      request(server).get('/api/health/ready'),
      request(server).get('/api/health/ready'),
      request(server).get('/api/health/ready'),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(check).toHaveBeenCalledTimes(1);
  });
});
