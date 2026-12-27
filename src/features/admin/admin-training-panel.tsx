import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import {
  adminListRequests,
  adminUpdateRequest,
  formatDay,
  formatTime,
  isHttpUrl,
  toLocalInput,
  whatsappUrl,
  type AdminTrainingRequest,
  type TrainingRequestStatus,
} from '@/lib/training-api';

const STATUS: Record<TrainingRequestStatus, { label: string; cls: string }> = {
  pending:   { label: 'Nueva',      cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
  contacted: { label: 'Contactado', cls: 'bg-blue-500/15 text-blue-300 border-blue-500/40' },
  scheduled: { label: 'Agendada',   cls: 'bg-primary/15 text-primary border-primary/40' },
  done:      { label: 'Realizada',  cls: 'bg-green-500/15 text-green-300 border-green-500/40' },
  dismissed: { label: 'Descartada', cls: 'bg-surface-2 text-muted-fg border-border' },
  cancelled: { label: 'Cancelada por el usuario', cls: 'bg-surface-2 text-muted-fg border-border' },
};

type View = 'open' | 'scheduled' | 'history';

const VIEW_STATUSES: Record<View, TrainingRequestStatus[]> = {
  open: ['pending', 'contacted'],
  scheduled: ['scheduled'],
  history: ['done', 'dismissed', 'cancelled'],
};

const WA_GREETING = 'Hola! Te escribo de StatzPro por la capacitación 1 a 1 que pediste. ¿Cuándo te queda cómodo?';

const confirmationText = (r: AdminTrainingRequest): string => {
  const when = r.scheduled_at ? `${formatDay(r.scheduled_at)} a las ${formatTime(r.scheduled_at)} hs` : '';
  const link = isHttpUrl(r.meeting_url) ? `\nLink: ${r.meeting_url}` : '';
  return `Hola! Te confirmo la capacitación de StatzPro: ${when}.${link}\nTambién lo ves en la app, en Capacitación 1 a 1.`;
};

interface ScheduleDraft { when: string; duration: number; link: string }

export const AdminTrainingPanel = () => {
  const [requests, setRequests] = useState<AdminTrainingRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('open');
  // Formulario de agendado abierto, por id de solicitud
  const [drafts, setDrafts] = useState<Record<string, ScheduleDraft>>({});

  const load = useCallback(async () => {
    setError(null);
    try {
      setRequests(await adminListRequests());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar las solicitudes');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => {
    const c: Record<View, number> = { open: 0, scheduled: 0, history: 0 };
    for (const r of requests) {
      for (const v of Object.keys(VIEW_STATUSES) as View[]) {
        if (VIEW_STATUSES[v].includes(r.status)) c[v]++;
      }
    }
    return c;
  }, [requests]);
  const visible = requests.filter((r) => VIEW_STATUSES[view].includes(r.status));

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    }
  };

  const openDraft = (r: AdminTrainingRequest) =>
    setDrafts((d) => ({
      ...d,
      [r.id]: { when: toLocalInput(r.scheduled_at), duration: r.duration_min || 45, link: r.meeting_url ?? '' },
    }));
  const closeDraft = (id: string) =>
    setDrafts((d) => { const n = { ...d }; delete n[id]; return n; });

  const saveSchedule = (r: AdminTrainingRequest) => {
    const d = drafts[r.id];
    if (!d?.when) { setError('Elegí fecha y hora'); return; }
    const date = new Date(d.when);
    if (Number.isNaN(date.getTime())) { setError('Fecha inválida'); return; }
    const link = d.link.trim();
    if (link && !isHttpUrl(link)) { setError('El link tiene que empezar con https://'); return; }
    void run(async () => {
      await adminUpdateRequest(r.id, {
        status: 'scheduled',
        scheduled_at: date.toISOString(),
        duration_min: Math.max(15, Math.min(180, d.duration || 45)),
        meeting_url: link || null,
      });
      closeDraft(r.id);
    });
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold">🎓 Capacitaciones 1 a 1</h2>
        <p className="text-xs text-muted-fg">
          Los entrenadores piden la capacitación desde la app con su número; vos los contactás y la agendás acá.
          Al agendarla, el entrenador ve la fecha y el link en su pantalla.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>
      )}

      <div className="flex gap-1 rounded-lg border border-border bg-surface-2/40 p-1 w-fit flex-wrap">
        {([
          ['open', '📲 Por agendar'],
          ['scheduled', '📅 Agendadas'],
          ['history', '🗂️ Historial'],
        ] as [View, string][]).map(([v, label]) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            className={cn(
              'px-3 py-1.5 rounded-md text-xs font-medium transition-colors',
              view === v ? 'bg-primary/15 text-primary border border-primary/40' : 'text-muted-fg hover:text-fg',
            )}
          >
            {label}
            {counts[v] > 0 && (
              <span className={cn(
                'ml-1.5 text-[9px] px-1.5 py-0.5 rounded-full font-bold',
                v === 'open' ? 'bg-amber-500 text-white' : 'bg-surface-2 text-muted-fg',
              )}>
                {counts[v]}
              </span>
            )}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-8 text-center text-sm text-muted-fg">Cargando…</div>
      ) : visible.length === 0 ? (
        <div className="py-8 text-center text-sm text-muted-fg rounded-lg border border-dashed border-border">
          {view === 'open' ? 'No hay solicitudes por agendar.' : view === 'scheduled' ? 'No hay capacitaciones agendadas.' : 'Sin historial todavía.'}
        </div>
      ) : (
        <ul className="space-y-2">
          {visible.map((r) => {
            const draft = drafts[r.id];
            const isOpen = r.status === 'pending' || r.status === 'contacted';
            const past = r.scheduled_at ? new Date(r.scheduled_at).getTime() < Date.now() : false;
            return (
              <li key={r.id} className="rounded-lg border border-border bg-surface-2/30 px-3 py-3 space-y-2 text-sm">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={cn('text-[10px] px-2 py-0.5 rounded border', STATUS[r.status].cls)}>
                    {STATUS[r.status].label}
                  </span>
                  <span className="text-[11px] text-muted-fg">
                    Pedida el {new Date(r.created_at).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>

                {/* Contacto */}
                <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-xs">
                  {r.full_name && <span className="font-semibold text-fg">{r.full_name}</span>}
                  {r.club_name && <span className="text-muted-fg">🏟️ {r.club_name}</span>}
                  {r.user_email && <span className="text-muted-fg truncate">{r.user_email}</span>}
                  <a
                    href={whatsappUrl(r.phone, WA_GREETING)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#25D366]/15 border border-[#25D366]/40 text-[#25D366] hover:bg-[#25D366]/25"
                    title="Abrir WhatsApp"
                  >
                    📱 {r.phone}
                  </a>
                </div>
                {r.availability && <p className="text-xs text-muted-fg">🕒 Puede: <span className="text-fg">{r.availability}</span></p>}
                {r.topic && <p className="text-xs text-muted-fg">Tema: <span className="text-fg">{r.topic}</span></p>}

                {/* Agendada */}
                {r.status === 'scheduled' && r.scheduled_at && !draft && (
                  <div className={cn('rounded-md border px-3 py-2 text-xs space-y-1', past ? 'border-amber-500/40 bg-amber-500/10' : 'border-primary/40 bg-primary/10')}>
                    <div>
                      📅 <span className="font-semibold capitalize">{formatDay(r.scheduled_at)}</span> · {formatTime(r.scheduled_at)} hs · {r.duration_min} min
                      {past && <span className="text-amber-300"> · ya pasó: marcala como realizada</span>}
                    </div>
                    {isHttpUrl(r.meeting_url)
                      ? <a href={r.meeting_url} target="_blank" rel="noopener noreferrer" className="text-primary underline break-all">{r.meeting_url}</a>
                      : <span className="text-muted-fg">Sin link de videollamada</span>}
                  </div>
                )}

                {/* Formulario de agendado */}
                {draft && (
                  <div className="rounded-md border border-border bg-surface p-3 grid gap-3 md:grid-cols-4 items-end">
                    <div className="space-y-1 md:col-span-1">
                      <Label htmlFor={`when-${r.id}`}>Fecha y hora</Label>
                      <Input
                        id={`when-${r.id}`} type="datetime-local" value={draft.when}
                        onChange={(e) => setDrafts((d) => ({ ...d, [r.id]: { ...draft, when: e.target.value } }))}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`dur-${r.id}`}>Duración (min)</Label>
                      <Input
                        id={`dur-${r.id}`} type="number" min={15} max={180} step={15} value={draft.duration}
                        onChange={(e) => setDrafts((d) => ({ ...d, [r.id]: { ...draft, duration: Number(e.target.value) || 45 } }))}
                      />
                    </div>
                    <div className="space-y-1 md:col-span-2">
                      <Label htmlFor={`link-${r.id}`}>Link de videollamada (opcional)</Label>
                      <Input
                        id={`link-${r.id}`} value={draft.link} placeholder="https://meet.google.com/…"
                        onChange={(e) => setDrafts((d) => ({ ...d, [r.id]: { ...draft, link: e.target.value } }))}
                      />
                    </div>
                    <div className="md:col-span-4 flex gap-2">
                      <Button size="sm" onClick={() => saveSchedule(r)}>Guardar agenda</Button>
                      <Button size="sm" variant="ghost" onClick={() => closeDraft(r.id)}>Cancelar</Button>
                    </div>
                  </div>
                )}

                {/* Acciones */}
                {!draft && (
                  <div className="flex gap-1.5 flex-wrap pt-1">
                    {isOpen && (
                      <Button size="sm" onClick={() => openDraft(r)}>📅 Agendar</Button>
                    )}
                    {r.status === 'pending' && (
                      <Button size="sm" variant="secondary" onClick={() => run(() => adminUpdateRequest(r.id, { status: 'contacted' }))}>
                        Marcar contactado
                      </Button>
                    )}
                    {r.status === 'scheduled' && (
                      <>
                        <a
                          href={whatsappUrl(r.phone, confirmationText(r))}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center h-9 px-3 rounded-md text-xs font-medium bg-[#25D366] text-white hover:bg-[#20bd5a]"
                        >
                          Enviar confirmación por WhatsApp
                        </a>
                        <Button size="sm" variant="secondary" onClick={() => run(() => adminUpdateRequest(r.id, { status: 'done' }))}>
                          ✓ Realizada
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => openDraft(r)}>Reprogramar</Button>
                      </>
                    )}
                    {(isOpen || r.status === 'scheduled') && (
                      <Button
                        size="sm" variant="ghost" className="text-muted-fg"
                        onClick={() => {
                          if (window.confirm('¿Descartar esta solicitud?')) {
                            void run(() => adminUpdateRequest(r.id, { status: 'dismissed' }));
                          }
                        }}
                      >
                        Descartar
                      </Button>
                    )}
                    {view === 'history' && (
                      <Button size="sm" variant="ghost" onClick={() => run(() => adminUpdateRequest(r.id, { status: 'pending' }))}>
                        Reabrir
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
