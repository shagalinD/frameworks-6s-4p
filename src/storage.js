// src/storage.js
// Хранилище процессов: ключ -> { state, idempotencyKeys (Set), correlationId }
const processes = new Map()
// Хранилище компенсаций: ключ -> данные для отката (например, roomId)
const compensations = new Map()

function getProcess(processKey) {
  return processes.get(processKey)
}

function setProcess(processKey, data) {
  processes.set(processKey, data)
}

function deleteProcess(processKey) {
  processes.delete(processKey)
}

function getCompensationData(processKey) {
  return compensations.get(processKey)
}

function setCompensationData(processKey, data) {
  compensations.set(processKey, data)
}

function deleteCompensationData(processKey) {
  compensations.delete(processKey)
}

function getAllProcesses() {
  return processes
}

module.exports = {
  getProcess,
  setProcess,
  deleteProcess,
  getCompensationData,
  setCompensationData,
  deleteCompensationData,
  getAllProcesses,
}
