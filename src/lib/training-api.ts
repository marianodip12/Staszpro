import { supabase } from './supabase';

/**
 * Capacitaciones 1 a 1: el entrenador SOLICITA (teléfono, temas, cuándo
 * puede) y el admin la agenda (fecha + link de videollamada).
 * Schema y RPCs: db/migrations/20261227_capacitaciones_*.sql
 * Los usuarios solo acceden vía RPC; el admin además escribe directo en
 * training_requests (RLS lo habilita solo a admins).
 */

export type TrainingRequestStatus =
  | 'pending' | 'contacted' | 'scheduled' | 'done' | 'dismissed' | 'cancelled';

export interface MyTrainingRequest {
  id: string;
  phone: string;
  topic: string | null;
  availability: string | null;
  status: TrainingRequestStatus;
  scheduled_at: string | null;
  duration_min: number;
  meeting_url: string | null;
  created_at: string;
}

export interface AdminTrainingRequest extends MyTrainingRequest {
  user_id: string;
  user_email: string | null;
  full_name: string | null;
  club_name: string | null;
}

const unwrap = <T>(res: { data: T | null; error: { message: string } | null }): T => {
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []) as T;
};

// ─── Usuario ───────────────────────────────────────────────────────────

/** Pedir capacitación. Si ya hay una abierta, se actualiza. */
export const createTrainingRequest = async (
  phone: string,
  topic: string,
  availability: string,
): Promise<void> => {
  const { error } = await supabase.rpc('create_training_request', {
    p_phone: phone, p_topic: topic, p_availability: availability,
  });
  if (error) throw new Error(error.message);
};

/** Mi solicitud activa (abierta o agendada que todavía no pasó), o null. */
export const getMyTrainingRequest = async (): Promise<MyTrainingRequest | null> => {
  const rows = unwrap<MyTrainingRequest[]>(await supabase.rpc('get_my_training_request'));
  return rows[0] ?? null;
};

export const cancelMyTrainingRequest = async (requestId: string): Promise<void> => {
  const { error } = await supabase.rpc('cancel_my_training_request', { p_request_id: requestId });
  if (error) throw new Error(error.message);
};

// ─── Admin ─────────────────────────────────────────────────────────────

export const adminListRequests = async (): Promise<AdminTrainingRequest[]> =>
  unwrap(await supabase.rpc('admin_list_training_requests'));

export const adminUpdateRequest = async (
  requestId: string,
  patch: {
    status?: TrainingRequestStatus;
    scheduled_at?: string | null;
    duration_min?: number;
    meeting_url?: string | null;
  },
): Promise<void> => {
  const { error } = await supabase
    .from('training_requests')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', requestId);
  if (error) throw new Error(error.message);
};

// ─── Formato ───────────────────────────────────────────────────────────

export const formatDay = (iso: string): string =>
  new Date(iso).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });

export const formatTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });

export const isHttpUrl = (u: string | null | undefined): u is string => !!u && /^https?:\/\//i.test(u);

/** ISO → valor para <input type="datetime-local"> en hora local. */
export const toLocalInput = (iso: string | null): string => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * Link de WhatsApp para un teléfono guardado. Con '+' se usa tal cual; sin
 * código de país se asume Argentina (se saca el 0 inicial y se antepone 54).
 * Es una aproximación: mostrá siempre también el número crudo.
 */
export const whatsappUrl = (phone: string, text?: string): string => {
  let digits = phone.replace(/\D/g, '');
  if (!phone.trim().startsWith('+')) digits = '54' + digits.replace(/^0+/, '');
  const q = text ? `?text=${encodeURIComponent(text)}` : '';
  return `https://wa.me/${digits}${q}`;
};
