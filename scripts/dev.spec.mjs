import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '..');

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const waitFor = async (predicate, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

// dev.sh во временном каталоге: docker и npm подменены заглушками в PATH, которые пишут вызовы в calls.log.
// FAIL="<команда>" заставляет заглушку с такой строкой аргументов завершиться с кодом 1.
// HANG=1 — `npm run start:dev` не завершается (имитация watch-режима).
describe('dev.sh', () => {
  let dir;
  let env;
  const calls = () => (existsSync(join(dir, 'calls.log')) ? readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n') : []);
  const run = (...args) => spawnSync('bash', ['scripts/dev.sh', ...args], { cwd: dir, encoding: 'utf8', env, timeout: 15_000 });
  const stub = (name) => {
    const path = join(dir, 'bin', name);
    writeFileSync(
      path,
      `#!/usr/bin/env bash
line="${name} $*"
echo "$line" >> "${dir}/calls.log"
if [ "\${FAIL:-}" = "$line" ]; then exit 1; fi
if [ "$line" = "npm run start:dev" ] && [ -n "\${HANG:-}" ]; then exec sleep 60; fi
exit 0
`,
    );
    chmodSync(path, 0o755);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dev-sh-'));
    mkdirSync(join(dir, 'scripts'));
    mkdirSync(join(dir, 'bin'));
    copyFileSync(join(repo, 'scripts/dev.sh'), join(dir, 'scripts/dev.sh'));
    stub('docker');
    stub('npm');
    env = { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}` };
    delete env.FAIL;
    delete env.HANG;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('starts postgres, applies migrations, then starts the backend, in this order', () => {
    const r = run();
    expect(r.status, r.stderr).toBe(0);
    expect(calls()).toEqual(['docker compose up -d --wait postgres', 'npm run db:migrate', 'npm run start:dev']);
  });

  it('removes the PID file when the backend exits', () => {
    const r = run();
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(join(dir, '.dev.pid'))).toBe(false);
  });

  it('stops with a non-zero code and skips later steps when docker fails', () => {
    env.FAIL = 'docker compose up -d --wait postgres';
    const r = run();
    expect(r.status).not.toBe(0);
    expect(calls()).toEqual(['docker compose up -d --wait postgres']);
  });

  it('stops with a non-zero code and does not start the backend when migrations fail', () => {
    env.FAIL = 'npm run db:migrate';
    const r = run();
    expect(r.status).not.toBe(0);
    expect(calls()).toEqual(['docker compose up -d --wait postgres', 'npm run db:migrate']);
  });

  it('is repeatable: a second run repeats the same idempotent steps', () => {
    expect(run().status).toBe(0);
    expect(run().status).toBe(0);
    expect(calls()).toEqual([
      'docker compose up -d --wait postgres',
      'npm run db:migrate',
      'npm run start:dev',
      'docker compose up -d --wait postgres',
      'npm run db:migrate',
      'npm run start:dev',
    ]);
  });

  const startHanging = async () => {
    env.HANG = '1';
    const dev = spawn('bash', ['scripts/dev.sh'], { cwd: dir, env, stdio: 'ignore' });
    const exited = new Promise((res) => dev.on('exit', res));
    const pidFile = join(dir, '.dev.pid');
    expect(await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim() !== '')).toBe(true);
    // PID-файл пишется до того, как заглушка успевает залогировать запуск бэкенда
    expect(await waitFor(() => calls().includes('npm run start:dev'))).toBe(true);
    return { dev, exited, pid: Number(readFileSync(pidFile, 'utf8').trim()) };
  };

  it('stops the backend on SIGINT and leaves postgres running', async () => {
    const { dev, exited, pid } = await startHanging();
    dev.kill('SIGINT');
    await exited;
    expect(await waitFor(() => !alive(pid))).toBe(true);
    expect(existsSync(join(dir, '.dev.pid'))).toBe(false);
    expect(calls().some((c) => c.startsWith('docker compose stop'))).toBe(false);
  });

  it('refuses a second start while the backend is running and keeps its PID file', async () => {
    const { exited, pid } = await startHanging();
    const before = calls();
    const r = run();
    expect(r.status).not.toBe(0);
    expect(calls()).toEqual(before);
    expect(Number(readFileSync(join(dir, '.dev.pid'), 'utf8').trim())).toBe(pid);
    run('down');
    await exited;
  });

  describe('down', () => {
    it('kills the running backend by PID file and stops only postgres', async () => {
      env.HANG = '1';
      const dev = spawn('bash', ['scripts/dev.sh'], { cwd: dir, env, stdio: 'ignore' });
      const exited = new Promise((res) => dev.on('exit', res));
      const pidFile = join(dir, '.dev.pid');
      expect(await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim() !== '')).toBe(true);
      const pid = Number(readFileSync(pidFile, 'utf8').trim());
      expect(alive(pid)).toBe(true);

      const r = run('down');
      expect(r.status, r.stderr).toBe(0);
      expect(await waitFor(() => !alive(pid))).toBe(true);
      await exited;
      expect(existsSync(pidFile)).toBe(false);
      expect(calls().at(-1)).toBe('docker compose stop postgres');
    });

    it('does not kill a live process that is not a group leader (stale PID reuse)', async () => {
      const victim = spawn('sleep', ['30'], { stdio: 'ignore' });
      writeFileSync(join(dir, '.dev.pid'), `${victim.pid}\n`);
      const r = run('down');
      expect(r.status, r.stderr).toBe(0);
      expect(alive(victim.pid)).toBe(true);
      victim.kill();
    });

    it('skips a dead PID and still stops postgres', () => {
      const dead = spawnSync('true');
      writeFileSync(join(dir, '.dev.pid'), `${dead.pid}\n`);
      const r = run('down');
      expect(r.status, r.stderr).toBe(0);
      expect(calls()).toEqual(['docker compose stop postgres']);
      expect(existsSync(join(dir, '.dev.pid'))).toBe(false);
    });

    it('works without a PID file', () => {
      const r = run('down');
      expect(r.status, r.stderr).toBe(0);
      expect(calls()).toEqual(['docker compose stop postgres']);
    });
  });
});

describe('dev scripts wiring', () => {
  it('registers dev and dev:down in package.json', () => {
    const { scripts } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
    expect(scripts.dev).toBe('bash scripts/dev.sh');
    expect(scripts['dev:down']).toBe('bash scripts/dev.sh down');
  });

  it('ignores the PID file in git', () => {
    const ignored = readFileSync(join(repo, '.gitignore'), 'utf8').split('\n');
    expect(ignored).toContain('.dev.pid');
  });
});
