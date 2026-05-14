// server.js
const express = require('express')

const app = express()
app.use(express.json())

// ==================== ХРАНИЛИЩА ====================
// Хранилище процессов: ключ процесса -> { state, idempotencyKeys, correlationId }
const processes = new Map()

// Хранилище компенсаций: ключ процесса -> данные для отката
const compensations = new Map()

// Флаг критической деградации (для readiness probe)
let isDegraded = false

// ==================== МЕТРИКИ ====================
let metrics = {
  successTransitions: 0,
  errorTransitions: 0,
  duplicateDeliveries: 0,
  compensations: 0,
  stepLatencies: [], // грубая оценка задержки по шагам
}

function recordLatency(step, startTime) {
  const latency = Date.now() - startTime
  metrics.stepLatencies.push({ step, latency, timestamp: Date.now() })
  // Оставляем только последние 100 записей
  if (metrics.stepLatencies.length > 100) metrics.stepLatencies.shift()
}

// ==================== ЖУРНАЛИРОВАНИЕ ====================
function log(level, message, correlationId, extra = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    correlationId,
    message,
    ...extra,
  }
  console.log(JSON.stringify(entry))
}

// ==================== МАШИНА СОСТОЯНИЙ ====================
const STATES = {
  NEW: 'Новый',
  REQUEST_ACCEPTED: 'ЗаявкаПринята',
  RESOURCE_BOOKED: 'РесурсЗабронирован',
  ACCESS_GRANTED: 'ДоступВыдан',
  COMPLETED: 'Завершён',
  COMPENSATION_DONE: 'КомпенсацияВыполнена',
  ERROR: 'Ошибка',
}

// Переходы машины состояний
function transition(state, event, processKey, correlationId) {
  switch (state) {
    case STATES.NEW:
      if (event === 'ПринятьЗаявку') return STATES.REQUEST_ACCEPTED
      break
    case STATES.REQUEST_ACCEPTED:
      if (event === 'Забронировать') return STATES.RESOURCE_BOOKED
      break
    case STATES.RESOURCE_BOOKED:
      if (event === 'ВыдатьДоступ') {
        // Имитация сбоя на шаге ВыдатьДоступ (50% вероятность)
        if (Math.random() < 0.5) {
          log(
            'WARN',
            'Сбой на шаге ВыдатьДоступ, требуется компенсация',
            correlationId,
            { processKey, event },
          )
          return { needsCompensation: true, state: null }
        }
        return STATES.ACCESS_GRANTED
      }
      break
    case STATES.ACCESS_GRANTED:
      if (event === 'Завершить') return STATES.COMPLETED
      break
    default:
      return null
  }
  return null
}

// Компенсация: отмена брони ресурса
function compensate(processKey, correlationId) {
  log('INFO', 'Выполнение компенсации: отмена брони ресурса', correlationId, {
    processKey,
  })

  if (compensations.has(processKey)) {
    const compData = compensations.get(processKey)
    log(
      'INFO',
      `Отменена бронь: переговорка ${compData.roomId}`,
      correlationId,
      { processKey },
    )
    compensations.delete(processKey)
  }

  metrics.compensations++
  log('INFO', 'Компенсация выполнена успешно', correlationId, { processKey })
  return STATES.COMPENSATION_DONE
}

// ==================== ОБНОВЛЕНИЕ МЕТРИК ====================
function updateMetrics(success, isDuplicate = false, isCompensation = false) {
  if (isDuplicate) {
    metrics.duplicateDeliveries++
  } else if (isCompensation) {
    metrics.compensations++
  } else if (success) {
    metrics.successTransitions++
  } else {
    metrics.errorTransitions++
  }
}

// ==================== ОБРАБОТКА СОБЫТИЯ ====================
function processEvent(processKey, idempotencyKey, event, correlationId) {
  const startTime = Date.now()
  log('INFO', `Получено событие: ${event}`, correlationId, {
    processKey,
    idempotencyKey,
  })

  // Получаем или создаём процесс
  let process = processes.get(processKey)
  if (!process) {
    process = {
      state: STATES.NEW,
      idempotencyKeys: new Set(),
      correlationId,
    }
    processes.set(processKey, process)
    log('INFO', 'Создан новый процесс', correlationId, {
      processKey,
      initialState: STATES.NEW,
    })
  }

  // Проверка идемпотентности
  if (process.idempotencyKeys.has(idempotencyKey)) {
    log(
      'WARN',
      'Повторная доставка события, состояние не меняется',
      correlationId,
      { processKey, idempotencyKey, currentState: process.state },
    )
    updateMetrics(true, true)
    recordLatency('idempotent_reject', startTime)
    return { state: process.state, wasDuplicate: true }
  }

  // Выполняем переход
  const result = transition(process.state, event, processKey, correlationId)

  // Обработка результата перехода
  if (result && result.needsCompensation) {
    // Сбой на шаге ВыдатьДоступ -> компенсация
    log(
      'ERROR',
      'Сбой на шаге ВыдатьДоступ, запуск компенсации',
      correlationId,
      { processKey },
    )

    const newState = compensate(processKey, correlationId)
    process.state = newState
    process.idempotencyKeys.add(idempotencyKey)

    updateMetrics(false, false, true)
    recordLatency('compensation', startTime)

    return { state: newState, wasCompensated: true }
  }

  if (result && typeof result === 'string') {
    // Успешный переход
    const oldState = process.state
    process.state = result
    process.idempotencyKeys.add(idempotencyKey)

    log('INFO', `Переход состояния: ${oldState} -> ${result}`, correlationId, {
      processKey,
      event,
    })

    // Если перешли в состояние РесурсЗабронирован, сохраняем данные для возможной компенсации
    if (result === STATES.RESOURCE_BOOKED) {
      compensations.set(processKey, {
        roomId: `room_${Math.floor(Math.random() * 100)}`,
      })
      log(
        'INFO',
        'Ресурс забронирован, сохранены данные для компенсации',
        correlationId,
        { processKey },
      )
    }

    updateMetrics(true)
    recordLatency(event, startTime)

    return { state: result, success: true }
  }

  // Необработанный переход -> ошибка
  log(
    'ERROR',
    `Недопустимый переход: ${process.state} + ${event}`,
    correlationId,
    { processKey },
  )
  process.state = STATES.ERROR
  process.idempotencyKeys.add(idempotencyKey)

  updateMetrics(false)
  recordLatency('error', startTime)

  // При критической деградации активируем флаг для readiness probe
  if (metrics.errorTransitions > 10) {
    isDegraded = true
    log('ERROR', 'Критическая деградация: слишком много ошибок', correlationId)
  }

  return { state: STATES.ERROR, error: true }
}

// ==================== HTTP ENDPOINTS ====================

// Основной эндпоинт обработки событий бронирования
app.post('/api/booking', (req, res) => {
  const { processKey, idempotencyKey, event } = req.body
  const correlationId =
    req.headers['x-correlation-id'] ||
    `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`

  // Валидация
  if (!processKey || !idempotencyKey || !event) {
    log(
      'ERROR',
      'Невалидный запрос: отсутствуют обязательные поля',
      correlationId,
      { body: req.body },
    )
    return res.status(400).json({
      error: 'Missing required fields: processKey, idempotencyKey, event',
    })
  }

  // Обработка события
  const result = processEvent(processKey, idempotencyKey, event, correlationId)

  // Формируем ответ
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

// Эндпоинт для получения состояния процесса
app.get('/api/booking/:processKey', (req, res) => {
  const { processKey } = req.params
  const correlationId = `get-${Date.now()}`

  const process = processes.get(processKey)
  if (!process) {
    log('WARN', 'Процесс не найден', correlationId, { processKey })
    return res.status(404).json({ error: 'Process not found' })
  }

  res.json({
    processKey,
    state: process.state,
    correlationId,
  })
})

// Liveness Probe (проверка живости) - всегда успешна при работе процесса
app.get('/health/live', (req, res) => {
  res.status(200).json({ status: 'alive', timestamp: new Date().toISOString() })
})

// Readiness Probe (проверка готовности) - неуспешна при критической деградации
app.get('/health/ready', (req, res) => {
  if (isDegraded) {
    res
      .status(503)
      .json({ status: 'not ready', reason: 'critical degradation' })
  } else {
    res
      .status(200)
      .json({ status: 'ready', timestamp: new Date().toISOString() })
  }
})

// Эндпоинт для получения метрик
app.get('/metrics', (req, res) => {
  const avgLatency =
    metrics.stepLatencies.length > 0
      ? metrics.stepLatencies.reduce((sum, item) => sum + item.latency, 0) /
        metrics.stepLatencies.length
      : 0

  res.json({
    successTransitions: metrics.successTransitions,
    errorTransitions: metrics.errorTransitions,
    duplicateDeliveries: metrics.duplicateDeliveries,
    compensations: metrics.compensations,
    averageLatencyMs: Math.round(avgLatency),
    recentLatencies: metrics.stepLatencies.slice(-10),
    activeProcesses: processes.size,
    isDegraded,
  })
})

// Эндпоинт для ручного сброса деградации (для тестирования)
app.post('/admin/reset-degradation', (req, res) => {
  isDegraded = false
  log('INFO', 'Сброшен флаг критической деградации', 'admin')
  res.json({ status: 'degradation flag reset' })
})

// ==================== ЗАПУСК СЕРВЕРА ====================
const PORT = process.env.PORT || 3000
app.listen(PORT, () => {
  console.log(`Booking service running on port ${PORT}`)
  console.log(`Liveness probe: http://localhost:${PORT}/health/live`)
  console.log(`Readiness probe: http://localhost:${PORT}/health/ready`)
  console.log(`Metrics: http://localhost:${PORT}/metrics`)
})
