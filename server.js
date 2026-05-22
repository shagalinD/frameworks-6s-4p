// server.js
const express = require('express')
const {
  processEvent,
  isServiceDegraded,
  setDegraded,
} = require('./src/handlers')
const { getMetrics } = require('./src/metrics')
const { log } = require('./src/logger')
const { getAllProcesses } = require('./src/storage')

const app = express()
app.use(express.json())

// Генерация correlationId, если не передан
app.use((req, res, next) => {
  req.correlationId =
    req.headers['x-correlation-id'] ||
    `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
  next()
})

// POST /api/booking
app.post('/api/booking', (req, res) => {
  const { processKey, idempotencyKey, event } = req.body
  const correlationId = req.correlationId

  if (!processKey || !idempotencyKey || !event) {
    log(
      'ERROR',
      'Невалидный запрос: отсутствуют обязательные поля',
      correlationId,
      { body: req.body },
    )
    return res
      .status(400)
      .json({
        error: 'Missing required fields: processKey, idempotencyKey, event',
      })
  }

  const result = processEvent(processKey, idempotencyKey, event, correlationId)

  const response = {
    correlationId,
    processKey,
    state: result.state,
    processed: !result.wasDuplicate,
    ...(result.wasDuplicate && { message: 'Duplicate event ignored' }),
    ...(result.wasCompensated && {
      message: 'Compensation performed due to failure',
    }),
    ...(result.error && { error: 'Transition failed' }),
  }

  log('INFO', 'Отправлен ответ клиенту', correlationId, response)
  res.json(response)
})

// GET /api/booking/:processKey
app.get('/api/booking/:processKey', (req, res) => {
  const { processKey } = req.params
  const { getAllProcesses } = require('./src/storage')
  const process = getAllProcesses().get(processKey)
  if (!process) {
    return res.status(404).json({ error: 'Process not found' })
  }
  res.json({
    processKey,
    state: process.state,
    correlationId: req.correlationId,
  })
})

// Liveness probe
app.get('/health/live', (req, res) => {
  res.status(200).json({ status: 'alive', timestamp: new Date().toISOString() })
})

// Readiness probe
app.get('/health/ready', (req, res) => {
  if (isServiceDegraded()) {
    res
      .status(503)
      .json({ status: 'not ready', reason: 'critical degradation' })
  } else {
    res
      .status(200)
      .json({ status: 'ready', timestamp: new Date().toISOString() })
  }
})

// Metrics endpoint
app.get('/metrics', (req, res) => {
  const metrics = getMetrics()
  res.json(metrics)
})

// Admin reset
app.post('/admin/reset-degradation', (req, res) => {
  setDegraded(false)
  log('INFO', 'Сброшен флаг критической деградации', 'admin')
  res.json({ status: 'degradation flag reset' })
})

const PORT = process.env.PORT || 3000
app.listen(PORT, () => {
  console.log(`Booking service running on port ${PORT}`)
  console.log(`Liveness: http://localhost:${PORT}/health/live`)
  console.log(`Readiness: http://localhost:${PORT}/health/ready`)
  console.log(`Metrics: http://localhost:${PORT}/metrics`)
})
