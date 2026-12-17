# Cambios: tiempo extra (Copa / Super 8) y motivos de pérdida "Línea" e "Invasión"

## Tiempo extra
- Solo aplica a Copa y Super 8 (`supportsOvertime` en `domain/live.ts`).
- Si el partido está empatado al final del 2do tiempo, aparece el botón
  "Empate: pasar a tiempo extra (2 × 5')" en el marcador (desde el minuto 25 del 2T).
- Periodos: 3 = 1er tiempo extra (61–65'), 4 = 2do tiempo extra (66–70').
  Cada periodo dura 5 min (300 s). El reloj se limita a 300 s en el tiempo extra.
- El diálogo "Ajustar cronómetro" ofrece los periodos extra solo si la competición lo permite.
- Análisis: nuevo filtro "Tiempo extra" (solo si hay eventos > 60').
  El filtro "2do tiempo" ahora corta en 60' (antes incluía el tiempo extra).
- Evolución: momentos clave incluyen "Final TE" (70') si hubo tiempo extra; ejes y marcador de fin de tiempo reglamentario.
- Exclusiones: el tiempo absoluto se calcula con offsets por periodo (`halfOffsetSec`), así una 2' cometida en el tiempo extra se cuenta bien.

## Pérdidas: "Pisó la línea" e "Invasión"
- Nuevos motivos `line` (📏 Pisó la línea) e `invasion` (🚫 Invasión).
- Tras elegir el motivo, el selector de jugador muestra "¿Quién pisó la línea?" o "¿Quién invadió el área?".
- Aparecen en el desglose de pérdidas del análisis (`turnover-reason-breakdown`, `buildTurnoverBreakdown`).

## Pendiente / a verificar
- Sin definir: definición de empate con penales (no se modela).
- Si la base de datos tiene un CHECK sobre `turnover_reason` o `minute` (<=60), hace falta una migración.
  El repo no contiene esa restricción (ver db/schema.md), así que no se verificó contra producción.
- `player-load-match-page.tsx` y `player-match-detail-page.tsx` usan una lista vieja de motivos
  (`mal_pase`, `robo`…) que no coincide con `TurnoverReason`; no se tocó.
