# StatzPro — instrucciones para Claude

## Deploy: siempre a `main`

El dueño del repo pidió que todo cambio terminado quede en `main` (Vercel
despliega Production desde `main`; las otras ramas solo generan Preview).
No hace falta pedir confirmación para mergear. Flujo:

1. Commit y push a la rama de trabajo.
2. Abrir PR a `main`.
3. Esperar que el check `Vercel` del commit del PR termine en `success`.
4. Mergear (merge commit) y confirmar que el deploy de Production de `main`
   salió en `success`.

Antes de pushear: `npx tsc -b`, `npx vitest run` y `npx vite build` en verde.
Si el preview falla, arreglarlo antes de mergear; nunca mergear en rojo.

## Base de datos

Supabase prod: `xakmuljnclgywxdmgaws`. Los cambios de SQL se versionan en
`db/migrations/` y el inventario está en `db/schema.md`.
