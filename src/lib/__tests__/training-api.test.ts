import { describe, expect, it, vi } from 'vitest';

vi.mock('../supabase', () => ({ supabase: {} }));

import { whatsappUrl } from '../training-api';

describe('whatsappUrl', () => {
  it('con + usa el número tal cual', () => {
    expect(whatsappUrl('+5491123456789')).toBe('https://wa.me/5491123456789');
  });

  it('sin código de país asume Argentina y saca el 0', () => {
    expect(whatsappUrl('01145678901')).toBe('https://wa.me/541145678901');
  });

  it('agrega el texto codificado', () => {
    expect(whatsappUrl('+54911', 'Hola!')).toBe('https://wa.me/54911?text=Hola!');
  });
});
