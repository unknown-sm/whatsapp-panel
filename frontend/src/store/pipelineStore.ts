import { create } from "zustand";
import api from "../services/api";

export interface Pipeline {
  id: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  stages: PipelineStage[];
  _count?: { deals: number };
}

export interface PipelineStage {
  id: string;
  name: string;
  pipelineId: string;
  order: number;
  color: string;
  /** Reservado para marcar etapas ganadas/perdidas (aún no viene del backend). */
  kind?: "won" | "lost" | "open" | null;
}

export type DealInput = Omit<Partial<Deal>, "expectedCloseDate"> & {
  expectedCloseDate?: Date | string | null;
};

export interface Deal {
  id: string;
  name: string;
  value: number;
  currency: string;
  contactId: string | null;
  stageId: string;
  pipelineId: string;
  status: "OPEN" | "WON" | "LOST";
  priority: "LOW" | "MEDIUM" | "HIGH";
  assignedToId: string | null;
  expectedCloseDate: string | null;
  source: string | null;
  tags: string[];
  notes: string | null;
  createdAt: string;
  metaOrderEventSentAt?: string | null;
  metaOutcomeEvent?: string | null;
  metaOutcomeEventSentAt?: string | null;
  orderTracking?: {
    humanContacted: boolean;
    autoStage: "human_reconfirmed" | "in_transit" | null;
    stateLabel:
      | "no_contact"
      | "awaiting_customer"
      | "auto_reconfirmed"
      | "auto_in_transit"
      | "manual";
    scheduledForTomorrow?: boolean;
  };
  stage?: { id: string; name: string; kind?: string | null; color?: string } | null;
  contact: {
    id: string;
    name: string | null;
    phone: string;
    latitude?: number | null;
    longitude?: number | null;
    address?: string | null;
    locationName?: string | null;
    conversations?: { id: string }[];
  } | null;
  assignedTo: { id: string; name: string | null; email: string } | null;
}

interface PipelineState {
  pipelines: Pipeline[];
  deals: Deal[];
  currentPipeline: Pipeline | null;
  isLoading: boolean;
  error: string | null;
  stats: any;
  fetchPipelines: () => Promise<void>;
  fetchPipeline: (id: string) => Promise<void>;
  createPipeline: (data: Partial<Pipeline>) => Promise<void>;
  createStage: (data: Partial<PipelineStage>) => Promise<void>;
  fetchDeals: (filters?: any) => Promise<void>;
  createDeal: (data: DealInput) => Promise<void>;
  updateDeal: (id: string, data: DealInput) => Promise<void>;
  moveDeal: (dealId: string, stageId: string) => Promise<void>;
  updateDealOrderStage: (
    dealId: string,
    orderStage: "bot_confirmed" | "human_reconfirmed" | "in_transit" | "delivered" | "cancelled" | "curious",
  ) => Promise<void>;
  rescheduleDeal: (dealId: string, date: string) => Promise<void>;
  deleteDeal: (id: string) => Promise<void>;
  fetchStats: (pipelineId: string) => Promise<void>;
}

export const usePipelineStore = create<PipelineState>((set, get) => ({
  pipelines: [],
  deals: [],
  currentPipeline: null,
  isLoading: false,
  error: null,
  stats: null,

  fetchPipelines: async () => {
    set({ isLoading: true, error: null });
    try {
      const res = await api.get("/api/pipeline");
      set({ pipelines: res.data, isLoading: false });
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al cargar pipelines", isLoading: false });
    }
  },

  fetchPipeline: async (id: string) => {
    set({ isLoading: true, error: null });
    try {
      const res = await api.get(`/api/pipeline/${id}`);
      set({ currentPipeline: res.data, isLoading: false });
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al cargar pipeline", isLoading: false });
    }
  },

  createPipeline: async (data) => {
    set({ isLoading: true, error: null });
    try {
      await api.post("/api/pipeline", data);
      await get().fetchPipelines();
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al crear pipeline", isLoading: false });
    }
  },

  createStage: async (data) => {
    try {
      await api.post("/api/pipeline/stages", data);
      await get().fetchPipelines();
      if (get().currentPipeline) {
        await get().fetchPipeline(get().currentPipeline!.id);
      }
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al crear etapa" });
    }
  },

  fetchDeals: async (filters) => {
    set({ isLoading: true, error: null });
    try {
      const res = await api.get("/api/pipeline/deals/all", { params: filters });
      set({ deals: res.data, isLoading: false });
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al cargar deals", isLoading: false });
    }
  },

  createDeal: async (data) => {
    try {
      await api.post("/api/pipeline/deals", data);
      await get().fetchDeals({ pipelineId: data.pipelineId });
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al crear deal" });
    }
  },

  updateDeal: async (id, data) => {
    try {
      await api.patch(`/api/pipeline/deals/${id}`, data);
      await get().fetchDeals({ pipelineId: get().currentPipeline?.id });
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al actualizar deal" });
    }
  },

  moveDeal: async (dealId, stageId) => {
    try {
      const { data } = await api.post("/api/pipeline/deals/move", { dealId, stageId });
      set((state) => ({
        deals: state.deals.map((d) =>
          d.id === dealId
            ? {
                ...d,
                stageId,
                status: data.status || d.status,
                stage: data.stage || d.stage,
                metaOutcomeEvent: data.metaOutcomeEvent ?? d.metaOutcomeEvent,
                metaOutcomeEventSentAt: data.metaOutcomeEventSentAt ?? d.metaOutcomeEventSentAt,
              }
            : d,
        ),
      }));
      const pid = data.pipelineId || get().currentPipeline?.id;
      if (pid) get().fetchStats(pid).catch(() => {});
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al mover deal" });
    }
  },

  updateDealOrderStage: async (dealId, orderStage) => {
    set({ error: null });
    try {
      const { data } = await api.patch(`/api/pipeline/deals/${dealId}/order-stage`, { orderStage });
      set((state) => ({
        error: null,
        deals: state.deals.map((d) =>
          d.id === dealId
            ? {
                ...d,
                stageId: data.stageId || d.stageId,
                status: data.status || d.status,
                tags: Array.isArray(data.tags) ? data.tags : d.tags,
                expectedCloseDate: data.expectedCloseDate ?? d.expectedCloseDate,
                stage: data.stage || d.stage,
                contact: data.contact || d.contact,
                metaOutcomeEvent: data.metaOutcomeEvent ?? d.metaOutcomeEvent,
                metaOutcomeEventSentAt: data.metaOutcomeEventSentAt ?? d.metaOutcomeEventSentAt,
                orderTracking: {
                  humanContacted: true,
                  autoStage: null,
                  stateLabel: "manual",
                  scheduledForTomorrow: false,
                },
              }
            : d,
        ),
      }));
      const pid = data.pipelineId || get().currentPipeline?.id;
      if (pid) get().fetchStats(pid).catch(() => {});
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al actualizar etapa del pedido" });
      throw err;
    }
  },

  rescheduleDeal: async (dealId, date) => {
    set({ error: null });
    try {
      const { data } = await api.patch(`/api/pipeline/deals/${dealId}/reschedule`, { date });
      set((state) => ({
        error: null,
        deals: state.deals.map((d) =>
          d.id === dealId
            ? {
                ...d,
                stageId: data.stageId || d.stageId,
                status: data.status || d.status,
                tags: Array.isArray(data.tags) ? data.tags : d.tags,
                expectedCloseDate: data.expectedCloseDate ?? d.expectedCloseDate,
                stage: data.stage || d.stage,
                contact: data.contact || d.contact,
                orderTracking: {
                  humanContacted: true,
                  autoStage: null,
                  stateLabel: "manual",
                  scheduledForTomorrow: false,
                },
              }
            : d,
        ),
      }));
      const pid = data.pipelineId || get().currentPipeline?.id;
      if (pid) get().fetchStats(pid).catch(() => {});
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al reprogramar el pedido" });
      throw err;
    }
  },

  deleteDeal: async (id) => {
    try {
      await api.delete(`/api/pipeline/deals/${id}`);
      set((state) => ({ deals: state.deals.filter((d) => d.id !== id) }));
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al eliminar deal" });
    }
  },

  fetchStats: async (pipelineId: string) => {
    try {
      const res = await api.get(`/api/pipeline/${pipelineId}/stats`);
      set({ stats: res.data });
    } catch (err: any) {
      set({ error: err.response?.data?.error || "Error al cargar stats" });
    }
  },
}));
