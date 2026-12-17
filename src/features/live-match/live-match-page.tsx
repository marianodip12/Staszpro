import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { CourtView } from '@/components/handball/court-view';
import { GoalGrid } from '@/components/handball/goal-grid';
import { computeScore } from '@/domain/events';
import { buildHeatCounts } from '@/domain/stats';
import { GOAL_QUADRANT_ORDER } from '@/domain/constants';
import { isShotEvent } from '@/domain/types';
import { SHOT_TYPE_COLORS } from '@/features/match-analysis/match-analysis-page';
import {
  EMPTY_DRAFT,
  buildEvent,
  rosterKindFor,
  splitRoster,
  type EventDraft,
} from '@/domain/live';
import type {
  CourtZoneId,
  EventType,
  GoalQuadrantId,
  GoalZoneId,
  HandballEvent,
  PersonRef,
  Team,
  TurnoverReason,
} from '@/domain/types';
import { useMatchStore } from '@/lib/store';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/cn';
import { Scoreboard } from './scoreboard';
import { supportsOvertime } from '@/domain/live';
import { PlayerPicker, type PickerKind } from './player-picker';
import { LiveStats } from './live-stats';
import { EventTimeline } from './event-timeline';
import { ShotOutcomeDialog, type ShotOutcome } from './shot-outcome-dialog';
import { TurnoverReasonDialog } from './turnover-reason-dialog';
import { EventEditDialog } from './event-edit-dialog';
import { eventChangesPossession, otherTeam } from '@/domain/recommendations';
import { LiveMatchFree } from './live-match-free';
import { LineupSlidebar } from './lineup-slidebar';
import { softDeleteEventRemote, discardLiveMatchRemote, finishLiveMatchRemote } from '@/lib/sync';
import { hasCompleteMode, hasFormationAnalysis, usePlan } from '@/lib/use-plan';
import { isClubReadOnly } from '@/lib/club-context';

// ─── Plan-aware wrapper ──────────────────────────────────────────────────────
// Nota: el plan determina qué se ve. Si el admin se pone como Free, ve como Free
// (esto es útil para testing). Para acceder a admin features, está /app/admin.
export const LiveMatchPage = () => {
  const { plan, loading, betaActive } = usePlan();
  // 👁️ Contexto de club con rol solo lectura: no se puede cargar en vivo
  if (isClubReadOnly()) {
    return (
      <div className="space-y-4">
        <header>
          <h1 className="text-2xl font-semibold">En vivo</h1>
        </header>
        <div className="rounded-lg border border-dashed border-border bg-surface p-6 text-center">
          <p className="text-sm text-muted-fg">
            👁️ Estás en un club con rol de solo lectura: no podés cargar partidos en vivo.
            Podés ver los partidos, estadísticas y evolución del club.
          </p>
        </div>
      </div>
    );
  }
  if (loading) {
    return <div className="flex items-center justify-center py-20 text-sm text-muted-fg">Cargando…</div>;
  }
  if (!hasCompleteMode({ plan, betaActive })) return <LiveMatchFree />;
  return <LiveMatchPagePro />;
};

/**
 * TODO: Para usar el responsive layout en live-match-page:
 *
 * 1. Extractar cada sección en una variable:
 *    const controlSection = (<> ... scoreboard + attacker + mode ... </>)
 *    const goalSection = (<GoalGrid ... />)
 *    const courtSection = (<CourtView ... /> + button)
 *    const statsSection = (<LiveStats ... />)
 *    const timelineSection = (<EventTimeline ... />)
 *
 * 2. Reemplazar el return con:
 *    return (
 *      <LiveMatchLayout
 *        control={controlSection}
 *        goalZone={goalSection}
 *        court={courtSection}
 *        stats={statsSection}
 *        timeline={timelineSection}
 *      />
 *    )
 *
 * Esto activa automáticamente:
 * - Mobile: stack vertical
 * - Tablet (768px+): 2 columnas (control+arco izq, stats+timeline derecha)
 * - Desktop (1024px+): 3 columnas compactas con scroll lateral
 */


/**
 * Collects people (shooters + sanctioned) already tagged for `team` in this
 * match. Dedups by number — later taggings override the name so if the
 * user upgraded "#7" to "Carlos #7" later, the upgraded version wins.
 */
const adhocPlayersFor = (events: HandballEvent[], team: Team): PersonRef[] => {
  const byNumber = new Map<number, PersonRef>();
  for (const e of events) {
    if (e.team !== team) continue;
    const refs: (PersonRef | null | undefined)[] = [e.shooter, e.sanctioned];
    for (const r of refs) {
      if (!r) continue;
      byNumber.set(r.number, r);
    }
  }
  return Array.from(byNumber.values()).sort((a, b) => a.number - b.number);
};

/**
 * Goalkeepers already tagged for `gkTeam`. A goalkeeper shows up in events
 * where the attacking team is the OPPOSITE of the GK's team — when we
 * attacked, the GK who defended is the rival's.
 */
const adhocGoalkeepersFor = (events: HandballEvent[], gkTeam: Team): PersonRef[] => {
  const attackingTeam: Team = gkTeam === 'home' ? 'away' : 'home';
  const byNumber = new Map<number, PersonRef>();
  for (const e of events) {
    if (e.team !== attackingTeam) continue;
    if (!e.goalkeeper) continue;
    byNumber.set(e.goalkeeper.number, e.goalkeeper);
  }
  return Array.from(byNumber.values()).sort((a, b) => a.number - b.number);
};

type Mode = 'quick' | 'full' | 'super_full';

// Shot flow state: once the user taps a goal quadrant, we enter the
// "pending shot" state. Steps: outcome → shooter → (maybe) goalkeeper.
interface PendingShot {
  draft: EventDraft;
  step: 'outcome' | 'shooter' | 'goalkeeper';
  outcome?: ShotOutcome;
  shooterPicked?: PersonRef | null;
}

interface PendingTagged {
  type: Exclude<EventType, 'goal' | 'miss' | 'saved' | 'post' | 'timeout' | 'half_time'>;
  team: Team;
  /** Zona de la cancha preservada del draft (para que turnover/exclusion la registren). */
  courtZone: import('@/domain/types').CourtZoneId | null;
  /** Motivo — solo para type === 'turnover'. Se elige antes del jugador. */
  turnoverReason?: TurnoverReason | null;
}

/** Paso previo al picker de jugador: elegir el motivo de la pérdida. */
interface PendingTurnoverReason {
  team: Team;
  courtZone: CourtZoneId | null;
}

const LiveMatchPagePro = () => {
  const navigate = useNavigate();
  const t = useT();

  const status      = useMatchStore((s) => s.status);
  const match       = useMatchStore((s) => s.liveMatch);
  const events      = useMatchStore((s) => s.liveEvents);
  const liveLineup  = useMatchStore((s) => s.liveLineup);
  const clock       = useMatchStore((s) => s.liveClock);
  const setClock    = useMatchStore((s) => s.setLiveClock);
  const addEvent    = useMatchStore((s) => s.addLiveEvent);
  const updateEvent = useMatchStore((s) => s.updateLiveEvent);
  const removeEventRaw = useMatchStore((s) => s.removeLiveEvent);
  // Borrar localmente Y soft-delete server-side: ambos en uno, para que la UI
  // borre el evento y al mismo tiempo Supabase lo deje oculto. Sin esta capa,
  // el cliente borraba local pero el sync re-bajaba el evento en el próximo ciclo.
  const removeEvent = (id: string) => {
    removeEventRaw(id);
    void softDeleteEventRemote(id);
  };
  const finishLive  = useMatchStore((s) => s.finishLive);
  const closeLive   = useMatchStore((s) => s.closeLive);
  const teams       = useMatchStore((s) => s.teams);
  const autoSwitch  = useMatchStore((s) => s.autoSwitchAttacker);
  const setAutoSwitch = useMatchStore((s) => s.setAutoSwitchAttacker);
  const { plan, betaActive } = usePlan();

  const [mode, setMode] = useState<Mode>('full');
  const [attacker, setAttacker] = useState<Team>('home');
  const [draft, setDraft] = useState<EventDraft>(EMPTY_DRAFT);
  const [pendingShot, setPendingShot] = useState<PendingShot | null>(null);
  const [pendingTagged, setPendingTagged] = useState<PendingTagged | null>(null);
  const [pendingTurnoverReason, setPendingTurnoverReason] = useState<PendingTurnoverReason | null>(null);
  const [editingEvent, setEditingEvent] = useState<HandballEvent | null>(null);
  

  if (status !== 'live' || !match.home) {
    return (
      <div className="space-y-4">
        <header>
          <h1 className="text-2xl font-semibold">En vivo</h1>
          <p className="text-xs text-muted-fg mt-1">No hay ningún partido en curso.</p>
        </header>
        <div className="rounded-lg border border-dashed border-border bg-surface p-6 text-center">
          <p className="text-sm text-muted-fg mb-3">
            Empezá un partido desde la pantalla de Partidos.
          </p>
          <Button onClick={() => navigate('/app')}>Ir a Partidos</Button>
        </div>
      </div>
    );
  }

  const score = computeScore(events);

  // Contadores en vivo del equipo que se está cargando (atacante): tiros por
  // zona de cancha y por cuadrante del arco. Se muestran arriba de los
  // selectores para ver el mapa acumulándose durante el partido.
  const liveZoneCounts = useMemo(
    () => buildHeatCounts(events.filter((e) => e.team === attacker && isShotEvent(e.type))),
    [events, attacker],
  );
  const liveGoalCounts = useMemo(() => {
    const c: Partial<Record<GoalQuadrantId, number>> = {};
    for (const e of events) {
      if (e.team !== attacker || !isShotEvent(e.type)) continue;
      const g = e.goalZone;
      if (g && (GOAL_QUADRANT_ORDER as readonly string[]).includes(g)) {
        c[g as GoalQuadrantId] = (c[g as GoalQuadrantId] ?? 0) + 1;
      }
    }
    return c;
  }, [events, attacker]);

  // Desglose por resultado (gol/atajado/errado/palo) para colorear como el análisis.
  const liveGoalCountsByType = useMemo(() => {
    const acc: Record<string, Partial<Record<GoalQuadrantId, number>>> = {
      goal: {}, saved: {}, post: {}, miss_fault: {}, miss: {},
    };
    for (const e of events) {
      if (e.team !== attacker || !isShotEvent(e.type)) continue;
      const g = e.goalZone;
      if (!g || !(GOAL_QUADRANT_ORDER as readonly string[]).includes(g)) continue;
      const q = g as GoalQuadrantId;
      if (e.type === 'goal') acc.goal[q] = (acc.goal[q] ?? 0) + 1;
      else if (e.type === 'saved') acc.saved[q] = (acc.saved[q] ?? 0) + 1;
      else if (e.type === 'post') acc.post[q] = (acc.post[q] ?? 0) + 1;
      else if (e.type === 'miss') acc.miss[q] = (acc.miss[q] ?? 0) + 1;
    }
    return acc;
  }, [events, attacker]);

  const liveZoneCountsByType = useMemo(() => {
    const acc: Record<string, Partial<Record<CourtZoneId, number>>> = {
      goal: {}, saved: {}, post: {}, miss_fault: {}, miss: {},
    };
    for (const e of events) {
      if (e.team !== attacker || !isShotEvent(e.type) || !e.zone) continue;
      const z = e.zone;
      if (e.type === 'goal') acc.goal[z] = (acc.goal[z] ?? 0) + 1;
      else if (e.type === 'saved') acc.saved[z] = (acc.saved[z] ?? 0) + 1;
      else if (e.type === 'post') acc.post[z] = (acc.post[z] ?? 0) + 1;
      else if (e.type === 'miss' && e.goalZone === 'out') acc.miss_fault[z] = (acc.miss_fault[z] ?? 0) + 1;
      else if (e.type === 'miss') acc.miss[z] = (acc.miss[z] ?? 0) + 1;
    }
    return acc;
  }, [events, attacker]);

  const setAttackerAndReset = (t: Team) => {
    setAttacker(t);
    setDraft({ ...EMPTY_DRAFT, team: t });
  };

  /**
   * After registering an event, optionally rotate attacker to the other team.
   * Only fires for shot/turnover events when the user has the toggle enabled.
   */
  const maybeAutoSwitch = (type: EventType, attackingTeam: Team) => {
    if (!autoSwitch) return;
    if (!eventChangesPossession(type)) return;
    setAttackerAndReset(otherTeam(attackingTeam));
  };

  /**
   * Core UX decision: tapping a goal quadrant is the trigger to OPEN THE
   * OUTCOME POPUP, not a plain selection. This removes the need for
   * separate "Gol/Atajada" buttons because tapping a quadrant already
   * implies the shot hit that specific location.
   *
   * If the same quadrant is tapped twice, we treat the second tap as a
   * deselect — toggle behavior preserved for accidental taps.
   */
  const handleGoalZoneTap = (z: GoalZoneId | null) => {
    if (z === null || draft.goalZone === z) {
      setDraft((d) => ({ ...d, team: attacker, goalZone: null }));
      return;
    }
    const nextDraft: EventDraft = { ...draft, team: attacker, goalZone: z };
    setDraft(nextDraft);
    if (mode === 'quick') return;
    // If court zone already picked, go straight to outcome. Otherwise wait
    // for the user to pick the court zone too.
    if (nextDraft.courtZone) {
      setPendingShot({ draft: nextDraft, step: 'outcome' });
    }
  };

  const handleCourtZoneTap = (z: CourtZoneId | null) => {
    if (z === null || draft.courtZone === z) {
      setDraft((d) => ({ ...d, team: attacker, courtZone: null }));
      return;
    }
    const nextDraft: EventDraft = { ...draft, team: attacker, courtZone: z };
    setDraft(nextDraft);
    // 7m es especial: aún en modo Rápido, dispara el outcome para que el user
    // marque qué pasó (gol/atajada/errado/palo) y asocie un jugador.
    if (mode === 'quick') {
      if (z === '7m') {
        setPendingShot({ draft: nextDraft, step: 'outcome' });
      }
      return;
    }
    // If goal zone already picked (arco → cancha order), fire outcome now.
    if (nextDraft.goalZone) {
      setPendingShot({ draft: nextDraft, step: 'outcome' });
    }
  };

  const handleShotOutcomePicked = (outcome: ShotOutcome, situation: import('@/domain/types').Situation | null) => {
    if (!pendingShot) return;
    setPendingShot({
      ...pendingShot,
      step: 'shooter',
      outcome,
      draft: { ...pendingShot.draft, situation },
    });
  };

  const handleShotShooterPicked = (shooter: PersonRef | null) => {
    if (!pendingShot || !pendingShot.outcome) return;
    const { draft: d, outcome } = pendingShot;

    const reachedGoal = outcome === 'goal' || outcome === 'saved';
    if (!reachedGoal) {
      addEvent(buildEvent({
        type: outcome,
        draft: { ...d, shooter },
        clock,
        quickMode: false,
      }));
      setPendingShot(null);
      setDraft({ ...EMPTY_DRAFT, team: attacker });
      maybeAutoSwitch(outcome, d.team);
      return;
    }

    // Always go through the PlayerPicker for GK — no native prompt.
    setPendingShot({ ...pendingShot, step: 'goalkeeper', shooterPicked: shooter });
  };

  const handleShotGkPicked = (gk: PersonRef | null) => {
    if (!pendingShot || !pendingShot.outcome) return;
    const { draft: d, outcome, shooterPicked } = pendingShot;
    addEvent(buildEvent({
      type: outcome,
      draft: { ...d, shooter: shooterPicked ?? null, goalkeeper: gk },
      clock,
      quickMode: false,
    }));
    setPendingShot(null);
    setDraft({ ...EMPTY_DRAFT, team: attacker });
    maybeAutoSwitch(outcome, d.team);
  };

  const handleNonShotCta = (type: EventType, team: Team) => {
    const kind = rosterKindFor(type);
    if (kind === 'none') {
      // Eventos sin asociación posible (ej. timeout, half_time)
      addEvent(buildEvent({
        type,
        draft: { ...EMPTY_DRAFT, team },
        clock,
        quickMode: mode === 'quick',
      }));
      // Limpiamos la zona ya marcada para que no quede colgada en draft
      setDraft({ ...EMPTY_DRAFT, team: attacker });
      maybeAutoSwitch(type, team);
      return;
    }
    // 🔄 Pérdida: primero preguntamos el motivo, después el jugador.
    if (type === 'turnover') {
      setPendingTurnoverReason({ team, courtZone: draft.courtZone });
      return;
    }
    // En Modo Rápido el picker es opcional pero se ofrece igual
    // (el user puede saltearlo desde el picker)
    // 🔑 Preservamos draft.courtZone para que turnover/exclusion la registren
    setPendingTagged({
      type: type as PendingTagged['type'],
      team,
      courtZone: draft.courtZone,
    });
  };

  const handleTurnoverReasonPicked = (reason: TurnoverReason | null) => {
    if (!pendingTurnoverReason) return;
    const { team, courtZone } = pendingTurnoverReason;
    setPendingTurnoverReason(null);
    setPendingTagged({ type: 'turnover', team, courtZone, turnoverReason: reason });
  };

  const handleTaggedPicked = (p: PersonRef | null) => {
    if (!pendingTagged) return;
    const { type, team, courtZone, turnoverReason } = pendingTagged;
    const kind = rosterKindFor(type);
    addEvent(buildEvent({
      type,
      draft: {
        ...EMPTY_DRAFT,
        team,
        // 🔑 Preservamos la zona de cancha que el usuario haya tocado antes
        // (sin esto, los turnovers/exclusiones nunca aparecen en el mapa de calor)
        courtZone: courtZone ?? null,
        turnoverReason: turnoverReason ?? null,
        shooter: kind === 'possession' ? p : null,
      },
      clock,
      quickMode: false,
      sanctioned: kind === 'sanctioned' ? p : null,
    }));
    setPendingTagged(null);
    // Limpiamos draft.courtZone para que no se aplique al próximo evento
    setDraft({ ...EMPTY_DRAFT, team: attacker });
    maybeAutoSwitch(type, team);
  };

  // ─── Picker context: resolves roster & title for the current step ───
  const pickerContext = useMemo(() => {
    if (pendingShot && pendingShot.step === 'shooter') {
      const { draft: d } = pendingShot;
      const teamObj = teams.find(
        (t) => t.name === (d.team === 'home' ? match.home : match.away),
      );
      const players = teamObj?.players ?? [];
      const { fieldPlayers } = splitRoster(players);
      const adhoc = adhocPlayersFor(events, d.team);
      return {
        open: true,
        kind: 'shooter' as PickerKind,
        teamId: teamObj?.id ?? null,
        players: fieldPlayers,
        adhocPlayers: adhoc,
        teamColor: d.team === 'home' ? match.homeColor : match.awayColor,
        teamName: d.team === 'home' ? match.home : match.away,
        priorityZone: d.courtZone, // ← recomendación por zona
        onPick: handleShotShooterPicked,
      };
    }

    if (pendingShot && pendingShot.step === 'goalkeeper') {
      const { draft: d } = pendingShot;
      const gkIsOurs = d.team === 'away';
      const gkTeamName = gkIsOurs ? match.home : match.away;
      const gkColor = gkIsOurs ? match.homeColor : match.awayColor;
      const gkTeam: Team = gkIsOurs ? 'home' : 'away';
      const teamObj = teams.find((t) => t.name === gkTeamName);
      const players = teamObj?.players ?? [];
      const { goalkeepers } = splitRoster(players);
      return {
        open: true,
        kind: 'goalkeeper' as PickerKind,
        teamId: teamObj?.id ?? null,
        players: goalkeepers,
        adhocPlayers: adhocGoalkeepersFor(events, gkTeam),
        teamColor: gkColor,
        teamName: gkTeamName,
        onPick: handleShotGkPicked,
      };
    }

    if (pendingTagged) {
      const { team } = pendingTagged;
      const teamObj = teams.find(
        (t) => t.name === (team === 'home' ? match.home : match.away),
      );
      const players = teamObj?.players ?? [];
      const adhoc = adhocPlayersFor(events, team);
      return {
        open: true,
        kind: 'sanctioned' as PickerKind,
        teamId: teamObj?.id ?? null,
        players,
        adhocPlayers: adhoc,
        teamColor: team === 'home' ? match.homeColor : match.awayColor,
        teamName: team === 'home' ? match.home : match.away,
        title: pendingTagged.turnoverReason === 'line' ? '¿Quién pisó la línea?'
             : pendingTagged.turnoverReason === 'invasion' ? '¿Quién invadió el área?'
             : undefined,
        onPick: handleTaggedPicked,
      };
    }

    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingShot, pendingTagged, teams, match, events]);

  const handleFinish = async () => {
    if (window.confirm(t.live_finish_confirm)) {
      // ⚠️ Esperamos el reintento final de eventos que hayan fallado en subir
      // durante el partido ANTES de limpiar el store local y navegar — si no,
      // un evento que no llegó a sincronizarse queda huérfano para siempre
      // (finishLive() borra liveEvents, con lo que se pierde el único lugar
      // desde el que se podía reintentar).
      await finishLiveMatchRemote();
      finishLive();
      navigate('/app');
    }
  };
  const handleDiscard = () => {
    if (window.confirm(t.live_discard_confirm)) {
      // ⚠️ Primero soft-delete server-side (lee liveMatch.id del store),
      // recién después limpiar local. Si no, el partido resucita al recargar.
      void discardLiveMatchRemote().finally(() => {});
      closeLive();
      navigate('/app');
    }
  };

  const longRangeActive = draft.courtZone === 'long_range';

  // In Quick mode, paid plans get the SAME simple direct-button flow as Free.
  // We reuse LiveMatchFree and pass it the mode switch so the user can flip
  // back to Completo.
  if (mode === 'quick') {
    return (
      <LiveMatchFree
        modeSwitch={{
          mode,
          onChange: setMode,
          fullLabel: t.live_mode_full,
          quickLabel: t.live_mode_quick,
        }}
      />
    );
  }

  return (
    <div className="pb-4">
      {/* 🧩 Slidebar lateral fijo — visible en todos los breakpoints */}
      <aside
        className="flex flex-col fixed left-2 w-14 top-2 bottom-16 z-40
                   md:left-4 md:w-16 md:bottom-4
                   lg:left-[272px] lg:w-24"
      >
        <LineupSlidebar />
      </aside>

      {/* Contenido principal — padding-left en cada breakpoint para no tapar el slidebar fijo */}
      <div className="space-y-3 min-w-0 pl-16 md:pl-20 lg:pl-28">
      <Scoreboard
        home={match.home}
        away={match.away}
        homeColor={match.homeColor}
        awayColor={match.awayColor}
        homeScore={score.h}
        awayScore={score.a}
        clock={clock}
        onClockChange={setClock}
        allowOvertime={supportsOvertime(match.competition)}
      />

      {/* Attacker selector — arriba de todo para controlar stats y carga */}
      <div className="rounded-lg border border-border bg-surface p-1 flex gap-1">
        {(['home', 'away'] as const).map((t) => {
          const active = attacker === t;
          const label = t === 'home' ? match.home : match.away;
          const color = t === 'home' ? match.homeColor : match.awayColor;
          return (
            <button
              key={t}
              type="button"
              onClick={() => setAttackerAndReset(t)}
              className={cn(
                'flex-1 h-9 text-xs font-medium rounded-md transition-colors flex items-center justify-center gap-1.5 truncate px-2',
                active ? 'bg-primary/15 border border-primary/40 text-primary' : 'text-muted-fg hover:text-fg',
              )}
            >
              <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: color }} />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>

      <LiveStats
        events={events}
        home={match.home}
        away={match.away}
        homeColor={match.homeColor}
        awayColor={match.awayColor}
        focus={attacker}
      />

      {/* Mode + auto-switch */}
      <div className="flex gap-2">
        <div className="rounded-lg border border-border bg-surface p-1 flex flex-1 gap-0.5">
          {(['full', 'quick', 'super_full'] as const).map((m) => {
            const isSuper = m === 'super_full';
            const superLocked = isSuper && !hasFormationAnalysis({ plan, betaActive });
            return (
              <button
                key={m}
                type="button"
                onClick={() => {
                  if (superLocked) {
                    window.location.href = '/app/plan';
                    return;
                  }
                  setMode(m);
                }}
                className={cn(
                  'flex-1 h-9 text-xs font-medium rounded-md transition-colors px-1 leading-tight relative',
                  mode === m ? 'bg-primary/20 text-primary' : 'text-muted-fg hover:text-fg',
                  superLocked && 'opacity-70',
                )}
              >
                {m === 'full' ? t.live_mode_full : m === 'quick' ? t.live_mode_quick : (
                  <span className="inline-flex items-center gap-1">
                    <span className="hidden sm:inline">Super completo</span>
                    <span className="sm:hidden">Súper</span>
                    {superLocked && (
                      <span className="text-[8px] font-bold px-1 py-0.5 rounded bg-[#7C3AED]/20 text-[#7C3AED] uppercase leading-none">
                        Pro +
                      </span>
                    )}
                  </span>
                )}
              </button>
            );
          })}
        </div>

      {mode === 'super_full' && liveLineup.field.length === 0 && (
        <div className="col-span-full basis-full order-last w-full rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 flex items-start gap-2 text-[11px]">
          <span className="text-base leading-none">⚠️</span>
          <div className="flex-1">
            <div className="font-medium text-warning">Falta cargar la formación</div>
            <div className="text-muted-fg leading-relaxed mt-0.5">
              En modo <strong>Super completo</strong> cada evento se guarda con la formación que tenías en cancha. Abrí el slidebar de formación y marcá los jugadores antes de registrar eventos, sino van a quedar sin lineup asociado.
            </div>
          </div>
        </div>
      )}
        <button
          type="button"
          onClick={() => setAutoSwitch(!autoSwitch)}
          className={cn(
            'rounded-lg border px-3 h-10 text-[10px] font-medium transition-colors flex items-center gap-1.5',
            autoSwitch
              ? 'border-primary/40 bg-primary/10 text-primary'
              : 'border-border bg-surface text-muted-fg',
          )}
          title="Cambia automáticamente al otro equipo después de un tiro o pérdida"
        >
          <span aria-hidden>⇄</span>
          <span>Auto: {autoSwitch ? 'ON' : 'OFF'}</span>
        </button>
      </div>

      {/* Step 1: arco — tapping a quadrant triggers the outcome popup */}
      <section>
        <div className="flex items-center gap-2 mb-1.5">
          <StepNumber n={1} />
          <h3 className="text-xs font-medium text-fg">{t.live_step1}</h3>
        </div>
        <div className="max-w-sm md:max-w-md mx-auto">
          <GoalGrid
            selected={draft.goalZone}
            onSelect={handleGoalZoneTap}
            counts={liveGoalCounts}
            countsByType={liveGoalCountsByType}
            shotColors={SHOT_TYPE_COLORS}
          />
        </div>
        <div className="grid grid-cols-2 gap-1.5 mt-2 max-w-sm md:max-w-md mx-auto">
          <OutcomeExtraButton
            label={t.live_fuera}
            active={false}
            tone="neutral"
            onClick={() => {
              // "Fuera / Falta" is a shortcut for a missed shot.
              // (Quick mode is handled by LiveMatchFree — this only runs in full mode.)
              const next: EventDraft = { ...draft, team: attacker, goalZone: 'out' };
              setDraft(next);
              setPendingShot({ draft: next, step: 'shooter', outcome: 'miss' });
            }}
          />
          <OutcomeExtraButton
            label={t.live_palo}
            active={false}
            tone="warning"
            onClick={() => {
              const next: EventDraft = { ...draft, team: attacker, goalZone: 'post' };
              setDraft(next);
              setPendingShot({ draft: next, step: 'shooter', outcome: 'post' });
            }}
          />
        </div>
      </section>

      {/* Step 2: cancha */}
      <section>
        <div className="flex items-center gap-2 mb-1.5">
          <StepNumber n={2} />
          <h3 className="text-xs font-medium text-fg">{t.live_step2}</h3>
        </div>
        <div className="max-w-sm md:max-w-md mx-auto">
          <CourtView
            selectedZone={draft.courtZone === 'long_range' ? null : draft.courtZone}
            onZoneSelect={handleCourtZoneTap}
            heatmap={liveZoneCounts}
            countsByType={liveZoneCountsByType}
            shotColors={SHOT_TYPE_COLORS}
          />
          <button
            type="button"
            onClick={() => handleCourtZoneTap(longRangeActive ? null : 'long_range')}
            className={cn(
              'mt-2 w-full h-10 rounded-md border text-xs font-medium transition-colors duration-fast touch-target',
              longRangeActive
                ? 'border-card/60 bg-card/20 text-card'
                : 'border-card/30 bg-card/5 text-card/80 hover:bg-card/10',
            )}
          >
            {t.live_arco_a_arco}
          </button>
        </div>
      </section>

      {/* Non-shot events (no big shot CTAs anymore) */}
      <section>
        <div className="flex items-center justify-between mb-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-muted-fg">
            {t.live_other_events}
          </div>
          {draft.courtZone && (
            <div className="text-[10px] text-primary">
              📍 Zona <strong className="font-mono">{draft.courtZone}</strong> → se aplicará a Pérdida / 2'
            </div>
          )}
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => handleNonShotCta('turnover', attacker)}
            className="h-10 text-xs"
          >
            🔄 Pérdida
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => handleNonShotCta('exclusion', attacker)}
            className="h-10 text-xs text-exclusion"
          >
            ⏱ 2'
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => handleNonShotCta('timeout', attacker)}
            className="h-10 text-xs"
          >
            ✋ T.M.
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              addEvent(buildEvent({
                type: 'half_time',
                draft: { ...EMPTY_DRAFT, team: attacker },
                clock,
                quickMode: false,
              }));
            }}
            className="h-10 text-xs"
          >
            ⏸ Descanso
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-1.5 mt-1.5">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => handleNonShotCta('yellow_card', attacker)}
            className="h-9 text-xs text-warning"
          >
            🟨 Amarilla
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => handleNonShotCta('blue_card', attacker)}
            className="h-9 text-xs text-primary"
          >
            🟦 Azul
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => handleNonShotCta('red_card', attacker)}
            className="h-9 text-xs text-danger"
          >
            🟥 Roja
          </Button>
        </div>
      </section>

      <EventTimeline
        events={events}
        homeColor={match.homeColor}
        awayColor={match.awayColor}
        onDelete={removeEvent}
        onEdit={(ev) => setEditingEvent(ev)}
      />

      <section className="flex gap-2 pt-2">
        <Button variant="danger" size="sm" onClick={handleDiscard} className="flex-1">
          {t.live_discard}
        </Button>
        <Button onClick={handleFinish} className="flex-[2]">
          {t.live_finish}
        </Button>
      </section>

      {/* Dialogs */}
      <ShotOutcomeDialog
        open={!!pendingShot && pendingShot.step === 'outcome'}
        onClose={() => {
          setPendingShot(null);
          setDraft((d) => ({ ...d, goalZone: null }));
        }}
        goalZone={draft.goalZone}
        courtZone={draft.courtZone}
        onConfirm={handleShotOutcomePicked}
      />

      <TurnoverReasonDialog
        open={!!pendingTurnoverReason}
        onClose={() => setPendingTurnoverReason(null)}
        onPick={handleTurnoverReasonPicked}
      />

      <EventEditDialog
        open={!!editingEvent}
        onClose={() => setEditingEvent(null)}
        event={editingEvent}
        homeName={match.home}
        awayName={match.away}
        onSave={(patch) => {
          if (!editingEvent) return;
          updateEvent(editingEvent.id, patch);
        }}
        onDelete={() => {
          if (!editingEvent) return;
          removeEvent(editingEvent.id);
        }}
      />

      {pickerContext && (
        <PlayerPicker
          open={pickerContext.open}
          onClose={() => {
            setPendingShot(null);
            setPendingTagged(null);
            setDraft((d) => ({ ...d, goalZone: null }));
          }}
          onPick={pickerContext.onPick}
          players={pickerContext.players}
          teamId={pickerContext.teamId}
          adhocPlayers={pickerContext.adhocPlayers}
          teamColor={pickerContext.teamColor}
          teamName={pickerContext.teamName}
          kind={pickerContext.kind}
          priorityZone={'priorityZone' in pickerContext ? pickerContext.priorityZone : null}
          title={'title' in pickerContext ? pickerContext.title : undefined}
        />
      )}
      </div>
    </div>
  );
};

const StepNumber = ({ n }: { n: number }) => (
  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary text-primary-fg text-[11px] font-semibold">
    {n}
  </span>
);

const OutcomeExtraButton = ({
  label,
  active,
  tone,
  onClick,
}: {
  label: string;
  active: boolean;
  tone: 'neutral' | 'warning';
  onClick: () => void;
}) => {
  const base = 'h-9 text-xs font-medium rounded-md border transition-colors duration-fast touch-target';
  const tones = {
    neutral: active
      ? 'border-fg/40 bg-surface-2 text-fg'
      : 'border-border bg-surface-2/50 text-muted-fg hover:text-fg',
    warning: active
      ? 'border-warning/60 bg-warning/20 text-warning'
      : 'border-warning/30 bg-warning/5 text-warning/80 hover:bg-warning/10',
  };
  return (
    <button type="button" onClick={onClick} className={cn(base, tones[tone])}>
      {label}
    </button>
  );
};
