// src/lib/httpErrors.js
export const HttpError = (status, message) => {
  const err = new Error(message);
  err.status = status;
  return err;
};
export const BadRequest = (m='Bad Request') => HttpError(400, m);
export const NotFound  = (m='Not Found')    => HttpError(404, m);
export const Conflict  = (m='Conflict')     => HttpError(409, m);
