// src/middlewares/requireAdmin.js
export function requireAdmin(req, res, next) {
  const admin = req.auth?.session?.admin === true;
  if (!admin) return res.status(403).json({ error: 'Admin only' });
  next();
}
