#!/bin/sh
# Apply DB schema on start. Fail-closed: si el push requiere pérdida de datos
# o la DB no responde, el contenedor NO arranca (mejor caído que corrupto).
cd /app/backend
echo "=== Prisma db push (fail-closed, con reintentos) ==="
ATTEMPT=1
MAX_ATTEMPTS=3
until npx prisma db push --skip-generate; do
  if [ "$ATTEMPT" -ge "$MAX_ATTEMPTS" ]; then
    echo "ERROR: prisma db push falló tras $MAX_ATTEMPTS intentos o requiere --accept-data-loss. Revisá el schema y aplicá los cambios manualmente. No se inicia el servidor."
    exit 1
  fi
  echo "DB no disponible o push falló (intento $ATTEMPT/$MAX_ATTEMPTS). Reintentando en 5s..."
  ATTEMPT=$((ATTEMPT + 1))
  sleep 5
done
echo "=== Starting server ==="
exec node /app/backend/dist/index.js
