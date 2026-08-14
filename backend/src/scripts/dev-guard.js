/**
 * Pre-flight guard for `npm run dev`. Prevents the multi-nodemon foot-gun
 * captured in TRUTH_REGISTRY (2026-04-30): if you start `npm run dev`
 * twice, the second nodemon spawns a child that fails to bind PORT but
 * keeps running its in-process refresh worker. Multiple workers compete
 * for the same Mongo queue with potentially DIFFERENT code snapshots,
 * which masks code edits and produces "I just fixed this why isn't it
 * fixed" rabbit holes.
 *
 * What this script does:
 *   1. If PORT is already bound, print a clear error and exit non-zero.
 *      (Stops the second instance before nodemon even starts.)
 *   2. If a stale dev-server.pid file points to a still-running node
 *      process, print its PID + start time and refuse to launch.
 *   3. Otherwise, write our PID to dev-server.pid (cleared on exit).
 *
 * The pid file lives at backend/.dev-server.pid (gitignored). Use
 *   FORCE=1 npm run dev
 * to bypass the guard if you genuinely intend a second worker.
 */

import 'dotenv/config';
import net from 'node:net';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const PORT = parseInt(process.env.PORT || '5001', 10);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PID_FILE = path.resolve(HERE, '..', '..', '.dev-server.pid');

function probePort(port) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (occupied) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch { /* ignore */ }
      resolve(occupied);
    };
    socket.setTimeout(500);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, '127.0.0.1');
  });
}

async function pidIsRunning(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0); // signal 0 = existence check, doesn't kill
    return true;
  } catch (err) {
    return err.code === 'EPERM'; // exists but not ours
  }
}

async function readPidFile() {
  try {
    const text = await fs.readFile(PID_FILE, 'utf8');
    const pid = parseInt(text.trim(), 10);
    return Number.isFinite(pid) ? pid : null;
  } catch {
    return null;
  }
}

async function main() {
  const force = process.env.FORCE === '1';

  // 1. Port check
  const portTaken = await probePort(PORT);
  if (portTaken && !force) {
    console.error(`\n[dev-guard] Port ${PORT} is already in use.`);
    console.error('[dev-guard] Another backend is likely running. Either:');
    console.error('[dev-guard]   - Stop it: lsof -ti:' + PORT + ' | xargs kill');
    console.error('[dev-guard]   - Or override: FORCE=1 npm run dev (will fight for the port)');
    process.exit(1);
  }

  // 2. Stale pid file check
  const pidFromFile = await readPidFile();
  if (pidFromFile && (await pidIsRunning(pidFromFile)) && !force) {
    console.error(`\n[dev-guard] Stale dev-server.pid points to running PID ${pidFromFile}.`);
    console.error('[dev-guard] Multiple workers will compete for the Mongo refresh queue with different code snapshots.');
    console.error('[dev-guard] Either:');
    console.error(`[dev-guard]   - kill ${pidFromFile}`);
    console.error(`[dev-guard]   - rm ${PID_FILE}`);
    console.error('[dev-guard]   - FORCE=1 npm run dev (proceed anyway)');
    process.exit(1);
  }

  // 3. Write our pid
  await fs.writeFile(PID_FILE, String(process.pid));

  // Clean up on exit
  const cleanup = async () => {
    try { await fs.unlink(PID_FILE); } catch { /* ignore */ }
  };
  process.once('exit', cleanup);
  process.once('SIGINT', () => { cleanup().finally(() => process.exit(130)); });
  process.once('SIGTERM', () => { cleanup().finally(() => process.exit(143)); });

  console.log(`[dev-guard] OK — single instance, pid ${process.pid}, port ${PORT}`);
}

main().catch((err) => {
  console.error('[dev-guard] crashed:', err?.message || err);
  process.exit(2);
});
