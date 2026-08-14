import express from 'express';
import Stripe from 'stripe';
import { logger } from '../utils/logger.js';

const router = express.Router();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

/**
 * POST /api/donate/create-intent
 * Create a Stripe payment intent for donations
 */
router.post('/create-intent', async (req, res) => {
  try {
    const { amount } = req.body;

    if (!amount || amount < 1 || amount > 999999) {
      return res.status(400).json({ error: 'Invalid amount' });
    }

    // Convert EUR to cents
    const amountCents = Math.round(amount * 100);

    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: 'eur',
      metadata: {
        source: 'donation',
        timestamp: new Date().toISOString(),
      },
    });

    res.json({
      clientSecret: paymentIntent.client_secret,
      id: paymentIntent.id,
    });
  } catch (error) {
    logger.error(error, 'Failed to create payment intent');
    res.status(500).json({ error: 'Failed to create payment intent' });
  }
});

/**
 * POST /api/donate/webhook
 * Stripe webhook to handle payment success
 */
router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];

  try {
    const event = stripe.webhooks.constructEvent(
      req.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );

    switch (event.type) {
      case 'payment_intent.succeeded':
        logger.info(`Donation received: ${event.data.object.amount / 100} EUR`);
        break;
      case 'payment_intent.payment_failed':
        logger.warn(`Donation failed: ${event.data.object.last_payment_error?.message}`);
        break;
    }

    res.json({ received: true });
  } catch (error) {
    logger.error(error, 'Webhook error');
    res.status(400).json({ error: 'Webhook error' });
  }
});

export default router;
