// src/lib/auth.js
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { startGoogleAuth, googleCallback, linkSqlAfterGoogle } from '../controllers/googleOidc.controller.js';

export const authRouter = Router();

// старт авторизации Google
authRouter.get('/auth/oidc/google', startGoogleAuth);
// колбэк от Google
authRouter.get('/auth/oidc/google/callback', googleCallback);
// привязка SQL после Google (SPA отправляет POST)
authRouter.post('/auth/oidc/link-sql', linkSqlAfterGoogle);

const { JWT_SECRET = 'dev', JWT_EXPIRES = '8h' } = process.env;

// ----- JWT -----
export function signSession(sid, login) {
  return jwt.sign({ sid, login }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}
export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

// ----- 2FA crypto (AES-256-GCM для секрета TOTP) -----
function getEncKey() {
  const raw = process.env.TOTP_ENC_KEY || '';
  if (!raw || raw.length !== 64) {
    throw new Error('TOTP_ENC_KEY must be a 32-byte hex string (64 hex chars)');
  }
  return Buffer.from(raw, 'hex');
}

export function encryptSecret(plain) {
  const ENC_KEY = getEncKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { cipher: Buffer.concat([enc, tag]), iv };
}

export function decryptSecret(cipherBuf, iv) {
  const ENC_KEY = getEncKey();
  const enc = cipherBuf.subarray(0, cipherBuf.length - 16);
  const tag = cipherBuf.subarray(cipherBuf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, iv);
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
  return dec.toString('utf8');
}

export function sha256Buf(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest();
}
