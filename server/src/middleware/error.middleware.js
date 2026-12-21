export function notFoundHandler(req, res) {
  res.status(404).json({
    error: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

export function errorHandler(err, _req, res, _next) {
  const status = err.statusCode || 500;
  const payload = {
    error: status >= 500 ? 'Internal server error' : err.message,
  };
  if (err.code && status < 500) {
    payload.code = err.code;
  }
  if (err.details && status < 500) {
    payload.details = err.details;
  }
  if (status >= 500) {
    console.error('[HTTP Error]', err);
  }
  res.status(status).json(payload);
}
