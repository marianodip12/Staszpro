import type { CourtZoneId, EventType, GoalZoneId, HandballEvent, PersonRef, Player, Situation, Team, ThrowType, TurnoverReason } from './types';

// ─── Clock ──────────────────────────────────────────────────────────────

/**
 * Argentine federation handball: 60 minutes in two halves of 30.
 * Copa y Super 8, si el partido termina empatado, juegan un tiempo extra
 * de dos periodos de 5 minutos cada uno (minutos 61..70).
 *
 * We store the clock as seconds elapsed since the current period started.
 * The minute is always derived from seconds + which period we're in.
 */
export type Half = 1 | 2 | 3 | 4;

export const REGULATION_HALF_SEC = 30 * 60;
export const OVERTIME_HALF_SEC = 5 * 60;

/** Competiciones en las que, si hay empate, se juega tiempo extra. */
export const OVERTIME_COMPETITIONS: readonly string[] = ['Copa', 'Super 8'];

export const supportsOvertime = (competition: string | null | undefined): boolean =>
  !!competition && OVERTIME_COMPETITIONS.includes(competition);

/** Duración de un periodo en segundos. Periodos 3 y 4 = tiempo extra. */
export const halfDurationSec = (half: Half): number =>
  half <= 2 ? REGULATION_HALF_SEC : OVERTIME_HALF_SEC;

/** Minutos acumulados antes de cada periodo (1T=0, 2T=30, TE1=60, TE2=65). */
const HALF_MINUTE_OFFSET: Record<Half, number> = { 1: 0, 2: 30, 3: 60, 4: 65 };

/** Segundos absolutos desde el inicio del partido en que arranca un periodo. */
export const halfOffsetSec = (half: Half): number => HALF_MINUTE_OFFSET[half] * 60;

export interface ClockState {
  /** Seconds elapsed within the current half. */
  seconds: number;
  /** Periodo: 1 y 2 = tiempos reglamentarios, 3 y 4 = tiempo extra. */
  half: Half;
  /** True if the clock is currently ticking. */
  running: boolean;
}

export const INITIAL_CLOCK: ClockState = {
  seconds: 0,
  half: 1,
  running: false,
};

/**
 * Resolve the current minute for an event at the given clock state.
 * Rango: 1..60 en tiempo reglamentario, 61..70 en tiempo extra.
 *
 * Minute 0 doesn't exist in handball scoring — we always round UP so
 * anything during the first minute is minute 1. If you stop the clock
 * at 0 exactly, we return 0 — that's only possible before kickoff.
 */
export const clockToMinute = (clock: ClockState): number => {
  const minuteInHalf = clock.seconds === 0 ? 0 : Math.ceil(clock.seconds / 60);
  return HALF_MINUTE_OFFSET[clock.half] + minuteInHalf;
};

/**
 * Tick the clock forward N seconds (from a setInterval or similar).
 * Clamps at the end of the current period — we don't advance past it.
 */
export const tickClock = (clock: ClockState, deltaSeconds: number): ClockState => {
  if (!clock.running) return clock;
  const next = clock.seconds + deltaSeconds;
  return { ...clock, seconds: Math.min(next, halfDurationSec(clock.half)) };
};

/**
 * Adjust the clock manually (for corrections). Clamps to [0, duración del periodo].
 */
export const adjustClock = (clock: ClockState, deltaSeconds: number): ClockState => {
  const next = clock.seconds + deltaSeconds;
  return { ...clock, seconds: Math.max(0, Math.min(next, halfDurationSec(clock.half))) };
};

/**
 * Set the clock directly (used by the manual-input dialog).
 */
export const setClockSeconds = (clock: ClockState, seconds: number): ClockState => ({
  ...clock,
  seconds: Math.max(0, Math.min(seconds, halfDurationSec(clock.half))),
});

// ─── Event draft ────────────────────────────────────────────────────────

/**
 * A partial event the user is building on the Live screen.
 * Becomes a HandballEvent once persisted.
 *
 * Design: having a single draft lets us share the same UI state
 * regardless of whether the user taps zones in arco→cancha order
 * or anywhere in between.
 */
export interface EventDraft {
  team: Team;
  goalZone: GoalZoneId | null;
  courtZone: CourtZoneId | null;
  shooter: PersonRef | null;
  goalkeeper: PersonRef | null;
  situation: Situation | null;
  throwType: ThrowType | null;
  /** Motivo de pérdida — solo para type === 'turnover'. null = sin especificar. */
  turnoverReason: TurnoverReason | null;
}

export const EMPTY_DRAFT: EventDraft = {
  team: 'home',
  goalZone: null,
  courtZone: null,
  shooter: null,
  goalkeeper: null,
  situation: null,
  throwType: null,
  turnoverReason: null,
};

/**
 * Does the draft have enough info to persist as a shot of the given type?
 * For a tagged (non-quick) shot we want both a goal zone and a court zone.
 */
export const isShotDraftComplete = (draft: EventDraft): boolean =>
  draft.goalZone !== null && draft.courtZone !== null;

// ─── Player filtering for selection popups ─────────────────────────────

/**
 * Split the roster into goalkeepers and field players.
 *
 * "Arquero" is the canonical name in our POSITIONS constant, but we
 * also handle variants case-insensitively since users type these manually.
 */
export const isGoalkeeper = (p: Player): boolean =>
  (p.position ?? '').trim().toLowerCase().startsWith('arquero');

export interface RosterSplit {
  goalkeepers: Player[];
  fieldPlayers: Player[];
}

export const splitRoster = (players: Player[]): RosterSplit => {
  const goalkeepers: Player[] = [];
  const fieldPlayers: Player[] = [];
  for (const p of players) {
    if (isGoalkeeper(p)) goalkeepers.push(p);
    else fieldPlayers.push(p);
  }
  return { goalkeepers, fieldPlayers };
};

/**
 * For a given event type, return which roster we should show the popup for.
 *
 *  - goal / miss / post     → shooter (field players)
 *  - saved                  → *also* shooter (the one who shot, even though
 *                              the saver is the opposing GK)
 *  - turnover               → the player who lost possession
 *  - exclusion / cards      → the sanctioned player
 *  - timeout / half_time    → no player
 *
 * The companion `needsOpposingGK` flag tells us whether we should ALSO
 * record the opposing GK (always true for saved, optionally for goal).
 */
export type PopupRosterKind = 'shooter' | 'sanctioned' | 'possession' | 'none';

export const rosterKindFor = (type: EventType): PopupRosterKind => {
  switch (type) {
    case 'goal':
    case 'miss':
    case 'saved':
    case 'post':
      return 'shooter';
    case 'turnover':
      return 'possession';
    case 'exclusion':
    case 'red_card':
    case 'blue_card':
    case 'yellow_card':
      return 'sanctioned';
    default:
      return 'none';
  }
};

// ─── Build a HandballEvent from a draft ────────────────────────────────

export interface BuildEventInput {
  type: EventType;
  draft: EventDraft;
  clock: ClockState;
  quickMode: boolean;
  sanctioned?: PersonRef | null;
}

export const buildEvent = (input: BuildEventInput): Omit<HandballEvent, 'id' | 'hScore' | 'aScore'> => {
  const { type, draft, clock, quickMode, sanctioned } = input;
  return {
    min: clockToMinute(clock),
    team: draft.team,
    type,
    zone: draft.courtZone,
    goalZone: draft.goalZone,
    situation: draft.situation,
    throwType: draft.throwType,
    turnoverReason: type === 'turnover' ? draft.turnoverReason : null,
    shooter: draft.shooter,
    goalkeeper: draft.goalkeeper,
    sanctioned: sanctioned ?? null,
    quickMode,
    completed: true,
  };
};

// ─── Event type → tone for visual grouping ─────────────────────────────

/**
 * Decides whether an event type benefits from having both a court zone
 * and a goal zone tagged. All shot events do; everything else uses at
 * most a court zone (or nothing).
 */
export const wantsGoalZone = (type: EventType): boolean =>
  type === 'goal' || type === 'miss' || type === 'saved' || type === 'post';

export const wantsCourtZone = (type: EventType): boolean =>
  wantsGoalZone(type) || type === 'turnover' || type === 'exclusion';
