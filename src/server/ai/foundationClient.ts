import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

/**
 * Client for the Apple Intelligence (Foundation Models) sidecar binary.
 * The binary speaks newline-delimited JSON over stdin/stdout:
 *   -> {"id":N,"cmd":"availability"|"generate"|"shutdown", ...}
 *   <- {"id":N,"ok":bool, ...}
 *
 * The process is spawned lazily on first use and kept alive for the server
 * lifetime. If it crashes it is restarted once per request.
 */

interface PendingRequest {
  resolve: (value: Record<string, any>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const DEFAULT_TIMEOUT_MS = 120_000; // on-device generation can be slow
const MAX_LINE_BUFFER = 8 * 1024 * 1024;

let child: ChildProcessWithoutNullStreams | null = null;
let spawnPromise: Promise<ChildProcessWithoutNullStreams> | null = null;
let nextId = 1;
const pending = new Map<number, PendingRequest>();
let stdoutBuffer = '';
let availabilityCache: { available: boolean; reason?: string; checkedAt: number } | null = null;
const AVAILABILITY_TTL_MS = 60_000;

function resolveBinaryPath(): string | null {
  const candidates = [
    process.env.APPLE_INTELLIGENCE_BIN,
    path.resolve(process.cwd(), 'binaries', 'apple-intelligence'),
    path.resolve(process.cwd(), 'src-tauri', 'binaries', 'apple-intelligence'),
    path.resolve(process.cwd(), 'native', 'apple-intelligence', 'apple-intelligence'),
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function killChild(): void {
  const c = child;
  child = null;
  spawnPromise = null;
  if (c) {
    try {
      c.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  for (const [, p] of pending) {
    clearTimeout(p.timer);
    p.reject(new Error('Apple Intelligence sidecar stopped'));
  }
  pending.clear();
  stdoutBuffer = '';
}

function ensureChild(): Promise<ChildProcessWithoutNullStreams> {
  if (child && !child.killed) return Promise.resolve(child);
  if (spawnPromise) return spawnPromise;

  const bin = resolveBinaryPath();
  if (!bin) {
    return Promise.reject(new Error('Apple Intelligence sidecar binary not found (binaries/apple-intelligence)'));
  }

  spawnPromise = new Promise((resolve, reject) => {
    let proc: ChildProcessWithoutNullStreams;
    try {
      proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] }) as ChildProcessWithoutNullStreams;
    } catch (err) {
      spawnPromise = null;
      reject(err);
      return;
    }

    child = proc;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      stdoutBuffer += chunk;
      if (stdoutBuffer.length > MAX_LINE_BUFFER) {
        stdoutBuffer = '';
        killChild();
        return;
      }
      let idx: number;
      while ((idx = stdoutBuffer.indexOf('\n')) !== -1) {
        const line = stdoutBuffer.slice(0, idx).trim();
        stdoutBuffer = stdoutBuffer.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as Record<string, any>;
          const id = Number(msg.id);
          const p = pending.get(id);
          if (p) {
            pending.delete(id);
            clearTimeout(p.timer);
            if (msg.ok) p.resolve(msg);
            else p.reject(new Error(String(msg.error || 'sidecar error')));
          }
        } catch {
          // non-JSON noise on stdout — ignore
        }
      }
    });
    proc.stderr.on('data', () => {
      // sidecar diagnostics — swallow to keep stdout protocol clean
    });
    proc.on('error', (err) => {
      killChild();
      reject(err);
    });
    proc.on('exit', () => {
      killChild();
    });

    // Give the process a moment to prove it started
    setTimeout(() => {
      if (child === proc) {
        spawnPromise = null;
        resolve(proc);
      }
    }, 50);
  });

  return spawnPromise;
}

async function request(payload: Record<string, any>, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Record<string, any>> {
  const proc = await ensureChild();
  const id = nextId++;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Apple Intelligence request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    pending.set(id, { resolve, reject, timer });
    try {
      proc.stdin.write(JSON.stringify({ ...payload, id }) + '\n');
    } catch (err) {
      pending.delete(id);
      clearTimeout(timer);
      killChild();
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export interface AppleIntelligenceStatus {
  available: boolean;
  binaryPath: string | null;
  reason?: string;
}

export async function getAppleIntelligenceStatus(forceRefresh = false): Promise<AppleIntelligenceStatus> {
  const binaryPath = resolveBinaryPath();
  if (!binaryPath) {
    return { available: false, binaryPath: null, reason: 'Sidecar binary not built' };
  }
  if (
    !forceRefresh &&
    availabilityCache &&
    Date.now() - availabilityCache.checkedAt < AVAILABILITY_TTL_MS
  ) {
    return {
      available: availabilityCache.available,
      binaryPath,
      reason: availabilityCache.reason,
    };
  }
  try {
    const res = await request({ cmd: 'availability' }, 10_000);
    availabilityCache = {
      available: Boolean(res.available),
      reason: res.reason ? String(res.reason) : undefined,
      checkedAt: Date.now(),
    };
  } catch (err) {
    availabilityCache = {
      available: false,
      reason: err instanceof Error ? err.message : String(err),
      checkedAt: Date.now(),
    };
  }
  return {
    available: availabilityCache.available,
    binaryPath,
    reason: availabilityCache.reason,
  };
}

export async function appleIntelligenceGenerate(params: {
  system?: string;
  prompt: string;
  timeoutMs?: number;
}): Promise<string> {
  const res = await request(
    { cmd: 'generate', system: params.system ?? '', prompt: params.prompt },
    params.timeoutMs ?? DEFAULT_TIMEOUT_MS
  );
  return String(res.text ?? '');
}

export function stopAppleIntelligenceSidecar(): void {
  killChild();
}
