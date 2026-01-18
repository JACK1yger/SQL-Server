import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const FILE = path.resolve('data/oidc-links.json');
if (!fs.existsSync(path.dirname(FILE))) fs.mkdirSync(path.dirname(FILE), { recursive: true });

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8') || '{}'); }
  catch { return {}; }
}
function save(db) { fs.writeFileSync(FILE, JSON.stringify(db, null, 2), 'utf8'); }

const db = load(); // shape: { "<googleSub>": { login, encPwd, salt, iv } }

const KEY_HEX = process.env.TOTP_ENC_KEY; // уже есть у тебя
function aesEncrypt(plain, saltHex) {
  const salt = Buffer.from(saltHex, 'hex');
  const key = Buffer.from(KEY_HEX, 'hex'); // 32 bytes
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const c = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { iv: iv.toString('hex'), tag: tag.toString('hex'), data: c.toString('hex') };
}
function aesDecrypt(enc, saltHex) {
  const key = Buffer.from(KEY_HEX, 'hex');
  const iv = Buffer.from(enc.iv, 'hex');
  const tag = Buffer.from(enc.tag, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const p = Buffer.concat([decipher.update(Buffer.from(enc.data, 'hex')), decipher.final()]);
  return p.toString('utf8');
}

export function linkGoogleToSql(googleSub, login, password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const enc = aesEncrypt(password, salt);
  db[googleSub] = { login, encPwd: enc, salt };
  save(db);
}

export function getLinkedSqlCreds(googleSub) {
  const rec = db[googleSub];
  if (!rec) return null;
  const password = aesDecrypt(rec.encPwd, rec.salt);
  return { login: rec.login, password };
}

export function unlinkGoogle(googleSub) {
  delete db[googleSub]; save(db);
}

export function hasLink(googleSub) {
  return !!db[googleSub];
}
