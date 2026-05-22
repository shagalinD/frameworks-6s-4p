// src/compensation.js
const { STATES } = require('./stateMachine')
const { getCompensationData, deleteCompensationData } = require('./storage')
const { log } = require('./logger')
const { incrementCompensation } = require('./metrics')

function compensate(processKey, correlationId) {
  log('INFO', 'Выполнение компенсации: отмена брони ресурса', correlationId, {
    processKey,
  })

  const compData = getCompensationData(processKey)
  if (compData) {
    log(
      'INFO',
      `Отменена бронь: переговорка ${compData.roomId}`,
      correlationId,
      { processKey },
    )
    deleteCompensationData(processKey)
  }

  incrementCompensation()
  log('INFO', 'Компенсация выполнена успешно', correlationId, { processKey })
  return STATES.COMPENSATION_DONE
}

module.exports = { compensate }
