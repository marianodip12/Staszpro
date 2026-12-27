import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import {
  bookSlot,
  cancelMyBooking,
  formatSlotDay,
  formatSlotTime,
  groupByDay,
  listAvailableSlots,
  listMyBookings,
  type MyTrainingBooking,
  type TrainingSlot,
} from '@/lib/training-api';

const STATUS_LABELS: Record<MyTrainingBooking['status'], { label: string; cls: string }> = {
  booked:    { label: 'Reservada', cls: 'bg-blue-500/15 text-blue-300 border-blue-500/40' },
  done:      { label: 'Realizada', cls: 'bg-green-500/15 text-green-300 border-green-500/40' },
  cancelled: { label: 'Cancelada', cls: 'bg-surface-2 text-muted-fg border-border' },
};

const TIMEZONE = (() => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; }
})();

/**
 * Capacitaciones 1 a 1: el usuario elige un turno libre que cargó el admin,
 * deja el tema que quiere ver y recibe el link de la videollamada.
 */
export const TrainingPage = () => {
  const { user, isAnonymous } = useAuth();
  const [slots, setSlots] = useState<TrainingSlot[]>([]);
  const [bookings, setBookings] = useState<MyTrainingBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [s, b] = await Promise.all([listAvailableSlots(), listMyBookings()]);
      setSlots(s);
      setBookings(b);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar los turnos');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (user) void load(); }, [user, load]);

  const upcoming = useMemo(
    () => bookings.find((b) => b.status === 'booked' && new Date(b.starts_at).getTime() > Date.now()) ?? null,
    [bookings],
  );
  const history = useMemo(() => bookings.filter((b) => b.id !== upcoming?.id), [bookings, upcoming]);
  const days = useMemo(() => groupByDay(slots), [slots]);
  const selectedSlot = slots.find((s) => s.id === selected) ?? null;

  const handleBook = async () => {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await bookSlot(selected, topic);
      setSelected(null);
      setTopic('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo reservar');
      await load();
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async (b: MyTrainingBooking) => {
    if (!window.confirm('¿Cancelar la capacitación reservada?')) return;
    setError(null);
    try {
      await cancelMyBooking(b.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cancelar');
    }
  };

  return (
    <div className="space-y-5 max-w-3xl mx-auto pb-12">
      <div className="space-y-1">
        <h1 className="text-xl md:text-2xl font-bold">🎓 Capacitación 1 a 1</h1>
        <p className="text-sm text-muted-fg">
          Reservá una videollamada gratuita con el equipo de StatzPro para aprender a cargar partidos,
          leer las estadísticas o armar el análisis de tu equipo.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>
      )}

      {isAnonymous ? (
        <div className="rounded-xl border border-border bg-surface p-5 text-sm text-muted-fg">
          Para reservar una capacitación necesitás una cuenta con email. Registrate desde
          <span className="text-fg"> Mi Perfil</span> y volvé acá.
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center py-12 text-muted-fg text-sm">
          <span className="inline-block w-4 h-4 rounded-full border-2 border-primary border-t-transparent animate-spin mr-2" />
          Cargando…
        </div>
      ) : (
        <>
          {upcoming ? (
            <section className="rounded-xl border border-primary/40 bg-primary/10 p-4 md:p-5 space-y-3">
              <div className="text-[10px] uppercase tracking-widest text-primary font-semibold">Tu próxima capacitación</div>
              <div>
                <div className="text-lg font-semibold capitalize">{formatSlotDay(upcoming.starts_at)}</div>
                <div className="text-sm text-muted-fg">
                  {formatSlotTime(upcoming.starts_at)} hs · {upcoming.duration_min} min
                  {TIMEZONE && <span> · hora de {TIMEZONE}</span>}
                </div>
              </div>
              {upcoming.topic && (
                <p className="text-sm"><span className="text-muted-fg">Tema:</span> {upcoming.topic}</p>
              )}
              {upcoming.meeting_url && /^https?:\/\//i.test(upcoming.meeting_url) ? (
                <a
                  href={upcoming.meeting_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 h-11 px-4 rounded-md bg-primary text-primary-fg text-sm font-medium hover:bg-primary/90"
                >
                  🎥 Entrar a la videollamada
                </a>
              ) : (
                <p className="text-xs text-muted-fg">
                  El link de la videollamada va a aparecer acá antes de la capacitación.
                </p>
              )}
              <div>
                <Button variant="outline" size="sm" onClick={() => handleCancel(upcoming)}>
                  Cancelar reserva
                </Button>
              </div>
            </section>
          ) : (
            <section className="rounded-xl border border-border bg-surface p-4 md:p-5 space-y-4">
              <div className="flex items-baseline justify-between gap-2 flex-wrap">
                <h2 className="text-sm font-semibold">Elegí un turno</h2>
                {TIMEZONE && <span className="text-[11px] text-muted-fg">Horarios en {TIMEZONE}</span>}
              </div>

              {days.length === 0 ? (
                <div className="py-8 text-center text-sm text-muted-fg">
                  <div className="text-3xl mb-2">📅</div>
                  <p>No hay turnos disponibles por ahora.</p>
                  <p className="text-[11px] mt-1">Volvé en unos días o escribinos desde Soporte.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {days.map(([day, list]) => (
                    <div key={day} className="space-y-2">
                      <div className="text-xs font-medium text-muted-fg capitalize">{formatSlotDay(list[0].starts_at)}</div>
                      <div className="flex flex-wrap gap-2">
                        {list.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setSelected(s.id === selected ? null : s.id)}
                            title={s.note ?? undefined}
                            className={cn(
                              'h-11 px-4 rounded-md border text-sm font-medium transition-colors',
                              s.id === selected
                                ? 'bg-primary text-primary-fg border-primary'
                                : 'border-border bg-surface-2 hover:border-primary/60',
                            )}
                          >
                            {formatSlotTime(s.starts_at)}
                            <span className="ml-1 text-[10px] opacity-70">{s.duration_min}′</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {selectedSlot && (
                <div className="border-t border-border pt-4 space-y-3">
                  <p className="text-sm">
                    Turno elegido: <span className="font-semibold capitalize">{formatSlotDay(selectedSlot.starts_at)}</span>{' '}
                    a las <span className="font-semibold">{formatSlotTime(selectedSlot.starts_at)} hs</span>
                  </p>
                  {selectedSlot.note && <p className="text-xs text-muted-fg">{selectedSlot.note}</p>}
                  <div className="space-y-1.5">
                    <Label htmlFor="training-topic">¿Qué te gustaría ver? (opcional)</Label>
                    <textarea
                      id="training-topic"
                      value={topic}
                      onChange={(e) => setTopic(e.target.value)}
                      maxLength={500}
                      rows={3}
                      placeholder="Ej: cómo cargar un partido en vivo, leer el mapa de tiros, armar el staff…"
                      className="w-full rounded-md border border-border bg-surface-2 px-3 py-2 text-sm text-fg placeholder:text-muted-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                    />
                  </div>
                  <Button onClick={handleBook} disabled={saving}>
                    {saving ? 'Reservando…' : 'Confirmar reserva'}
                  </Button>
                </div>
              )}
            </section>
          )}

          {history.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs uppercase tracking-widest text-muted-fg">Historial</h2>
              <ul className="rounded-xl border border-border bg-surface divide-y divide-border/60">
                {history.map((b) => (
                  <li key={b.id} className="px-4 py-3 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <div className="capitalize">{formatSlotDay(b.starts_at)} · {formatSlotTime(b.starts_at)} hs</div>
                      {b.topic && <div className="text-xs text-muted-fg truncate">{b.topic}</div>}
                    </div>
                    <span className={cn('shrink-0 text-[10px] px-2 py-0.5 rounded border', STATUS_LABELS[b.status].cls)}>
                      {STATUS_LABELS[b.status].label}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
};
