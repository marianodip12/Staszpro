import { supabase } from './supabase';

/**
 * Capacitaciones 1 a 1. Schema y RPCs: db/migrations/20261227_capacitaciones.sql
 * Los usuarios solo acceden vía RPC; el admin además escribe directo en las
 * tablas (RLS lo habilita solo a admins).
 */

export interface TrainingSlot {
  id: string;
  starts_at: string;
  duration_min: number;
  note: string | null;
}

export type TrainingStatus = 'booked' | 'cancelled' | 'done';

export interface MyTrainingBooking {
  id: string;
  slot_id: string;
  starts_at: string;
  duration_min: number;
  topic: string | null;
  status: TrainingStatus;
  meeting_url: string | null;
  created_at: string;
}

export interface AdminTrainingSlot {
  slot_id: string;
  starts_at: string;
  duration_min: number;
  note: string | null;
  booking_id: string | null;
  user_id: string | null;
  user_email: string | null;
  topic: string | null;
  status: TrainingStatus | null;
  meeting_url: string | null;
  booked_at: string | null;
}

const unwrap = <T>(res: { data: T | null; error: { message: string } | null }): T => {
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []) as T;
};

// ─── Usuario ───────────────────────────────────────────────────────────

export const listAvailableSlots = async (): Promise<TrainingSlot[]> =>
  unwrap(await supabase.rpc('get_available_training_slots'));

export const listMyBookings = async (): Promise<MyTrainingBooking[]> =>
  unwrap(await supabase.rpc('get_my_training_bookings'));

export const bookSlot = async (slotId: string, topic: string): Promise<void> => {
  const { error } = await supabase.rpc('book_training_slot', { p_slot_id: slotId, p_topic: topic });
  if (error) throw new Error(error.message);
};

export const cancelMyBooking = async (bookingId: string): Promise<void> => {
  const { error } = await supabase.rpc('cancel_my_training_booking', { p_booking_id: bookingId });
  if (error) throw new Error(error.message);
};

// ─── Admin ─────────────────────────────────────────────────────────────

export const adminListSlots = async (): Promise<AdminTrainingSlot[]> =>
  unwrap(await supabase.rpc('admin_list_training_slots'));

export const adminCreateSlots = async (
  startsAt: Date[],
  durationMin: number,
  note: string,
): Promise<void> => {
  const rows = startsAt.map((d) => ({
    starts_at: d.toISOString(),
    duration_min: durationMin,
    note: note.trim() || null,
  }));
  const { error } = await supabase.from('training_slots').insert(rows);
  if (error) throw new Error(error.message);
};

export const adminDeleteSlot = async (slotId: string): Promise<void> => {
  const { error } = await supabase
    .from('training_slots')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', slotId);
  if (error) throw new Error(error.message);
};

export const adminUpdateBooking = async (
  bookingId: string,
  patch: { status?: TrainingStatus; meeting_url?: string | null },
): Promise<void> => {
  const { error } = await supabase
    .from('training_bookings')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', bookingId);
  if (error) throw new Error(error.message);
};

// ─── Formato ───────────────────────────────────────────────────────────

export const formatSlotDay = (iso: string): string =>
  new Date(iso).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });

export const formatSlotTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });

/** Agrupa por día local (YYYY-MM-DD), preservando el orden de entrada. */
export const groupByDay = <T extends { starts_at: string }>(items: T[]): [string, T[]][] => {
  const map = new Map<string, T[]>();
  for (const it of items) {
    const d = new Date(it.starts_at);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const list = map.get(key);
    if (list) list.push(it);
    else map.set(key, [it]);
  }
  return [...map.entries()];
};
