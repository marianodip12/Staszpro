import { describe, expect, it } from 'vitest';
import {
  clockToMinute,
  adjustClock,
  setClockSeconds,
  tickClock,
  supportsOvertime,
  halfDurationSec,
  type ClockState,
} from '../live';
import { clockToAbsSec, getActiveExclusions } from '../exclusions';
import { keyMoments } from '../evolution';
import { buildTurnoverBreakdown } from '../stats';
import { TURNOVER_REASON_ORDER, TURNOVER_REASONS } from '../constants';
import type { HandballEvent } from '../types';

const clock = (half: 1 | 2 | 3 | 4, seconds: number): ClockState => ({ half, seconds, running: false });

const ev = (p: Partial<HandballEvent> & Pick<HandballEvent, 'min' | 'team' | 'type'>): HandballEvent => ({
  id: `${p.min}-${p.type}-${p.team}`,
  hScore: 0,
  aScore: 0,
  quickMode: false,
  completed: true,
  ...p,
} as HandballEvent);

describe('tiempo extra — reloj y minutos', () => {
  it('solo Copa y Super 8 admiten tiempo extra', () => {
    expect(supportsOvertime('Copa')).toBe(true);
    expect(supportsOvertime('Super 8')).toBe(true);
    expect(supportsOvertime('Liga')).toBe(false);
    expect(supportsOvertime('Amistoso')).toBe(false);
    expect(supportsOvertime(null)).toBe(false);
  });

  it('periodos extra duran 5 minutos; reglamentarios, 30', () => {
    expect(halfDurationSec(1)).toBe(1800);
    expect(halfDurationSec(2)).toBe(1800);
    expect(halfDurationSec(3)).toBe(300);
    expect(halfDurationSec(4)).toBe(300);
  });

  it('minutos: TE1 = 61..65, TE2 = 66..70', () => {
    expect(clockToMinute(clock(2, 1800))).toBe(60);
    expect(clockToMinute(clock(3, 1))).toBe(61);
    expect(clockToMinute(clock(3, 300))).toBe(65);
    expect(clockToMinute(clock(4, 1))).toBe(66);
    expect(clockToMinute(clock(4, 300))).toBe(70);
  });

  it('el reloj del tiempo extra no pasa de 5 minutos', () => {
    expect(setClockSeconds(clock(3, 0), 999).seconds).toBe(300);
    expect(adjustClock(clock(4, 290), 30).seconds).toBe(300);
    expect(tickClock({ ...clock(3, 299), running: true }, 10).seconds).toBe(300);
  });

  it('reglamentario sigue igual: 30 minutos por tiempo', () => {
    expect(setClockSeconds(clock(1, 0), 5000).seconds).toBe(1800);
    expect(clockToMinute(clock(1, 61))).toBe(2);
  });

  it('tiempo absoluto encadena los periodos sin solaparse', () => {
    expect(clockToAbsSec(clock(1, 0))).toBe(0);
    expect(clockToAbsSec(clock(2, 0))).toBe(1800);
    expect(clockToAbsSec(clock(3, 0))).toBe(3600);
    expect(clockToAbsSec(clock(4, 0))).toBe(3900);
    expect(clockToAbsSec(clock(4, 300))).toBe(4200);
  });
});

describe('tiempo extra — exclusiones que cruzan periodos', () => {
  it('una 2\' cometida al final del 2T sigue activa al comienzo del tiempo extra', () => {
    const events = [ev({ min: 60, team: 'home', type: 'exclusion', sanctioned: { name: 'X', number: 7 } })];
    const act = getActiveExclusions(events, 'home', clock(3, 30));
    expect(act).toHaveLength(1);
    expect(act[0].playerNum).toBe(7);
  });
});

describe('evolución con tiempo extra', () => {
  it('agrega el cierre del tiempo extra solo si hubo eventos > 60', () => {
    const sinOT = keyMoments([ev({ min: 10, team: 'home', type: 'goal' })]);
    expect(sinOT.map((m) => m.minute)).toEqual([15, 30, 45, 60]);

    const conOT = keyMoments([ev({ min: 66, team: 'away', type: 'goal' })]);
    expect(conOT.map((m) => m.minute)).toEqual([15, 30, 45, 60, 70]);
    expect(conOT[4].label).toBe('Final TE');
  });
});

describe('motivos de pérdida nuevos', () => {
  it('línea e invasión están en el catálogo y en el desglose', () => {
    expect(TURNOVER_REASON_ORDER).toContain('line');
    expect(TURNOVER_REASON_ORDER).toContain('invasion');
    expect(TURNOVER_REASONS.line.label).toBe('Pisó la línea');
    expect(TURNOVER_REASONS.invasion.label).toBe('Invasión');

    const b = buildTurnoverBreakdown([
      ev({ min: 5, team: 'home', type: 'turnover', turnoverReason: 'line', shooter: { name: 'Cruz', number: 16 } }),
      ev({ min: 9, team: 'home', type: 'turnover', turnoverReason: 'invasion', shooter: { name: 'Cruz', number: 16 } }),
      ev({ min: 12, team: 'away', type: 'turnover', turnoverReason: 'invasion' }),
    ]);
    expect(b.home.line).toBe(1);
    expect(b.home.invasion).toBe(1);
    expect(b.away.invasion).toBe(1);
    const cruz = b.byPlayer.find((p) => p.name === 'Cruz');
    expect(cruz?.byReason.invasion).toBe(1);
    expect(cruz?.byReason.line).toBe(1);
  });
});
