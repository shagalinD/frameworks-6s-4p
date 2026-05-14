# Установка зависимостей

npm install

# Запуск сервера

npm start

# Тестовый запрос - успешное бронирование

curl -X POST http://localhost:3000/api/booking \
 -H "Content-Type: application/json" \
 -d '{
"processKey": "meeting-123",
"idempotencyKey": "req-001",
"event": "ПринятьЗаявку"
}'

# Продолжение процесса

curl -X POST http://localhost:3000/api/booking \
 -H "Content-Type: application/json" \
 -d '{
"processKey": "meeting-123",
"idempotencyKey": "req-002",
"event": "Забронировать"
}'

# Повторный запрос с тем же idempotencyKey (будет проигнорирован)

curl -X POST http://localhost:3000/api/booking \
 -H "Content-Type: application/json" \
 -d '{
"processKey": "meeting-123",
"idempotencyKey": "req-002",
"event": "Забронировать"
}'

# Проверка метрик

curl http://localhost:3000/metrics

# Проверки здоровья

curl http://localhost:3000/health/live
curl http://localhost:3000/health/ready
