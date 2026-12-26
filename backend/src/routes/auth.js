// routes/auth.js: sign up, log in, log out, who am I.
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { one } from '../db.js';
import { checkPassword, clearSession, hashPassword, HttpError, requireUser, setSession } from '../security.js';

export const authRoutes = Router();
const slowDown = rateLimit({ windowMs: 15 * 60 * 1000, limit: config.production ? 20 : 1000, message: { error: 'Too many tries. Wait 15 minutes.' } });
const email = z.email().transform((value) => value.toLowerCase());
const fakeHash = await hashPassword('nobody has this password');

authRoutes.post('/signup', slowDown, async (req, res) => {
  const body = z.object({ email, name: z.string().trim().min(1).max(80), password: z.string().min(10).max(200) }).parse(req.body);
  const { n } = await one('SELECT count(*)::int AS n FROM users');
  if (n > 0 && !config.allowSignup) throw new HttpError(403, 'Sign up is closed on this server.');
  const user = await one(
    'INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING RETURNING id, email, name',
    [body.email, body.name, await hashPassword(body.password)]);
  if (!user) throw new HttpError(409, 'That email is already registered.');
  setSession(res, user.id);
  res.status(201).json(user);
});

authRoutes.post('/login', slowDown, async (req, res) => {
  const body = z.object({ email, password: z.string().max(200) }).parse(req.body);
  const user = await one('SELECT * FROM users WHERE email = $1', [body.email]);
  // Check a hash even when the user does not exist, so timing gives nothing away.
  const ok = await checkPassword(body.password, user?.password_hash || fakeHash);
  if (!user || !ok) throw new HttpError(401, 'Wrong email or password.');
  setSession(res, user.id);
  res.json({ id: user.id, email: user.email, name: user.name });
});

authRoutes.post('/logout', (req, res) => { clearSession(res); res.json({ ok: true }); });
authRoutes.get('/me', requireUser, (req, res) => res.json(req.user));
