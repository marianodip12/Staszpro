import { useEffect, useState, useCallback, useMemo } from 'react';
import { supabase } from './supabase';
import { useAuth } from './auth';

export type Plan = 'free' | 'pro' | 'pro_plus' | 'club' | 'elite';

/**
 * PROMO 30 DÍAS (fin de año 2026): todo el que tenga cuenta o se registre
 * hasta PROMO_SIGNUP_END recibe PROMO_DAYS días con todos los planes pagos
 * desbloqueados, contados desde PROMO_START (usuarios existentes) o desde su
 * registro (usuarios nuevos). Internamente reutiliza el flag `betaActive`.
 *
 * Espejo en la BD: public.promo_until_for() en
 * db/migrations/20261227_promo_30_dias.sql. Si cambiás una fecha acá,
 * cambiala allá.
 */
export const PROMO_START = new Date('2026-12-27T00:00:00-03:00');
export const PROMO_SIGNUP_END = new Date('2026-12-31T23:59:59-03:00');
export const PROMO_DAYS = 30;

/**
 * Texto de los botones de planes pagos mientras todavía se puede entrar a la
 * promo (hasta PROMO_SIGNUP_END). Después devuelve null.
 */
export const promoCtaLabel = (now: number = Date.now()): string | null => {
  if (now > PROMO_SIGNUP_END.getTime()) return null;
  const end = PROMO_SIGNUP_END.toLocaleDateString('es-AR', {
    day: 'numeric', month: 'numeric', timeZone: 'America/Argentina/Buenos_Aires',
  });
  return `Gratis por ${PROMO_DAYS} días · hasta el ${end}`;
};

/** Fin de la promo para un usuario según su fecha de alta, o null si no aplica. */
export const promoUntilFor = (createdAt: string | undefined | null): Date | null => {
  if (!createdAt) return null;
  const created = new Date(createdAt);
  if (Number.isNaN(created.getTime()) || created > PROMO_SIGNUP_END) return null;
  const start = Math.max(created.getTime(), PROMO_START.getTime());
  return new Date(start + PROMO_DAYS * 24 * 60 * 60 * 1000);
};

export interface PlanInfo {
  plan: Plan;
  isAdmin: boolean;
  matchCount: number;
  matchLimit: number; // -1 = ilimitado
  canCreateMatch: boolean;
  loading: boolean;
  /** True si el usuario está dentro de su promo (todo desbloqueado). */
  betaActive: boolean;
  /** Fecha en que termina la promo del usuario (null si no le aplica). */
  betaUntil: Date | null;
}

const DEFAULT_PLAN_INFO: Omit<PlanInfo, 'betaActive' | 'betaUntil'> = {
  plan: 'free',
  isAdmin: false,
  matchCount: 0,
  matchLimit: 10,
  canCreateMatch: true,
  loading: true,
};

/**
 * Compatibilidad: hasCompleteMode/hasVideoAndAI aceptan tanto un `Plan`
 * crudo como un objeto `{plan, betaActive}`. Si pasás el objeto y la beta
 * está activa, devuelven true sin importar el plan.
 */
export type PlanOrInfo = Plan | { plan: Plan; betaActive?: boolean };

const resolve = (p: PlanOrInfo): { plan: Plan; betaActive: boolean } => {
  if (typeof p === 'string') return { plan: p, betaActive: false };
  return { plan: p.plan, betaActive: p.betaActive === true };
};

// ─── Admin plan preview override ─────────────────────────────────────────────
// Lets an admin preview the app as Free/Pro/Club/Elite without changing their
// real plan. Stored in localStorage so it persists across page navigations.
// When a preview is active, the beta unlock is also disabled so the admin sees
// exactly what that plan tier really gets.

const PREVIEW_KEY = 'statzpro_admin_plan_preview';

export type PlanPreview = Plan | null;

export const getPlanPreview = (): PlanPreview => {
  try {
    const v = localStorage.getItem(PREVIEW_KEY);
    if (v === 'free' || v === 'pro' || v === 'pro_plus' || v === 'club' || v === 'elite') return v;
  } catch { /* ignore */ }
  return null;
};

export const setPlanPreview = (p: PlanPreview): void => {
  try {
    if (p === null) localStorage.removeItem(PREVIEW_KEY);
    else localStorage.setItem(PREVIEW_KEY, p);
    // Notify listeners in the same tab
    window.dispatchEvent(new Event('statzpro-plan-preview-change'));
  } catch { /* ignore */ }
};

export const usePlan = (): PlanInfo & { refresh: () => Promise<void> } => {
  const { user } = useAuth();
  const [info, setInfo] = useState<Omit<PlanInfo, 'betaActive' | 'betaUntil'>>(DEFAULT_PLAN_INFO);
  const [preview, setPreview] = useState<PlanPreview>(() => getPlanPreview());

  // Listen for preview changes (from the admin selector)
  useEffect(() => {
    const handler = () => setPreview(getPlanPreview());
    window.addEventListener('statzpro-plan-preview-change', handler);
    window.addEventListener('storage', handler);
    return () => {
      window.removeEventListener('statzpro-plan-preview-change', handler);
      window.removeEventListener('storage', handler);
    };
  }, []);

  // La promo desbloquea todo — pero se DESACTIVA mientras el admin previsualiza
  // un plan, para que vea el gating real de ese tier.
  const promoUntil = useMemo(() => promoUntilFor(user?.created_at), [user?.created_at]);
  const betaActive = useMemo(
    () => preview === null && promoUntil !== null && Date.now() < promoUntil.getTime(),
    [preview, promoUntil],
  );

  const refresh = useCallback(async () => {
    if (!user) {
      setInfo({ ...DEFAULT_PLAN_INFO, loading: false });
      return;
    }

    const { data, error } = await supabase.rpc('get_my_plan');
    if (error || !data || data.length === 0) {
      console.error('[plan] error:', error?.message);
      setInfo({ ...DEFAULT_PLAN_INFO, loading: false });
      return;
    }

    const row = data[0];
    setInfo({
      plan: row.plan as Plan,
      isAdmin: row.is_admin,
      matchCount: row.match_count,
      matchLimit: row.match_limit,
      canCreateMatch: row.can_create_match,
      loading: false,
    });
  }, [user]);

  useEffect(() => { refresh(); }, [refresh]);

  // If a preview is active, override the plan the rest of the app sees.
  // isAdmin stays true so the admin can still turn the preview off.
  const effectivePlan: Plan = preview ?? info.plan;
  const effectiveLimit = preview
    ? (preview === 'pro_plus' || preview === 'club' || preview === 'elite' ? -1 : preview === 'pro' ? 50 : 10)
    : info.matchLimit;

  return {
    ...info,
    plan: effectivePlan,
    matchLimit: effectiveLimit,
    betaActive,
    betaUntil: promoUntil,
    refresh,
  };
};

// Helper: ¿este plan (o este {plan, betaActive}) tiene acceso al Modo Completo?
export const hasCompleteMode = (p: PlanOrInfo): boolean => {
  const { plan, betaActive } = resolve(p);
  if (betaActive) return true;
  return plan === 'pro' || plan === 'pro_plus' || plan === 'club' || plan === 'elite';
};

// Helper: ¿este plan tiene acceso a videos + IA?
export const hasVideoAndAI = (p: PlanOrInfo): boolean => {
  const { plan, betaActive } = resolve(p);
  if (betaActive) return true;
  return plan === 'club' || plan === 'elite';
};

// Helper: ¿este plan tiene el análisis por formación?
export const hasFormationAnalysis = (p: PlanOrInfo): boolean => {
  const { plan, betaActive } = resolve(p);
  if (betaActive) return true;
  return plan === 'pro_plus' || plan === 'club' || plan === 'elite';
};

/** Días restantes de promo (round-up, mínimo 0). */
export const betaDaysLeft = (until: Date | null): number => {
  if (!until) return 0;
  const ms = until.getTime() - Date.now();
  if (ms <= 0) return 0;
  return Math.ceil(ms / (1000 * 60 * 60 * 24));
};
