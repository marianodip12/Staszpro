import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { getMyProfile } from '@/lib/profile-api';
import { cn } from '@/lib/cn';
import {
  bookSlot,
  cancelMyBooking,
  createTrainingRequest,
  getMyTrainingRequest,
  formatSlotDay,
  formatSlotTime,
  groupByDay,
  listAvailableSlots,
  listMyBookings,
  type MyTrainingBooking,
  type MyTrainingRequest,
  type TrainingSlot,
} from '@/lib/training-api';

const STATUS_LABELS: Record<MyTrainingBooking['status'], { label: string; cls: string }> = {
  booked:    { label: 'Reservada', cls: 'bg-blue-500/15 text-blue-300 border-blue-500/40' },
  done:      { label: 'Realizada', cls: 'bg-green-500/15 text-green-300 border-green-500/40' },
  cancelled: { label: 'Cancelada', cls: 'bg-surface-2 text-muted-fg border-border' },
};

/**
 * Todo lo que se puede ver en una capacitación, agrupado. El entrenador marca
 * lo que le interesa y viaja como tema de la reserva.
 */
const TOPIC_GROUPS: { title: string; icon: string; topics: string[] }[] = [
  {
    title: 'Primeros pasos', icon: '🚀',
    topics: [
      'Crear equipos y cargar el plantel',
      'Crear un partido (local, rival, competencia)',
      'Modo Rápido vs Modo Completo: cuál usar',
      'Usar StatzPro desde el celular en la cancha',
    ],
  },
  {
    title: 'Carga en vivo', icon: '⏱️',
    topics: [
      'Registrar goles, tiros, atajadas y errores',
      'Zona de tiro y cuadrante del arco',
      'Pérdidas y sus motivos',
      'Sanciones: 2 min, tarjetas y 7 m',
      'Cambios, formación y minutos jugados',
      'Corregir o borrar eventos cargados',
    ],
  },
  {
    title: 'Análisis del partido', icon: '📊',
    topics: [
      'Leer el mapa de tiros y la eficacia por zona',
      'Estadísticas y rendimiento del arquero',
      'Rendimiento por jugador',
      'Análisis por formación (6:0, 5:1, superioridad…)',
      'Análisis por período y línea de tiempo del score',
    ],
  },
  {
    title: 'Temporada y evolución', icon: '📈',
    topics: [
      'Stats acumuladas de la temporada',
      'Evolución del equipo y de cada jugador',
      'Liga y comparativas entre partidos',
    ],
  },
  {
    title: 'Video e IA', icon: '🎥',
    topics: [
      'Análisis con video de YouTube',
      'Marcar jugadas y armar clips',
      'Análisis del partido con IA',
    ],
  },
  {
    title: 'Compartir y trabajar en equipo', icon: '🤝',
    topics: [
      'Compartir un partido por link',
      'Exportar el análisis en PDF',
      'Invitar al cuerpo técnico (Mi Staff)',
      'Perfil de jugador: stats personales',
    ],
  },
  {
    title: 'Charla con el entrenador', icon: '💬',
    topics: [
      'Charla libre: contame tu equipo y vemos cómo usar los datos',
      'Preparar un partido o estudiar a un rival con los datos',
      'Qué datos mirar según la categoría (formativas, mayores)',
      'Ideas y sugerencias: qué le falta a StatzPro',
    ],
  },
];

const TOPIC_MAX = 500;
const PHONE_PLACEHOLDER = '+54 9 11 2345 6789';
const textareaCls =
  'w-full rounded-md border border-border bg-surface-2 px-3 py-2 text-sm text-fg placeholder:text-muted-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60';

/** Al menos 6 dígitos: la validación real la hace la BD. */
const phoneLooksValid = (p: string) => p.replace(/\D/g, '').length >= 6;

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
  const [picked, setPicked] = useState<string[]>([]);

  const togglePicked = (t: string) =>
    setPicked((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));

  // Temas marcados + comentario libre, en el texto que se guarda (máx. 500).
  const composedTopic = [
    picked.length > 0 ? `Temas: ${picked.join('; ')}.` : '',
    topic.trim(),
  ].filter(Boolean).join(' ');
  const topicTooLong = composedTopic.length > TOPIC_MAX;
  const [saving, setSaving] = useState(false);
  const [phone, setPhone] = useState('');
  const [availability, setAvailability] = useState('');
  const [myRequest, setMyRequest] = useState<MyTrainingRequest | null>(null);
  const [editingRequest, setEditingRequest] = useState(false);
  const [requestSaving, setRequestSaving] = useState(false);

  // Precarga el teléfono del perfil (si lo tiene).
  useEffect(() => {
    if (!user) return;
    getMyProfile()
      .then((p) => { if (p?.phone) setPhone((cur) => cur || p.phone || ''); })
      .catch(() => { /* sin perfil: el usuario lo escribe */ });
  }, [user]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [s, b, req] = await Promise.all([listAvailableSlots(), listMyBookings(), getMyTrainingRequest()]);
      setSlots(s);
      setBookings(b);
      setMyRequest(req);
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
      await bookSlot(selected, composedTopic.slice(0, TOPIC_MAX), phone);
      setSelected(null);
      setTopic('');
      setPicked([]);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo reservar');
      await load();
    } finally {
      setSaving(false);
    }
  };

  const handleRequest = async () => {
    setRequestSaving(true);
    setError(null);
    try {
      await createTrainingRequest(phone, composedTopic.slice(0, TOPIC_MAX), availability);
      setTopic('');
      setPicked([]);
      setAvailability('');
      setEditingRequest(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo enviar la solicitud');
    } finally {
      setRequestSaving(false);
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
          Reservá una videollamada gratuita con el equipo de StatzPro. Vemos juntos cómo cargar
          partidos, leer las estadísticas y usar los datos con tu equipo — o simplemente charlamos
          sobre tu equipo y lo que necesitás.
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
                  <p>No hay turnos cargados por ahora.</p>
                  <p className="text-[11px] mt-1">Dejanos tu número abajo y te escribimos para coordinar.</p>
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
                    {picked.length > 0 && (
                      <p className="text-xs text-muted-fg">
                        Temas elegidos: <span className="text-fg">{picked.join(' · ')}</span>
                      </p>
                    )}
                    <Label htmlFor="training-topic">Contanos sobre tu equipo o qué necesitás (opcional)</Label>
                    <textarea
                      id="training-topic"
                      value={topic}
                      onChange={(e) => setTopic(e.target.value)}
                      maxLength={TOPIC_MAX}
                      rows={3}
                      placeholder="Ej: dirijo una primera femenina, cargo los partidos desde el celular y quiero preparar mejor los partidos…"
                      className="w-full rounded-md border border-border bg-surface-2 px-3 py-2 text-sm text-fg placeholder:text-muted-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="training-phone">Tu WhatsApp / teléfono</Label>
                    <Input
                      id="training-phone" type="tel" inputMode="tel" autoComplete="tel"
                      value={phone} onChange={(e) => setPhone(e.target.value)}
                      placeholder={PHONE_PLACEHOLDER} maxLength={30}
                    />
                    <p className="text-[11px] text-muted-fg">Con código de país y área, para escribirte antes de la charla.</p>
                  </div>
                  {topicTooLong && (
                    <p className="text-xs text-amber-400">
                      Elegiste muchos temas: se guardan los primeros. Si querés, sacá alguno o contanos el resto en la charla.
                    </p>
                  )}
                  <Button onClick={handleBook} disabled={saving || !phoneLooksValid(phone)}>
                    {saving ? 'Reservando…' : 'Confirmar reserva'}
                  </Button>
                </div>
              )}
            </section>
          )}

          {!upcoming && !selectedSlot && (
            myRequest && !editingRequest ? (
              <section className="rounded-xl border border-green-500/40 bg-green-500/10 p-4 md:p-5 space-y-2">
                <div className="text-sm font-semibold text-green-300">✓ Recibimos tu solicitud</div>
                <p className="text-sm">
                  Te vamos a escribir al <span className="font-semibold">{myRequest.phone}</span> para coordinar la capacitación.
                </p>
                {myRequest.availability && (
                  <p className="text-xs text-muted-fg">Disponibilidad: <span className="text-fg">{myRequest.availability}</span></p>
                )}
                {myRequest.topic && (
                  <p className="text-xs text-muted-fg">Tema: <span className="text-fg">{myRequest.topic}</span></p>
                )}
                <Button
                  variant="outline" size="sm"
                  onClick={() => {
                    setPhone(myRequest.phone);
                    setAvailability(myRequest.availability ?? '');
                    setTopic(myRequest.topic ?? '');
                    setEditingRequest(true);
                  }}
                >
                  Modificar solicitud
                </Button>
              </section>
            ) : (
              <section className="rounded-xl border border-border bg-surface p-4 md:p-5 space-y-3">
                <div>
                  <h2 className="text-sm font-semibold">
                    {days.length === 0 ? '📲 Pedí tu capacitación' : '📲 ¿Ningún horario te sirve?'}
                  </h2>
                  <p className="text-xs text-muted-fg">
                    Dejanos tu número y cuándo podés: te escribimos por WhatsApp para coordinar.
                    Marcá abajo los temas que te interesan.
                  </p>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="req-phone">Tu WhatsApp / teléfono</Label>
                    <Input
                      id="req-phone" type="tel" inputMode="tel" autoComplete="tel"
                      value={phone} onChange={(e) => setPhone(e.target.value)}
                      placeholder={PHONE_PLACEHOLDER} maxLength={30}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="req-availability">¿Cuándo podés? (opcional)</Label>
                    <Input
                      id="req-availability" value={availability}
                      onChange={(e) => setAvailability(e.target.value)} maxLength={300}
                      placeholder="Ej: martes y jueves después de las 19"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  {picked.length > 0 && (
                    <p className="text-xs text-muted-fg">
                      Temas elegidos: <span className="text-fg">{picked.join(' · ')}</span>
                    </p>
                  )}
                  <Label htmlFor="req-topic">Contanos sobre tu equipo o qué necesitás (opcional)</Label>
                  <textarea
                    id="req-topic" value={topic} onChange={(e) => setTopic(e.target.value)}
                    maxLength={TOPIC_MAX} rows={2} className={textareaCls}
                    placeholder="Ej: dirijo una primera femenina y quiero preparar mejor los partidos…"
                  />
                </div>
                {topicTooLong && (
                  <p className="text-xs text-amber-400">Elegiste muchos temas: se guardan los primeros.</p>
                )}
                <div className="flex gap-2">
                  <Button onClick={handleRequest} disabled={requestSaving || !phoneLooksValid(phone)}>
                    {requestSaving ? 'Enviando…' : editingRequest ? 'Guardar cambios' : 'Enviar solicitud'}
                  </Button>
                  {editingRequest && (
                    <Button variant="ghost" onClick={() => setEditingRequest(false)}>Cancelar</Button>
                  )}
                </div>
              </section>
            )
          )}

          <section className="rounded-xl border border-border bg-surface p-4 md:p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold">¿Qué podemos ver?</h2>
              <p className="text-xs text-muted-fg">
                {upcoming
                  ? 'Todo esto se puede ver en una capacitación. Si querés sumar algo, avisanos por Soporte.'
                  : myRequest && !editingRequest
                    ? 'Todo esto se puede ver en una capacitación. Para sumar temas a tu solicitud, tocá "Modificar solicitud".'
                    : 'Marcá lo que te interesa y lo preparamos para tu capacitación. Si no sabés por dónde empezar, elegí la charla libre.'}
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {TOPIC_GROUPS.map((g) => (
                <div key={g.title} className="space-y-2">
                  <div className="text-xs font-semibold">{g.icon} {g.title}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {g.topics.map((t) => {
                      const on = picked.includes(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          disabled={!!upcoming}
                          aria-pressed={on}
                          onClick={() => togglePicked(t)}
                          className={cn(
                            'text-left text-[11px] leading-snug px-2.5 py-1.5 rounded-md border transition-colors',
                            on
                              ? 'bg-primary/15 border-primary/60 text-primary'
                              : 'border-border bg-surface-2/60 text-fg/90 hover:border-primary/40',
                            upcoming && 'cursor-default hover:border-border',
                          )}
                        >
                          {on ? '✓ ' : ''}{t}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            {!upcoming && picked.length > 0 && (
              <p className="text-xs text-primary">
                {picked.length} tema{picked.length === 1 ? '' : 's'} elegido{picked.length === 1 ? '' : 's'} · elegí un turno arriba para reservar
              </p>
            )}
          </section>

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
