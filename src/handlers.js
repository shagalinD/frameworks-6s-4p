// src/handlers.js
const { STATES, transition } = require('./stateMachine')
const {
  getProcess,
  setProcess,
  getCompensationData,
  setCompensationData,
} = require('./storage')
const { log } = require('./logger')
const {
  incrementSuccess,
  incrementError,
  incrementDuplicate,
  recordLatency,
} = require('./metrics')
const { compensate } = require('./compensation')

// Флаг критической деградации (может быть вынесен в отдельный модуль, но для простоты оставим здесь)
let isDegraded = false

function setDegraded(flag) {
  isDegraded = flag
}

function isServiceDegraded() {
  return isDegraded
}

function processEvent(processKey, idempotencyKey, event, correlationId) {
  const startTime = Date.now()
  log('INFO', `Получено событие: ${event}`, correlationId, {
    processKey,
    idempotencyKey,
  })

  let process = getProcess(processKey)
  if (!process) {
    process = {
      state: STATES.NEW,
      idempotencyKeys: new Set(),
      correlationId,
    }
    setProcess(processKey, process)
    log('INFO', 'Создан новый процесс', correlationId, {
      processKey,
      initialState: STATES.NEW,
    })
  }

  // Идемпотентность
  if (process.idempotencyKeys.has(idempotencyKey)) {
    log(
      'WARN',
      'Повторная доставка события, состояние не меняется',
      correlationId,
      {
        processKey,
        idempotencyKey,
        currentState: process.state,
      },
    )
    incrementDuplicate()
    recordLatency('idempotent_reject', startTime)
    return { state: process.state, wasDuplicate: true }
  }

  const transitionResult = transition(process.state, event)

  // Обработка сбоя на шаге ВыдатьДоступ (имитация 50% ошибки)
  if (transitionResult && transitionResult.needsCompensation) {
    const fail = Math.random() < 0.5 // имитация сбоя
    if (fail) {
      log(
        'ERROR',
        'Сбой на шаге ВыдатьДоступ, запуск компенсации',
        correlationId,
        { processKey },
      )
      const newState = compensate(processKey, correlationId)
      process.state = newState
      process.idempotencyKeys.add(idempotencyKey)
      recordLatency('compensation', startTime)
      return { state: newState, wasCompensated: true }
    } else {
      // Удачно прошли шаг выдачи доступа
      const newState = STATES.ACCESS_GRANTED
      const oldState = process.state
      process.state = newState
      process.idempotencyKeys.add(idempotencyKey)
      log(
        'INFO',
        `Переход состояния: ${oldState} -> ${newState}`,
        correlationId,
        { processKey, event },
      )
      incrementSuccess()
      recordLatency(event, startTime)
      return { state: newState, success: true }
    }
  }

  if (transitionResult && typeof transitionResult === 'string') {
    // Обычный успешный переход
    const oldState = process.state
    const newState = transitionResult
    process.state = newState
    process.idempotencyKeys.add(idempotencyKey)

    log(
      'INFO',
      `Переход состояния: ${oldState} -> ${newState}`,
      correlationId,
      { processKey, event },
    )

    // При бронировании ресурса сохраняем данные для компенсации
    if (newState === STATES.RESOURCE_BOOKED) {
      const roomId = `room_${Math.floor(Math.random() * 100)}`
      setCompensationData(processKey, { roomId })
      log(
        'INFO',
        'Ресурс забронирован, сохранены данные для компенсации',
        correlationId,
        { processKey, roomId },
      )
    }

    incrementSuccess()
    recordLatency(event, startTime)
    return { state: newState, success: true }
  }

  // Недопустимый переход
  log(
    'ERROR',
    `Недопустимый переход: ${process.state} + ${event}`,
    correlationId,
    { processKey },
  )
  process.state = STATES.ERROR
  process.idempotencyKeys.add(idempotencyKey)
  incrementError()
  recordLatency('error', startTime)

  // Критическая деградация
  const { getMetrics } = require('./metrics')
  if (getMetrics().errorTransitions > 10) {
    setDegraded(true)
    log('ERROR', 'Критическая деградация: слишком много ошибок', correlationId)
  }

  return { state: STATES.ERROR, error: true }
}

module.exports = { processEvent, isServiceDegraded, setDegraded }
