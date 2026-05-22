// src/logger.js
function log(level, message, correlationId, extra = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    correlationId: correlationId || 'unknown',
    message,
    ...extra,
  }
  console.log(JSON.stringify(entry))
}

module.exports = { log }
