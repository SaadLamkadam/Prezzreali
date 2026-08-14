/**
 * One-shot seed script to make the system testable end-to-end:
 *
 *   1. Connect to MongoDB
 *   2. Create / ensure indexes
 *   3. Insert default Malta destination profile (Marsa General Post Office)
 *   4. Insert affiliate configs with the user's real Associates tag
 *   5. Insert one featured product so the homepage isn't empty
 *
 * Run with:  npm run seed
 */

import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

// Use the validated, env-driven tag set. Refuses to start in production
// without all 4 marketplace tags set; in dev uses a labelled placeholder.
import { AFFILIATE_TAGS } from '../config/affiliate.js';

// All four EU marketplaces share the same MT-region tag. If a future tag
// per marketplace is needed, swap to AFFILIATE_TAGS[marketplace] in the
// inserts below.
const AFFILIATE_TAG_EU = AFFILIATE_TAGS.DE;

// "Pick a random one or a post office — they all have the same prices."
// Marsa Mail Centre is the central Maltese sorting hub; representative address.
const MALTA_DESTINATION = {
  name: 'Malta default (Marsa Mail Centre)',
  country: 'MT',
  address: 'Mail Centre, Qormi Road, Marsa',
  postcode: 'MRS 1000',
  recipient: 'PrezzReali Test Profile',
  isDefault: true,
};

const AFFILIATE_CONFIGS = [
  { marketplace: 'DE', affiliate_tag: AFFILIATE_TAG_EU, enabled: true },
  { marketplace: 'IT', affiliate_tag: AFFILIATE_TAG_EU, enabled: true },
  { marketplace: 'FR', affiliate_tag: AFFILIATE_TAG_EU, enabled: true },
  { marketplace: 'ES', affiliate_tag: AFFILIATE_TAG_EU, enabled: true },
];

// No seed products. Real products must be added by pasting real Amazon URLs
// through the IngestByUrl form (or POST /api/products/ingest) so we never
// ship fabricated ASINs that 404 on Amazon.

async function seed() {
  await connectDatabase();
  const db = getDatabase();

  // Destination
  const existingDest = await db.collection('destination_profiles').findOne({
    country: 'MT',
    isDefault: true,
  });
  if (!existingDest) {
    await db.collection('destination_profiles').insertOne({
      ...MALTA_DESTINATION,
      createdAt: new Date(),
    });
    logger.info('✓ Inserted default Malta destination profile');
  } else {
    logger.info('• Default Malta destination already exists');
  }

  // Affiliate configs
  for (const config of AFFILIATE_CONFIGS) {
    await db.collection('affiliate_configs').updateOne(
      { marketplace: config.marketplace },
      { $set: { ...config, updatedAt: new Date() } },
      { upsert: true }
    );
  }
  logger.info('✓ Affiliate configs upserted');

  await disconnectDatabase();
  logger.info('✓ Seed complete');
}

seed().catch((err) => {
  logger.error(err, 'Seed failed');
  process.exit(1);
});
