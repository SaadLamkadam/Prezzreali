/**
 * Destination profiles — Malta address profiles used by the quote resolver.
 * Admin-only: there's typically one default Malta address.
 */

import express from 'express';
import { getDatabase } from '../db/connection.js';
import { requireAdmin } from '../utils/auth.js';
import { logger } from '../utils/logger.js';
import {
  MALTA_MARKETPLACE_PROFILES,
  MALTA_RESTRICTED_CATEGORIES,
} from '../config/maltaShippingRestrictions.js';

const router = express.Router();

router.get('/', async (req, res) => {
  if (req.query.admin !== '1') {
    return res.json({
      destination: { country: 'MT', name: 'Malta' },
      marketplaces: MALTA_MARKETPLACE_PROFILES,
      restrictedCategories: MALTA_RESTRICTED_CATEGORIES,
    });
  }

  return requireAdmin(req, res, async () => {
  try {
    const db = getDatabase();
    const profiles = await db.collection('destination_profiles').find({}).toArray();
    res.json(profiles);
  } catch (error) {
    logger.error(error, 'Fetch destinations error');
    res.status(500).json({ error: 'Failed to fetch destinations' });
  }
  });
});

router.post('/', requireAdmin, async (req, res) => {
  const { name, country, address, postcode, recipient, isDefault } = req.body;
  if (!name || country !== 'MT' || !address || !postcode) {
    return res.status(400).json({ error: 'name, country=MT, address, postcode required' });
  }

  try {
    const db = getDatabase();
    if (isDefault) {
      await db.collection('destination_profiles').updateMany(
        { country: 'MT', isDefault: true },
        { $set: { isDefault: false } }
      );
    }

    const result = await db.collection('destination_profiles').insertOne({
      name,
      country,
      address,
      postcode,
      recipient: recipient || null,
      isDefault: !!isDefault,
      createdAt: new Date(),
    });

    res.status(201).json({ _id: result.insertedId });
  } catch (error) {
    logger.error(error, 'Create destination error');
    res.status(500).json({ error: 'Failed to create destination' });
  }
});

export default router;
