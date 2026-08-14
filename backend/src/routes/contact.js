import express from 'express';
import rateLimit from 'express-rate-limit';
import { getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

const router = express.Router();

// Stricter rate limit on contact form to prevent spam
const contactLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // 5 messages per IP per hour
  message: { error: 'Too many messages from this IP, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const VALID_SUBJECTS = ['general', 'feedback', 'bug', 'partnership', 'press', 'other'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/contact
 * Receive a contact-form submission.
 * Body: { name, email, subject, message, locale? }
 */
router.post('/', contactLimiter, async (req, res) => {
  const { name, email, subject, message, locale } = req.body || {};

  // Validation
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 120) {
    return res.status(400).json({ error: 'Invalid name' });
  }
  if (typeof email !== 'string' || !EMAIL_RE.test(email) || email.length > 200) {
    return res.status(400).json({ error: 'Invalid email' });
  }
  if (typeof subject !== 'string' || !VALID_SUBJECTS.includes(subject)) {
    return res.status(400).json({ error: 'Invalid subject' });
  }
  if (typeof message !== 'string' || message.trim().length < 10 || message.trim().length > 5000) {
    return res.status(400).json({ error: 'Message must be 10–5000 characters' });
  }

  // Honeypot — if a hidden field comes back populated, drop silently
  if (req.body.website) {
    logger.warn({ ip: req.ip }, 'Contact honeypot triggered, dropping submission');
    return res.status(200).json({ success: true });
  }

  try {
    const db = getDatabase();
    const doc = {
      name: name.trim(),
      email: email.toLowerCase().trim(),
      subject,
      message: message.trim(),
      locale: typeof locale === 'string' && locale.length <= 5 ? locale : null,
      ip: req.ip,
      userAgent: req.get('user-agent') || null,
      createdAt: new Date(),
      handled: false,
    };

    await db.collection('contact_messages').insertOne(doc);

    logger.info({ email: doc.email, subject: doc.subject, locale: doc.locale }, 'Contact message received');
    res.status(201).json({ success: true });
  } catch (error) {
    logger.error(error, 'Contact submission error');
    res.status(500).json({ error: 'Failed to submit message' });
  }
});

export default router;
