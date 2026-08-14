import 'dotenv/config';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { connectDatabase, disconnectDatabase } from '../db/connection.js';

const COLLECTIONS = Object.freeze([
  'products',
  'marketplace_offers',
  'delivery_quotes',
  'search_cache',
  'scraper_cache',
  'shipping_cache',
  'discovery_cache',
  'resolution_cache',
  'refresh_jobs',
  'hot_queries',
]);

function arg(name) {
  return process.argv.includes(name);
}

async function exportCollection(db, collectionName, backupDir) {
  const outPath = path.join(backupDir, `${collectionName}.jsonl`);
  const stream = createWriteStream(outPath, { encoding: 'utf8' });
  const cursor = db.collection(collectionName).find({});
  let count = 0;
  try {
    for await (const doc of cursor) {
      stream.write(`${JSON.stringify(doc)}\n`);
      count += 1;
    }
  } finally {
    await new Promise((resolve, reject) => {
      stream.end((err) => (err ? reject(err) : resolve()));
    });
  }
  return count;
}

async function main() {
  const confirmed = arg('--yes');
  const skipBackup = arg('--skip-backup');
  if (!confirmed) {
    console.log('Dry run only. Re-run with --yes to reset derived catalog collections.');
  }

  const db = await connectDatabase();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.resolve(process.cwd(), 'backups', `catalog-reset-${timestamp}`);

  if (confirmed && !skipBackup) {
    await mkdir(backupDir, { recursive: true });
    console.log(`Backing up catalog collections to ${backupDir}`);
  }

  const summary = [];
  for (const collectionName of COLLECTIONS) {
    const collection = db.collection(collectionName);
    const before = await collection.countDocuments();
    let backedUp = 0;
    let deleted = 0;

    if (confirmed && !skipBackup) {
      backedUp = await exportCollection(db, collectionName, backupDir);
    }

    if (confirmed) {
      const result = await collection.deleteMany({});
      deleted = result.deletedCount || 0;
    }

    summary.push({ collection: collectionName, before, backedUp, deleted });
  }

  console.table(summary);
  await disconnectDatabase();
}

main().catch(async (error) => {
  console.error(error);
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});
