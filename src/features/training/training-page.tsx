import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { getMyProfile } from '@/lib/profile-api';
import { cn } from '@/lib/cn';
import {
  cancelMyTrainingRequest,
  createTrainingRequest,
  formatDay,
  formatTime,
  getMyTrainingRequest,
  isHttpUrl,
  type MyTrainingRequest,
} from '@/lib/training-api';

/**
 * Todo lo que se puede ver en una capacitación, agrupado. El entrenador marca
 * lo que le interesa y viaja como tema de la solicitud.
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
 * Capacitaciones 1 a 1: el entrenador la solicita (teléfono, cuándo puede,
 * temas) y el admin la agenda; acá ve la fecha y el link cuando está agendada.
 */
export const TrainingPage = () => {
  const { user, isAnonymous } = useAuth();
  const [request, setRequest] = useState<MyTrainingRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [phone, setPhone] = useState('');
  const [availability, setAvailability] = useState('');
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
      setRequest(await getMyTrainingRequest());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar tu solicitud');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (user) void load(); }, [user, load]);

  const showForm = !request || editing;
  const scheduled = request?.status === 'scheduled' && request.scheduled_at ? request : null;

  const handleSubmit = async () => {
    setSaving(true);
    setError(null);
    try {
      await createTrainingRequest(phone, composedTopic.slice(0, TOPIC_MAX), availability);
      setTopic('');
      setPicked([]);
      setAvailability('');
      setEditing(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo enviar la solicitud');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async () => {
    if (!request) return;
    const msg = scheduled ? '¿Cancelar la capacitación agendada?' : '¿Cancelar tu solicitud?';
    if (!window.confirm(msg)) return;
    setError(null);
    try {
      await cancelMyTrainingRequest(request.id);
      setEditing(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cancelar');
    }
  };

  const startEditing = () => {
    if (!request) return;
    setPhone(request.phone);
    setAvailability(request.availability ?? '');
    setTopic(request.topic ?? '');
    setPicked([]);
    setEditing(true);
  };

  return (
    <div className="space-y-5 max-w-3xl mx-auto pb-12">
      <div className="space-y-1">
        <h1 className="text-xl md:text-2xl font-bold">🎓 Capacitación 1 a 1</h1>
        <p className="text-sm text-muted-fg">
          Pedí una videollamada gratuita con el equipo de StatzPro. Vemos juntos cómo cargar
          partidos, leer las estadísticas y usar los datos con tu equipo — o simplemente charlamos
          sobre tu equipo y lo que necesitás. Dejanos tu número y te escribimos para coordinar.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>
      )}

      {isAnonymous ? (
        <div className="rounded-xl border border-border bg-surface p-5 text-sm text-muted-fg">
          Para pedir una capacitación necesitás una cuenta con email. Registrate desde
          <span className="text-fg"> Mi Perfil</span> y volvé acá.
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center py-12 text-muted-fg text-sm">
          <span className="inline-block w-4 h-4 rounded-full border-2 border-primary border-t-transparent animate-spin mr-2" />
          Cargando…
        </div>
      ) : (
        <>
          {/* Agendada */}
          {scheduled && !editing && (
            <section className="rounded-xl border border-primary/40 bg-primary/10 p-4 md:p-5 space-y-3">
              <div className="text-[10px] uppercase tracking-widest text-primary font-semibold">Tu capacitación está agendada</div>
              <div>
                <div className="text-lg font-semibold capitalize">{formatDay(scheduled.scheduled_at as string)}</div>
                <div className="text-sm text-muted-fg">
                  {formatTime(scheduled.scheduled_at as string)} hs · {scheduled.duration_min} min
                  {TIMEZONE && <span> · hora de {TIMEZONE}</span>}
                </div>
              </div>
              {scheduled.topic && (
                <p className="text-sm"><span className="text-muted-fg">Tema:</span> {scheduled.topic}</p>
              )}
              {isHttpUrl(scheduled.meeting_url) ? (
                <a
                  href={scheduled.meeting_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 h-11 px-4 rounded-md bg-primary text-primary-fg text-sm font-medium hover:bg-primary/90"
                >
                  🎥 Entrar a la videollamada
                </a>
              ) : (
                <p className="text-xs text-muted-fg">
                  El link de la videollamada va a aparecer acá, o te lo mandamos al {scheduled.phone}.
                </p>
              )}
              <div>
                <Button variant="outline" size="sm" onClick={handleCancel}>Cancelar capacitación</Button>
              </div>
            </section>
          )}

          {/* Solicitud enviada, esperando que la agenden */}
          {request && !scheduled && !editing && (
            <section className="rounded-xl border border-green-500/40 bg-green-500/10 p-4 md:p-5 space-y-2">
              <div className="text-sm font-semibold text-green-300">✓ Recibimos tu solicitud</div>
              <p className="text-sm">
                Te vamos a escribir al <span className="font-semibold">{request.phone}</span> para agendar la capacitación.
              </p>
              {request.availability && (
                <p className="text-xs text-muted-fg">Disponibilidad: <span className="text-fg">{request.availability}</span></p>
              )}
              {request.topic && (
                <p className="text-xs text-muted-fg">Tema: <span className="text-fg">{request.topic}</span></p>
              )}
              <div className="flex gap-2 pt-1">
                <Button variant="outline" size="sm" onClick={startEditing}>Modificar solicitud</Button>
                <Button variant="ghost" size="sm" onClick={handleCancel}>Cancelar</Button>
              </div>
            </section>
          )}

          {/* Formulario */}
          {showForm && (
            <section className="rounded-xl border border-border bg-surface p-4 md:p-5 space-y-3">
              <div>
                <h2 className="text-sm font-semibold">📲 {editing ? 'Modificar solicitud' : 'Pedí tu capacitación'}</h2>
                <p className="text-xs text-muted-fg">
                  Dejanos tu número y cuándo podés; te escribimos por WhatsApp para agendarla.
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
                  <p className="text-[11px] text-muted-fg">Con código de país y área.</p>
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
                  maxLength={TOPIC_MAX} rows={3} className={textareaCls}
                  placeholder="Ej: dirijo una primera femenina, cargo los partidos desde el celular y quiero preparar mejor los partidos…"
                />
              </div>
              {topicTooLong && (
                <p className="text-xs text-amber-400">
                  Elegiste muchos temas: se guardan los primeros. Si querés, sacá alguno o contanos el resto en la charla.
                </p>
              )}
              <div className="flex gap-2">
                <Button onClick={handleSubmit} disabled={saving || !phoneLooksValid(phone)}>
                  {saving ? 'Enviando…' : editing ? 'Guardar cambios' : 'Pedir capacitación'}
                </Button>
                {editing && <Button variant="ghost" onClick={() => setEditing(false)}>Cancelar</Button>}
              </div>
            </section>
          )}

          {/* Catálogo de temas */}
          <section className="rounded-xl border border-border bg-surface p-4 md:p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold">¿Qué podemos ver?</h2>
              <p className="text-xs text-muted-fg">
                {showForm
                  ? 'Marcá lo que te interesa y lo preparamos para tu capacitación. Si no sabés por dónde empezar, elegí la charla libre.'
                  : 'Todo esto se puede ver en una capacitación. Si querés sumar temas, modificá tu solicitud o contalo en la charla.'}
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
                          disabled={!showForm}
                          aria-pressed={on}
                          onClick={() => togglePicked(t)}
                          className={cn(
                            'text-left text-[11px] leading-snug px-2.5 py-1.5 rounded-md border transition-colors',
                            on
                              ? 'bg-primary/15 border-primary/60 text-primary'
                              : 'border-border bg-surface-2/60 text-fg/90 hover:border-primary/40',
                            !showForm && 'cursor-default hover:border-border',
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
            {showForm && picked.length > 0 && (
              <p className="text-xs text-primary">
                {picked.length} tema{picked.length === 1 ? '' : 's'} elegido{picked.length === 1 ? '' : 's'} · se envían con tu solicitud
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
};
