import express from 'express';
import { getDatabase } from '../db/connection.js';
import { hashPassword, verifyPassword, signToken, requireAuth } from '../utils/auth.js';
import { logger } from '../utils/logger.js';

const router = express.Router();

/**
 * POST /api/auth/login
 * Body: { email, password }
 * Returns: { token, user: { id, email, role } }
 */
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'email and password are required' });
  }

  try {
    const db = getDatabase();
    const user = await db.collection('users').findOne({ email: email.toLowerCase() });

    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = signToken({ id: user._id.toString(), email: user.email, role: user.role });
    logger.info({ email }, 'User logged in');
    res.json({ token, user: { id: user._id, email: user.email, role: user.role } });
  } catch (error) {
    logger.error(error, 'Login error');
    res.status(500).json({ error: 'Login failed' });
  }
});

/**
 * POST /api/auth/register
 * First user created becomes admin automatically.
 * Subsequent registrations require an existing admin to invite.
 * Body: { email, password }
 */
router.post('/register', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password || password.length < 8) {
    return res.status(400).json({ error: 'Valid email and password (8+ chars) required' });
  }

  try {
    const db = getDatabase();
    const usersCollection = db.collection('users');

    const existing = await usersCollection.findOne({ email: email.toLowerCase() });
    if (existing) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const userCount = await usersCollection.countDocuments();
    const role = userCount === 0 ? 'admin' : 'user';

    const passwordHash = await hashPassword(password);
    const result = await usersCollection.insertOne({
      email: email.toLowerCase(),
      passwordHash,
      role,
      createdAt: new Date(),
    });

    const token = signToken({ id: result.insertedId.toString(), email: email.toLowerCase(), role });
    logger.info({ email, role }, 'User registered');
    res.status(201).json({ token, user: { id: result.insertedId, email: email.toLowerCase(), role } });
  } catch (error) {
    logger.error(error, 'Registration error');
    res.status(500).json({ error: 'Registration failed' });
  }
});

/**
 * GET /api/auth/me
 * Returns current user from token
 */
router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

export default router;
