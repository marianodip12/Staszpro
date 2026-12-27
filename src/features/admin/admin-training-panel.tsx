import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import {
  adminCreateSlots,
  adminDeleteSlot,
  adminListSlots,
  adminUpdateBooking,
  adminListRequests,
  adminUpdateRequest,
  whatsappUrl,
  formatSlotDay,
  formatSlotTime,
  groupByDay,
  type AdminTrainingSlot,
  type AdminTrainingRequest,
  type TrainingRequestStatus,
} from '@/lib/training-api';

const REQUEST_STATUS: Record<TrainingRequestStatus, { label: string; cls: string }> = {
  pending:   { label: 'Pendiente',  cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
  contacted: { label: 'Contactado', cls: 'bg-blue-500/15 text-blue-300 border-blue-500/40' },
  done:      { label: 'Realizada',  cls: 'bg-green-500/15 text-green-300 border-green-500/40' },
  dismissed: { label: 'Descartada', cls: 'bg-surface-2 text-muted-fg border-border' },
};

const WA_GREETING = 'Hola! Te escribo de StatzPro por la capacitación 1 a 1 que pediste.';

/** Nombre · club · email, con lo que haya. */
const Contact = ({ name, club, email, phone }: {
  name: string | null; club: string | null; email: string | null; phone: string | null;
}) => (
  <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-xs">
    {name && <span className="font-semibold text-fg">{name}</span>}
    {club && <span className="text-muted-fg">🏟️ {club}</span>}
    {email && <span className="text-muted-fg truncate">{email}</span>}
    {phone && (
      <a
        href={whatsappUrl(phone, WA_GREETING)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#25D366]/15 border border-[#25D366]/40 text-[#25D366] hover:bg-[#25D366]/25"
        title="Abrir WhatsApp"
      >
        📱 {phone}
      </a>
    )}
  </div>
);

const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** Convierte fecha (YYYY-MM-DD) + horarios ("10:00, 18:30") + semanas en Dates locales. */
const buildStarts = (date: string, times: string, weeks: number): Date[] | string => {
  if (!date) return 'Elegí una fecha';
  const parts = times.split(/[,\s]+/).filter(Boolean);
  if (parts.length === 0) return 'Cargá al menos un horario';
  const bad = parts.find((t) => !TIME_RE.test(t));
  if (bad) return `Horario inválido: "${bad}" (usá HH:MM)`;
  const [y, m, d] = date.split('-').map(Number);
  const out: Date[] = [];
  for (let w = 0; w <= weeks; w++) {
    for (const t of parts) {
      const [hh, mm] = t.split(':').map(Number);
      out.push(new Date(y, m - 1, d + w * 7, hh, mm));
    }
  }
  if (out.some((s) => s.getTime() <= Date.now())) return 'Hay horarios en el pasado';
  return out;
};

export const AdminTrainingPanel = () => {
  const [slots, setSlots] = useState<AdminTrainingSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Form de alta
  const [date, setDate] = useState('');
  const [times, setTimes] = useState('');
  const [duration, setDuration] = useState(45);
  const [weeks, setWeeks] = useState(0);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  // Links de videollamada en edición, por booking_id
  const [links, setLinks] = useState<Record<string, string>>({});
  const [requests, setRequests] = useState<AdminTrainingRequest[]>([]);
  const [showClosed, setShowClosed] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [data, reqs] = await Promise.all([adminListSlots(), adminListRequests()]);
      setSlots(data);
      setRequests(reqs);
      setLinks(Object.fromEntries(
        data.filter((s) => s.booking_id).map((s) => [s.booking_id as string, s.meeting_url ?? '']),
      ));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar los turnos');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const days = useMemo(() => groupByDay(slots), [slots]);
  const bookedCount = slots.filter((s) => s.status === 'booked').length;
  const openRequests = requests.filter((r) => r.status === 'pending' || r.status === 'contacted');
  const visibleRequests = showClosed ? requests : openRequests;

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    }
  };

  const handleCreate = async () => {
    const starts = buildStarts(date, times, weeks);
    if (typeof starts === 'string') { setError(starts); return; }
    setSaving(true);
    await run(async () => {
      await adminCreateSlots(starts, duration, note);
      setTimes('');
      setNote('');
    });
    setSaving(false);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-semibold">🎓 Capacitaciones 1 a 1</h2>
        <p className="text-xs text-muted-fg">
          Cargá los turnos disponibles; los usuarios los reservan desde “Capacitación”.
          {bookedCount > 0 && <> · <span className="text-primary">{bookedCount} reservada{bookedCount === 1 ? '' : 's'}</span></>}
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>
      )}

      {/* Solicitudes */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm font-semibold">
            📲 Solicitudes
            {openRequests.length > 0 && (
              <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500 text-white font-bold">
                {openRequests.length}
              </span>
            )}
          </h3>
          <label className="text-[11px] text-muted-fg flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
            Ver también realizadas y descartadas
          </label>
        </div>
        <p className="text-[11px] text-muted-fg">
          Entrenadores que dejaron su número para coordinar una capacitación sin elegir turno.
        </p>
        {visibleRequests.length === 0 ? (
          <div className="py-6 text-center text-sm text-muted-fg rounded-lg border border-dashed border-border">
            No hay solicitudes {showClosed ? '' : 'abiertas'}.
          </div>
        ) : (
          <ul className="rounded-lg border border-border divide-y divide-border/60">
            {visibleRequests.map((r) => (
              <li key={r.id} className="px-3 py-2.5 space-y-1.5 text-sm">
                <div className="flex items-start gap-2 flex-wrap">
                  <span className={cn('text-[10px] px-2 py-0.5 rounded border', REQUEST_STATUS[r.status].cls)}>
                    {REQUEST_STATUS[r.status].label}
                  </span>
                  <span className="text-[11px] text-muted-fg">
                    {new Date(r.created_at).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <div className="ml-auto flex gap-1.5 flex-wrap">
                    {r.status === 'pending' && (
                      <Button size="sm" variant="secondary" onClick={() => run(() => adminUpdateRequest(r.id, 'contacted'))}>
                        Contactado
                      </Button>
                    )}
                    {(r.status === 'pending' || r.status === 'contacted') && (
                      <>
                        <Button size="sm" variant="secondary" onClick={() => run(() => adminUpdateRequest(r.id, 'done'))}>
                          ✓ Realizada
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => run(() => adminUpdateRequest(r.id, 'dismissed'))}>
                          Descartar
                        </Button>
                      </>
                    )}
                    {(r.status === 'done' || r.status === 'dismissed') && (
                      <Button size="sm" variant="ghost" onClick={() => run(() => adminUpdateRequest(r.id, 'pending'))}>
                        Reabrir
                      </Button>
                    )}
                  </div>
                </div>
                <Contact name={r.full_name} club={r.club_name} email={r.user_email} phone={r.phone} />
                {r.availability && <p className="text-xs text-muted-fg">🕒 Puede: <span className="text-fg">{r.availability}</span></p>}
                {r.topic && <p className="text-xs text-muted-fg">Tema: <span className="text-fg">{r.topic}</span></p>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <h3 className="text-sm font-semibold pt-2">📅 Turnos</h3>

      {/* Alta de turnos */}
      <div className="rounded-lg border border-border bg-surface-2/40 p-3 grid gap-3 md:grid-cols-6 items-end">
        <div className="space-y-1 md:col-span-1">
          <Label htmlFor="tr-date">Fecha</Label>
          <Input id="tr-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="space-y-1 md:col-span-2">
          <Label htmlFor="tr-times">Horarios (HH:MM, separados por coma)</Label>
          <Input id="tr-times" value={times} onChange={(e) => setTimes(e.target.value)} placeholder="10:00, 11:00, 18:30" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="tr-dur">Duración (min)</Label>
          <Input
            id="tr-dur" type="number" min={15} max={180} step={15}
            value={duration} onChange={(e) => setDuration(Number(e.target.value) || 45)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="tr-weeks">Repetir (semanas)</Label>
          <Input
            id="tr-weeks" type="number" min={0} max={12}
            value={weeks} onChange={(e) => setWeeks(Math.max(0, Math.min(12, Number(e.target.value) || 0)))}
          />
        </div>
        <Button onClick={handleCreate} disabled={saving}>{saving ? 'Guardando…' : 'Agregar turnos'}</Button>
        <div className="space-y-1 md:col-span-6">
          <Label htmlFor="tr-note">Nota visible para el usuario (opcional)</Label>
          <Input id="tr-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej: por Google Meet" />
        </div>
      </div>

      {/* Turnos */}
      {loading ? (
        <div className="py-8 text-center text-sm text-muted-fg">Cargando…</div>
      ) : days.length === 0 ? (
        <div className="py-8 text-center text-sm text-muted-fg">Todavía no cargaste turnos.</div>
      ) : (
        <div className="space-y-4">
          {days.map(([day, list]) => (
            <div key={day} className="space-y-2">
              <div className="text-xs font-medium text-muted-fg capitalize">{formatSlotDay(list[0].starts_at)}</div>
              <ul className="rounded-lg border border-border divide-y divide-border/60">
                {list.map((s) => {
                  const past = new Date(s.starts_at).getTime() < Date.now();
                  return (
                    <li key={s.slot_id} className={cn('px-3 py-2.5 text-sm space-y-2', past && 'opacity-60')}>
                      <div className="flex items-center gap-3 flex-wrap">
                        <span className="font-mono font-semibold">{formatSlotTime(s.starts_at)}</span>
                        <span className="text-[11px] text-muted-fg">{s.duration_min} min</span>
                        {s.booking_id ? (
                          <span className={cn(
                            'text-[10px] px-2 py-0.5 rounded border',
                            s.status === 'done'
                              ? 'bg-green-500/15 text-green-300 border-green-500/40'
                              : 'bg-blue-500/15 text-blue-300 border-blue-500/40',
                          )}>
                            {s.status === 'done' ? 'Realizada' : 'Reservada'}
                          </span>
                        ) : (
                          <span className="text-[10px] px-2 py-0.5 rounded border border-border text-muted-fg">Libre</span>
                        )}
                        <div className="ml-auto flex gap-1.5">
                          {s.booking_id && s.status === 'booked' && (
                            <>
                              <Button size="sm" variant="secondary"
                                onClick={() => run(() => adminUpdateBooking(s.booking_id as string, { status: 'done' }))}>
                                ✓ Realizada
                              </Button>
                              <Button size="sm" variant="ghost"
                                onClick={() => {
                                  if (window.confirm('¿Cancelar esta reserva? El turno vuelve a quedar libre.')) {
                                    void run(() => adminUpdateBooking(s.booking_id as string, { status: 'cancelled' }));
                                  }
                                }}>
                                Cancelar reserva
                              </Button>
                            </>
                          )}
                          <Button size="sm" variant="ghost" className="text-danger"
                            onClick={() => {
                              const msg = s.booking_id
                                ? 'Este turno tiene una reserva. ¿Borrarlo igual? Avisale al usuario.'
                                : '¿Borrar este turno?';
                              if (window.confirm(msg)) void run(() => adminDeleteSlot(s.slot_id));
                            }}>
                            Borrar
                          </Button>
                        </div>
                      </div>
                      {s.booking_id && (
                        <Contact name={s.full_name} club={s.club_name} email={s.user_email} phone={s.phone} />
                      )}
                      {s.topic && <p className="text-xs text-muted-fg">Tema: <span className="text-fg">{s.topic}</span></p>}
                      {s.note && !s.booking_id && <p className="text-[11px] text-muted-fg">{s.note}</p>}
                      {s.booking_id && s.status === 'booked' && (
                        <div className="flex gap-2">
                          <Input
                            value={links[s.booking_id] ?? ''}
                            onChange={(e) => setLinks((l) => ({ ...l, [s.booking_id as string]: e.target.value }))}
                            placeholder="Link de la videollamada (Meet, Zoom…)"
                            className="h-9 text-xs"
                          />
                          <Button size="sm" variant="outline"
                            disabled={(links[s.booking_id] ?? '') === (s.meeting_url ?? '')}
                            onClick={() => {
                              const url = (links[s.booking_id as string] ?? '').trim();
                              if (url && !/^https?:\/\//i.test(url)) { setError('El link tiene que empezar con https://'); return; }
                              void run(() => adminUpdateBooking(s.booking_id as string, { meeting_url: url || null }));
                            }}>
                            Guardar link
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
