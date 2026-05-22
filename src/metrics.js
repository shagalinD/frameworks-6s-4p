// src/metrics.js
let metrics = {
  successTransitions: 0,
  errorTransitions: 0,
  duplicateDeliveries: 0,
  compensations: 0,
  stepLatencies: [], // { step, latency, timestamp }
}

function incrementSuccess() {
  metrics.successTransitions++
}

function incrementError() {
  metrics.errorTransitions++
}

function incrementDuplicate() {
  metrics.duplicateDeliveries++
}

function incrementCompensation() {
  metrics.compensations++
}

function recordLatency(step, startTime) {
  const latency = Date.now() - startTime
  metrics.stepLatencies.push({ step, latency, timestamp: Date.now() })
  if (metrics.stepLatencies.length > 100) metrics.stepLatencies.shift()
}

function getMetrics() {
  const avgLatency = metrics.stepLatencies.length
    ? metrics.stepLatencies.reduce((s, i) => s + i.latency, 0) /
      metrics.stepLatencies.length
    : 0
  return {
    ...metrics,
    averageLatencyMs: Math.round(avgLatency),
    recentLatencies: metrics.stepLatencies.slice(-10),
  }
}

function resetMetrics() {
  metrics = {
    successTransitions: 0,
    errorTransitions: 0,
    duplicateDeliveries: 0,
    compensations: 0,
    stepLatencies: [],
  }
}

module.exports = {
  incrementSuccess,
  incrementError,
  incrementDuplicate,
  incrementCompensation,
  recordLatency,
  getMetrics,
  resetMetrics,
}
