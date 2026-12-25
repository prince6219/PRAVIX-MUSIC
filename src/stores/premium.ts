/**
 * Premium store — manages reactive state for Pravix Lifetime Premium Launch Offer,
 * user entitlements, backend-calculated checkout, and admin launch configuration.
 */

import { create } from "zustand";
import { requireBridge } from "../lib/bridge";
import type {
  AdminLaunchConfig,
  PaymentRecord,
  PremiumPlan,
  PremiumPricing,
  UserEntitlement,
} from "../types";

interface PremiumState {
  pricing: PremiumPricing | null;
  entitlement: UserEntitlement | null;
  paymentHistory: PaymentRecord[];
  adminConfig: AdminLaunchConfig | null;
  loading: boolean;
  purchasing: boolean;
  modalOpen: boolean;
  adminModalOpen: boolean;
  lastLoadedAt: number;

  openModal: () => void;
  closeModal: () => void;
  openAdminModal: () => void;
  closeAdminModal: () => void;

  refresh: () => Promise<void>;
  loadPricing: () => Promise<PremiumPricing | null>;
  loadEntitlement: () => Promise<UserEntitlement | null>;
  loadPaymentHistory: () => Promise<PaymentRecord[]>;
  loadAdminConfig: () => Promise<AdminLaunchConfig | null>;
  purchasePlan: (
    plan?: PremiumPlan,
    method?: string,
    details?: { utr?: string; upiId?: string }
  ) => Promise<{ success: boolean; message: string; payment?: PaymentRecord; entitlement?: UserEntitlement }>;
  updateAdminConfig: (patch: Partial<AdminLaunchConfig>) => Promise<void>;
}

export const usePremium = create<PremiumState>()((set, get) => ({
  pricing: null,
  entitlement: null,
  paymentHistory: [],
  adminConfig: null,
  loading: false,
  purchasing: false,
  modalOpen: false,
  adminModalOpen: false,
  lastLoadedAt: 0,

  openModal: () => {
    set({ modalOpen: true });
    void get().refresh();
  },

  closeModal: () => set({ modalOpen: false }),

  openAdminModal: () => {
    set({ adminModalOpen: true });
    void get().loadAdminConfig();
  },

  closeAdminModal: () => set({ adminModalOpen: false }),

  refresh: async () => {
    set({ loading: true });
    try {
      await Promise.all([get().loadPricing(), get().loadEntitlement(), get().loadPaymentHistory()]);
    } finally {
      set({ loading: false, lastLoadedAt: Date.now() });
    }
  },

  loadPricing: async () => {
    try {
      const bridge = requireBridge();
      const pricing = await bridge.getPremiumPricing();
      set({ pricing });
      return pricing;
    } catch (err) {
      console.warn("[pravix] failed to load premium pricing:", err);
      return null;
    }
  },

  loadEntitlement: async () => {
    try {
      const bridge = requireBridge();
      const entitlement = await bridge.getEntitlement();
      set({ entitlement });
      return entitlement;
    } catch (err) {
      console.warn("[pravix] failed to load entitlement:", err);
      return null;
    }
  },

  loadPaymentHistory: async () => {
    try {
      const bridge = requireBridge();
      const paymentHistory = await bridge.getPaymentHistory();
      set({ paymentHistory });
      return paymentHistory;
    } catch (err) {
      console.warn("[pravix] failed to load payment history:", err);
      return [];
    }
  },

  loadAdminConfig: async () => {
    try {
      const bridge = requireBridge();
      const adminConfig = await bridge.getAdminLaunchConfig();
      set({ adminConfig });
      return adminConfig;
    } catch (err) {
      console.warn("[pravix] failed to load admin launch config:", err);
      return null;
    }
  },

  purchasePlan: async (plan: PremiumPlan = "lifetime", method = "upi", details?: { utr?: string; upiId?: string }) => {
    set({ purchasing: true });
    try {
      const bridge = requireBridge();
      const res = await bridge.createPremiumOrder(plan, method, details);
      if (res.success) {
        set((state) => ({
          entitlement: res.entitlement,
          paymentHistory: [res.payment, ...state.paymentHistory],
        }));
        await get().loadPricing();
      }
      return { success: res.success, message: res.message, payment: res.payment, entitlement: res.entitlement };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Checkout failed. Please try again.";
      return { success: false, message: msg };
    } finally {
      set({ purchasing: false });
    }
  },

  updateAdminConfig: async (patch: Partial<AdminLaunchConfig>) => {
    set({ loading: true });
    try {
      const bridge = requireBridge();
      const updated = await bridge.updateAdminLaunchConfig(patch);
      set({ adminConfig: updated });
      await get().loadPricing();
    } finally {
      set({ loading: false });
    }
  },
}));
