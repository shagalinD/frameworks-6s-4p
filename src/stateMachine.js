// src/stateMachine.js
const STATES = {
  NEW: 'Новый',
  REQUEST_ACCEPTED: 'ЗаявкаПринята',
  RESOURCE_BOOKED: 'РесурсЗабронирован',
  ACCESS_GRANTED: 'ДоступВыдан',
  COMPLETED: 'Завершён',
  COMPENSATION_DONE: 'КомпенсацияВыполнена',
  ERROR: 'Ошибка',
}

function transition(state, event) {
  switch (state) {
    case STATES.NEW:
      if (event === 'ПринятьЗаявку') return STATES.REQUEST_ACCEPTED
      break
    case STATES.REQUEST_ACCEPTED:
      if (event === 'Забронировать') return STATES.RESOURCE_BOOKED
      break
    case STATES.RESOURCE_BOOKED:
      if (event === 'ВыдатьДоступ') {
        // Возвращаем специальный маркер, указывающий на необходимость компенсации
        // без смены состояния. Реальную проверку сбоя сделаем в обработчике.
        return { needsCompensation: true, newState: null }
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

module.exports = { STATES, transition }
