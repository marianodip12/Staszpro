import { describe, expect, it, vi } from 'vitest';

vi.mock('../supabase', () => ({ supabase: {} }));
import { promoCtaLabel, promoUntilFor, PROMO_START } from '../use-plan';

const DAY = 24 * 60 * 60 * 1000;

describe('promoUntilFor', () => {
  it('usuario existente: 30 días desde el inicio de la promo', () => {
    expect(promoUntilFor('2026-05-01T12:00:00Z')?.getTime()).toBe(PROMO_START.getTime() + 30 * DAY);
  });

  it('alta durante la promo: 30 días desde el registro', () => {
    const created = '2026-12-30T15:00:00-03:00';
    expect(promoUntilFor(created)?.getTime()).toBe(new Date(created).getTime() + 30 * DAY);
  });

  it('alta después del 31/12 23:59 ART: sin promo', () => {
    expect(promoUntilFor('2027-01-01T00:00:00-03:00')).toBeNull();
  });

  it('sin fecha: sin promo', () => {
    expect(promoUntilFor(undefined)).toBeNull();
    expect(promoUntilFor('no-es-fecha')).toBeNull();
  });
});

describe('promoCtaLabel', () => {
  it('antes del cierre muestra el texto de la promo', () => {
    expect(promoCtaLabel(new Date('2026-12-28T12:00:00-03:00').getTime()))
      .toBe('Gratis por 30 días · hasta el 31/12');
  });

  it('después del 31/12 23:59 ART devuelve null', () => {
    expect(promoCtaLabel(new Date('2027-01-01T00:00:01-03:00').getTime())).toBeNull();
  });
});
