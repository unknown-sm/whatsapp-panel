import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import api from "../services/api";
import { io } from "socket.io-client";
import { useAuthStore } from "../store/authStore";
import { renderWhatsAppText, buildDeliveryDispatchText } from "../utils/whatsappFormat";
import {
  Search, Send, Users, Download, MessageSquare, Sparkles, Trash2,
  Check, CheckCheck, X, Clock, ChevronRight,
  AlertCircle, AlertTriangle, UserCheck, ArrowRight, ArrowLeft, Hash, Plus, Loader2,
  FileText, Mic, Bot, Pause, Play,
  Paperclip, RotateCcw, MapPin, Trophy, XCircle, Tag, Info, Copy, Pencil, Upload, Eye, Film, Image as ImageIcon,
  ExternalLink, ZoomIn, ZoomOut, SlidersHorizontal, Wrench, CalendarClock,
} from "lucide-react";
import { Avatar } from "../components/ui/Avatar";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Textarea } from "../components/ui/Textarea";

const PY_TZ = "America/Asuncion";

function getTomorrowParaguayKey(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: PY_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = Number(parts.find((p) => p.type === "year")?.value || "2026");
  const m = Number(parts.find((p) => p.type === "month")?.value || "01");
  const d = Number(parts.find((p) => p.type === "day")?.value || "01");
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  if (dt.getUTCDay() === 0) dt.setUTCDate(dt.getUTCDate() + 1);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function formatScheduledDateLabel(iso?: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return new Intl.DateTimeFormat("es-PY", {
    timeZone: PY_TZ,
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  }).format(dt);
}

interface ConversationWindow {
  windowExpiresAt: string;
  isOpen: boolean;
  freeEntryPointUntil: string | null;
  fepReplyDeadline?: string | null;
}

interface ContactNote {
  id: string;
  content: string;
  createdAt: string;
  agent: { name: string | null } | null;
}

interface PipelineStage {
  id: string;
  name: string;
  color: string;
}

interface ConversationDeal {
  id: string;
  name: string;
  value?: number;
  currency?: string;
  status: "OPEN" | "WON" | "LOST";
  stageId: string;
  expectedCloseDate?: string | null;
  notes?: string | null;
  metaOrderEventSentAt?: string | null;
  metaOutcomeEvent?: string | null;
  stage: PipelineStage;
  pipeline?: { id: string; name: string; stages: PipelineStage[] };
}

interface ConversationContact {
  id: string;
  phone: string;
  name: string | null;
  address?: string | null;
  locationName?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  locationUpdatedAt?: string | null;
  tags?: { tag: { id: string; name: string; color: string } }[];
  notes?: ContactNote[];
  conversationWindow?: ConversationWindow | null;
  deals?: ConversationDeal[];
}

interface ConversationMessage {
  id: string;
  content: string;
  direction: string;
  timestamp: string;
  aiGenerated?: boolean;
  type?: string;
  mediaUrl?: string;
  mediaMimeType?: string;
  mediaFilename?: string;
  mediaSize?: number;
  transcription?: string;
  locationName?: string | null;
  locationAddress?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

interface Conversation {
  id: string;
  status: string;
  humanTakeover?: boolean;
  contextVars?: { activePromo?: { name?: string; message?: string } } | null;
  contact: ConversationContact;
  bot: { name: string } | null;
  assignedAgent: { name: string } | null;
  messages: ConversationMessage[];
  updatedAt: string;
  windowExpiresAt?: string | null;
  windowOpen?: boolean;
  freeEntryPointUntil?: string | null;
  leadScore?: number;
}

interface Contact extends ConversationContact {
  tags: { tag: { id: string; name: string; color: string } }[];
  _count: { conversations: number };
}

interface Suggestion {
  id: string;
  text: string;
  tone: string;
  reasoning: string;
}

const statusColors: Record<string, string> = {
  active: "var(--success)",
  waiting_agent: "var(--warning)",
  human_attended: "var(--brand)",
  silenced: "var(--info)",
  closed: "var(--text-3)",
};

const statusLabels: Record<string, string> = {
  active: "Bot activo",
  waiting_agent: "Por atender",
  human_attended: "Atendido",
  silenced: "Silenciada",
  closed: "Cerrada",
};

function getDisplayStatus(conv: Pick<Conversation, "status" | "humanTakeover">) {
  return conv.status === "active" && conv.humanTakeover ? "human_attended" : conv.status;
}

const WEEKDAY_NAMES_ES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

function getDateDayKey(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getCalendarDayDiff(date: Date, now: Date): number {
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const startOfNow = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((startOfNow - startOfDate) / (24 * 60 * 60 * 1000));
}

function formatWhatsAppDayLabel(iso?: string | null, longOlder = false): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diff = getCalendarDayDiff(d, new Date());
  if (diff === 0) return "Hoy";
  if (diff === 1) return "Ayer";
  if (diff >= 2 && diff <= 6) return WEEKDAY_NAMES_ES[d.getDay()];
  if (longOlder) {
    return d.toLocaleDateString("es-PY", { day: "numeric", month: "long", year: "numeric" });
  }
  return d.toLocaleDateString("es-PY", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatConversationListDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diff = getCalendarDayDiff(d, new Date());
  if (diff === 0) {
    const time = d.toLocaleTimeString("es-PY", { hour: "2-digit", minute: "2-digit" });
    return `Hoy · ${time}`;
  }
  return formatWhatsAppDayLabel(iso, false);
}

const STORAGE_KEY = "atlas.inbox.panel";

function getWindowState(conversation: Conversation) {
  const window = conversation.contact.conversationWindow;
  const regularExpiresAt = window?.windowExpiresAt || conversation.windowExpiresAt || null;
  const freeEntryPointUntil = window?.freeEntryPointUntil || conversation.freeEntryPointUntil || null;
  const now = Date.now();
  const regularOpen = window
    ? window.isOpen && new Date(regularExpiresAt || 0).getTime() > now
    : conversation.windowOpen === true && new Date(regularExpiresAt || 0).getTime() > now;
  const freeEntryPointOpen = !!freeEntryPointUntil && new Date(freeEntryPointUntil).getTime() > now;
  return {
    open: regularOpen || freeEntryPointOpen,
    regularOpen,
    freeEntryPointOpen,
    expiresAt: regularOpen ? regularExpiresAt : freeEntryPointOpen ? freeEntryPointUntil : regularExpiresAt,
    regularExpiresAt,
    freeEntryPointUntil,
  };
}

function formatRemaining(expiresAt: string) {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return "Vencida";
  const totalMinutes = Math.ceil(ms / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days} d ${hours} h restantes`;
  if (hours > 0) return `${hours} h ${minutes} min restantes`;
  return `${minutes} min restantes`;
}

function formatWaitingBadge(isoDate?: string | null): string | null {
  if (!isoDate) return null;
  const mins = Math.floor((Date.now() - new Date(isoDate).getTime()) / 60000);
  if (!Number.isFinite(mins) || mins < 1) return "Ahora";
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

function apiError(error: any, fallback: string) {
  return error?.response?.data?.error || fallback;
}

function googleMapsUrl(latitude?: number | null, longitude?: number | null) {
  if (latitude === null || latitude === undefined || longitude === null || longitude === undefined) return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return `https://www.google.com/maps?q=${encodeURIComponent(`${latitude},${longitude}`)}`;
}

export default function Conversations() {
  const { user } = useAuthStore();
  const isAdmin = user?.role === "ADMIN";
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(false);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [selectedConv, setSelectedConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [newMessage, setNewMessage] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [showBlacklist, setShowBlacklist] = useState(false);
  const [showFiltersPanel, setShowFiltersPanel] = useState(false);
  const [sendingPostSale, setSendingPostSale] = useState(false);
  const [blacklistCount, setBlacklistCount] = useState(0);
  const [showAllTagsFilter, setShowAllTagsFilter] = useState(false);
  const [availableTags, setAvailableTags] = useState<{ id: string; name: string; color: string }[]>([]);
  const [showHeaderTags, setShowHeaderTags] = useState(false);
  const [togglingTagId, setTogglingTagId] = useState<string | null>(null);
  const headerTagRef = useRef<HTMLDivElement>(null);
  const filtersRef = useRef({ statusFilter: "", tagFilter: "", search: "", showBlacklist: false });
  const didMountFiltersRef = useRef(false);
  const [waitingCount, setWaitingCount] = useState(0);
  const [unansweredInfo, setUnansweredInfo] = useState<{
    count: number;
    hoursBack: number;
    status: {
      running: boolean;
      total: number;
      processed: number;
      replied: number;
      failed: number;
      skipped: number;
    };
  } | null>(null);
  const [recoveringUnanswered, setRecoveringUnanswered] = useState(false);
  const prevRecoveryRunningRef = useRef(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const chatQueryId = searchParams.get("chat");
  const [showContacts, setShowContacts] = useState(false);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [contactCustomValues, setContactCustomValues] = useState<any[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [statusSaving, setStatusSaving] = useState(false);
  const [resettingBot, setResettingBot] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [latestDeal, setLatestDeal] = useState<ConversationDeal | null>(null);
  const [outcomeSaving, setOutcomeSaving] = useState(false);
  const [outcomeNotice, setOutcomeNotice] = useState<string | null>(null);
  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [notifyReschedule, setNotifyReschedule] = useState(true);
  const [savingReschedule, setSavingReschedule] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [copiedContact, setCopiedContact] = useState(false);
  const [copiedChat, setCopiedChat] = useState(false);
  const [importingContacts, setImportingContacts] = useState(false);
  const contactsFileInputRef = useRef<HTMLInputElement>(null);
  const [, setClock] = useState(Date.now());
  const [showContactPanel, setShowContactPanel] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved !== null) return saved !== "false";
    } catch {}
    return typeof window !== "undefined" ? window.innerWidth >= 1024 : false;
  });
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const socketRef = useRef<any>(null);
  // Ref espejo de selectedConv: el handler del socket se registra una sola vez
  // (closure) y sin esto siempre vería selectedConv = null.
  const selectedConvRef = useRef<Conversation | null>(null);

  function copyTextWithFallback(text: string, onDone: () => void) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(onDone).catch(() => {
        try {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
          onDone();
        } catch {}
      });
      return;
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      onDone();
    } catch {}
  }

  function handleCopyContact() {
    if (!selectedConv) return;
    const text = `${selectedConv.contact.name || "Sin nombre"} · ${selectedConv.contact.phone}`;
    copyTextWithFallback(text, () => {
      setCopiedContact(true);
      window.setTimeout(() => setCopiedContact(false), 1800);
    });
  }

  function handleCopyChatDebug() {
    if (!selectedConv) return;
    const tags = (selectedConv.contact.tags || []).map((t) => t.tag.name).join(", ") || "Ninguna";
    const statusLabel = statusLabels[getDisplayStatus(selectedConv)] || selectedConv.status;
    const agentName = selectedConv.assignedAgent?.name || "Sin asignar";
    const gpsParts: string[] = [];
    if (selectedConv.contact.locationName) gpsParts.push(selectedConv.contact.locationName);
    if (selectedConv.contact.address) gpsParts.push(selectedConv.contact.address);
    if (selectedConv.contact.latitude != null && selectedConv.contact.longitude != null) {
      gpsParts.push(`${selectedConv.contact.latitude}, ${selectedConv.contact.longitude}`);
    }
    const dealSummary = latestDeal
      ? `${latestDeal.name} | Gs. ${Math.round(Number(latestDeal.value || 0)).toLocaleString("es-PY")} | ${latestDeal.status} | Etapa: ${latestDeal.stage?.name || "-"}`
      : "Sin ficha";

    const fmtTs = (ts: string) => {
      const d = new Date(ts);
      if (Number.isNaN(d.getTime())) return "--/-- --:--";
      return new Intl.DateTimeFormat("es-PY", {
        timeZone: "America/Asuncion",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(d);
    };

    const msgLines = messages.slice(-35).map((m) => {
      const who = m.direction === "inbound" ? "Cliente" : m.agentId || m.agent?.name ? "Humana" : "Bot/CRM";
      const body = String(m.content || "").trim() || `[${m.type || "adjunto"}]`;
      return `[${fmtTs(m.timestamp)}] [${who}]: ${body}`;
    });

    const report = [
      `Cliente: ${selectedConv.contact.name || "Sin nombre"} | Tel: ${selectedConv.contact.phone}`,
      `Estado: ${statusLabel} | humanTakeover: ${selectedConv.humanTakeover ? "Sí" : "No"} | Agente: ${agentName}`,
      `Etiquetas: ${tags}`,
      `Pedido: ${dealSummary}`,
      `GPS: ${gpsParts.length > 0 ? gpsParts.join(" · ") : "Sin GPS"}`,
      "",
      `--- Últimos ${msgLines.length} mensajes ---`,
      ...msgLines,
    ].join("\n");

    copyTextWithFallback(report, () => {
      setCopiedChat(true);
      window.setTimeout(() => setCopiedChat(false), 2000);
    });
  }

  useEffect(() => {
    selectedConvRef.current = selectedConv;
    setEditingName(false);
    setNameDraft(selectedConv?.contact?.name || "");
  }, [selectedConv]);

  useEffect(() => {
    filtersRef.current = { statusFilter, tagFilter, search, showBlacklist };
  }, [statusFilter, tagFilter, search, showBlacklist]);

  useEffect(() => {
    fetchData();
    setupSocket();
    api.get("/api/tags").then(({ data }) => {
      if (Array.isArray(data)) setAvailableTags(data);
    }).catch(() => {});
    const timer = window.setInterval(() => setClock(Date.now()), 30000);
    const syncIfVisible = () => {
      if (document.visibilityState === "visible") {
        fetchData(true);
      }
    };
    const syncInterval = window.setInterval(syncIfVisible, 15000);
    window.addEventListener("focus", syncIfVisible);
    document.addEventListener("visibilitychange", syncIfVisible);
    return () => {
      socketRef.current?.disconnect();
      window.clearInterval(timer);
      window.clearInterval(syncInterval);
      window.removeEventListener("focus", syncIfVisible);
      document.removeEventListener("visibilitychange", syncIfVisible);
    };
  }, []);

  useEffect(() => {
    if (!didMountFiltersRef.current) {
      didMountFiltersRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      fetchData();
    }, search ? 200 : 0);
    return () => window.clearTimeout(timer);
  }, [statusFilter, tagFilter, search, showBlacklist]);

  useEffect(() => {
    if (!showHeaderTags) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setShowHeaderTags(false);
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [showHeaderTags]);

  useEffect(() => {
    if (!chatQueryId || selectedConvRef.current?.id === chatQueryId) return;
    let cancelled = false;
    api
      .get(`/api/conversations/${encodeURIComponent(chatQueryId)}`)
      .then(({ data }) => {
        if (!cancelled && data?.conversation) {
          selectConversation(data.conversation);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [chatQueryId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    // Las sugerencias ya no se generan solas (cada llamada gasta tokens):
    // se limpian al cambiar de conversacion y solo se generan con el boton.
    setSuggestions([]);
    setActionError(null);
    setOutcomeNotice(null);
  }, [selectedConv?.id]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, String(showContactPanel)); } catch {}
  }, [showContactPanel]);

  function setupSocket() {
    const socket = io(import.meta.env.VITE_API_URL || "", {
      auth: { token: localStorage.getItem("token") },
    });
    socketRef.current = socket;
    socket.on("connect", () => {
      fetchData(true);
      if (selectedConvRef.current?.id) {
        refreshConversation(selectedConvRef.current.id).catch(() => {});
      }
    });
    socket.on("message:new", (msg: any) => {
      if (selectedConvRef.current?.id === msg.conversationId) {
        setMessages((prev) => (msg?.id && prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      }
      fetchData(true);
    });
    socket.on("conversation:updated", (payload: { id?: string }) => {
      fetchData(true);
      if (payload?.id && selectedConvRef.current?.id === payload.id) {
        refreshConversation(payload.id).catch(() => {});
      }
    });
    socket.on("deal:updated", (payload: { contactId?: string }) => {
      if (payload?.contactId && selectedConvRef.current?.contact?.id === payload.contactId) {
        fetchLatestDeal(payload.contactId).catch(() => {});
      }
    });
  }

  async function fetchData(silent = false) {
    if (!silent) setLoading(true);
    try {
      const f = filtersRef.current;
      const params = new URLSearchParams();
      params.set("pageSize", "100");
      if (f.statusFilter) params.set("status", f.statusFilter);
      if (f.tagFilter) params.set("tagId", f.tagFilter);
      if (f.showBlacklist) params.set("blacklist", "true");
      if (f.search) params.set("search", f.search);
      const [convRes, contactRes] = await Promise.all([
        api.get(`/api/conversations?${params}`),
        api.get(`/api/conversations/contacts?${f.search ? `search=${encodeURIComponent(f.search)}` : ""}`),
      ]);
      setConversations(convRes.data.conversations || []);
      setWaitingCount(Number(convRes.data.waitingCount || 0));
      setBlacklistCount(Number(convRes.data.blacklistCount || 0));
      setContacts(contactRes.data.contacts || []);
    } catch (err: any) {
      setActionError(apiError(err, "No se pudieron cargar las conversaciones."));
    } finally { setLoading(false); }
  }

  const fetchUnansweredSummary = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const { data } = await api.get("/api/whatsapp/unanswered?hours=18");
      setUnansweredInfo(data || null);
    } catch {}
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    fetchUnansweredSummary();
  }, [isAdmin, fetchUnansweredSummary]);

  useEffect(() => {
    if (!isAdmin) return;
    const isRunning = Boolean(unansweredInfo?.status?.running);
    if (prevRecoveryRunningRef.current && !isRunning) {
      fetchUnansweredSummary();
      fetchData(true);
    }
    prevRecoveryRunningRef.current = isRunning;
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      fetchUnansweredSummary();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [isAdmin, unansweredInfo?.status?.running, fetchUnansweredSummary]);

  async function handleRecoverUnansweredFromInbox() {
    const count = unansweredInfo?.count || 0;
    if (count === 0) return;
    if (
      !window.confirm(
        `¿Hacer que el bot responda ahora a ${count} chat(s) pendiente(s) de las últimas 18h? Se enviarán de a uno con pausa entre mensajes.`,
      )
    ) {
      return;
    }
    setRecoveringUnanswered(true);
    try {
      const { data } = await api.post("/api/whatsapp/recover-unanswered", { hours: 18 });
      if (data?.status) {
        setUnansweredInfo((prev) =>
          prev ? { ...prev, status: data.status } : { count: data.total || 0, hoursBack: 18, status: data.status },
        );
      }
    } catch (err: any) {
      setActionError(apiError(err, "No se pudo iniciar la recuperación de chats."));
    } finally {
      setRecoveringUnanswered(false);
    }
  }

  async function toggleHeaderTag(tagId: string) {
    if (!selectedConv || togglingTagId) return;
    const contact = selectedConv.contact;
    const hasTag = contact.tags?.some((ct) => ct.tag.id === tagId);
    const targetTag = availableTags.find((t) => t.id === tagId);
    const isBlacklistTag = /^(blacklist|lista\s+negra)$/i.test(
      (targetTag?.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(),
    );
    setTogglingTagId(tagId);
    try {
      if (hasTag) {
        await api.delete(`/api/conversations/${contact.id}/tags/${tagId}`);
      } else {
        await api.post("/api/tags/assign", { contactId: contact.id, tagId });
      }
      if (!hasTag && isBlacklistTag && !showBlacklist) {
        setShowHeaderTags(false);
        setSelectedConv(null);
        await fetchData();
      } else if (hasTag && isBlacklistTag && showBlacklist) {
        setShowHeaderTags(false);
        setSelectedConv(null);
        await fetchData();
      } else {
        await Promise.all([refreshConversation(selectedConv.id), fetchData()]);
      }
    } catch {
      setActionError("No se pudo actualizar la etiqueta.");
    } finally {
      setTogglingTagId(null);
    }
  }

  async function refreshConversation(conversationId: string) {
    const { data } = await api.get(`/api/conversations/${conversationId}`);
    if (selectedConvRef.current?.id !== conversationId) return null;
    setSelectedConv(data.conversation);
    setMessages(data.conversation.messages || []);
    return data.conversation as Conversation;
  }

  async function fetchLatestDeal(contactId: string) {
    try {
      const { data } = await api.get(`/api/pipeline/contacts/${contactId}/latest-deal`);
      setLatestDeal(data.deal || null);
    } catch {
      setLatestDeal(null);
    }
  }

  async function selectConversation(conv: Conversation) {
    selectedConvRef.current = conv;
    setSelectedConv(conv);
    setSelectedContact(null);
    setLatestDeal(null);
    setShowRescheduleModal(false);
    setRescheduleDate("");
    setMessages([]);
    setSuggestions([]);
    setActionError(null);
    setOutcomeNotice(null);
    setLoadingMessages(true);
    try {
      await refreshConversation(conv.id);
      await Promise.all([
        fetchContactCustomFields(conv.contact.id),
        fetchLatestDeal(conv.contact.id),
      ]);
      socketRef.current?.emit("join-conversation", conv.id);
    } catch (error: any) {
      setActionError(apiError(error, "No se pudo cargar la conversación."));
    } finally {
      if (selectedConvRef.current?.id === conv.id) {
        setLoadingMessages(false);
      }
    }
  }

  async function sendMessage(textOverride?: string) {
    const content = (textOverride ?? newMessage).trim();
    if (!content || !selectedConv || sendingMessage) return;
    const targetConvId = selectedConv.id;
    setActionError(null);
    setSendingMessage(true);
    try {
      const { data } = await api.post(`/api/conversations/${targetConvId}/messages`, { content });
      if (selectedConvRef.current?.id === targetConvId && data?.message) {
        setMessages((prev) => (data.message?.id && prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]));
      }
      setNewMessage("");
      setSuggestions([]);
    } catch (error: any) {
      setActionError(apiError(error, "No se pudo enviar el mensaje. Revisá tu conexión e intentá de nuevo."));
    } finally {
      setSendingMessage(false);
    }
  }

  async function sendToPostSale() {
    if (!selectedConv || sendingPostSale) return;
    if (
      !window.confirm(
        "¿Activar Modo Posventa para que la IA lea este chat y le responda al cliente ahora?\n\n" +
          "• No ofrecerá cambios, devoluciones ni garantía\n" +
          "• Si no puede resolverlo, derivará a una vendedora",
      )
    ) {
      return;
    }
    const conversationId = selectedConv.id;
    setSendingPostSale(true);
    setActionError(null);
    try {
      const { data } = await api.post(`/api/conversations/${conversationId}/post-sale`);
      const updated = data?.conversation as Partial<Conversation> | undefined;
      if (updated) {
        setSelectedConv((current) => (current?.id === conversationId ? { ...current, ...updated } : current));
        setConversations((current) =>
          current.map((item) => (item.id === conversationId ? { ...item, ...updated } : item)),
        );
      }
      setOutcomeNotice("Modo Posventa activado: el bot está leyendo el chat para responderle al cliente.");
      await Promise.all([refreshConversation(conversationId), fetchData(true)]);
    } catch (error: any) {
      setActionError(apiError(error, "No se pudo activar Modo Posventa."));
    } finally {
      setSendingPostSale(false);
    }
  }

  async function updateStatus(status: string) {
    if (status === "post_sale") {
      await sendToPostSale();
      return;
    }
    if (!selectedConv || statusSaving || getDisplayStatus(selectedConv) === status) return;
    const conversationId = selectedConv.id;
    setStatusSaving(true);
    setActionError(null);
    try {
      const { data } = await api.put(`/api/conversations/${conversationId}/status`, { status });
      const updated = data.conversation as Partial<Conversation>;
      setSelectedConv((current) => current?.id === conversationId ? { ...current, ...updated } : current);
      setConversations((current) => current.map((item) => item.id === conversationId ? { ...item, ...updated } : item));
      await Promise.all([refreshConversation(conversationId), fetchData()]);
      if (status === "curious") {
        setOutcomeNotice("Marcado como Curioso: se agregó la etiqueta y el bot quedó activo por si vuelve a escribir.");
      }
    } catch (error: any) {
      setActionError(apiError(error, "No se pudo actualizar el estado de la conversación."));
    } finally {
      setStatusSaving(false);
    }
  }

  async function resetBot() {
    if (!selectedConv || resettingBot) return;
    const confirmed = window.confirm(
      "¿Reiniciar este chat y su pedido abierto para volver a probar el bot desde cero?\n\n" +
        "• El bot olvidará los mensajes anteriores y volverá a responder\n" +
        "• Se quitan las etiquetas 'Atender humano' y 'Pedido confirmado'\n" +
        "• Se borra el pedido abierto y la ubicación GPS de prueba\n" +
        "(Los mensajes anteriores siguen visibles en el historial)",
    );
    if (!confirmed) return;

    setResettingBot(true);
    setActionError(null);
    setOutcomeNotice(null);
    try {
      await api.post(`/api/conversations/${selectedConv.id}/reset-bot`, { clearOrder: true });
      setLatestDeal(null);
      await Promise.all([fetchData(), refreshConversation(selectedConv.id)]);
      setOutcomeNotice(
        "Prueba reiniciada: el bot volvió al inicio y se limpió el pedido abierto. Ya podés volver a escribir desde WhatsApp.",
      );
    } catch (error: any) {
      setActionError(apiError(error, "No se pudo reiniciar la memoria del bot."));
    } finally {
      setResettingBot(false);
    }
  }

  async function resolveSaleOutcome(outcome: "WON" | "LOST") {
    if (!selectedConv?.contact?.id || outcomeSaving) return;
    let value: number | undefined;
    if (outcome === "WON") {
      const prefill = latestDeal?.value ? String(Math.round(latestDeal.value)) : "";
      const raw = window.prompt("Monto cobrado en Gs. (ej: 150000):", prefill);
      if (raw === null) return;
      if (raw.trim()) {
        const parsed = Number(raw.replace(/[^\d.]/g, ""));
        if (Number.isFinite(parsed)) value = parsed;
      }
    } else {
      if (!window.confirm("¿Marcar esta venta como perdida / cancelada?")) return;
    }

    setOutcomeSaving(true);
    setActionError(null);
    setOutcomeNotice(null);
    try {
      const { data } = await api.post(`/api/pipeline/contacts/${selectedConv.contact.id}/outcome`, {
        outcome,
        ...(value !== undefined ? { value } : {}),
      });
      setLatestDeal(data.deal || null);
      refreshConversation(selectedConv.id).catch(() => {});
      const meta = data.meta;
      let metaMsg = "Meta: pendiente de configuración (META_DATASET_ID / META_ACCESS_TOKEN)";
      if (meta?.sent) {
        metaMsg = `Meta CAPI: evento ${meta.eventName} enviado`;
      } else if (meta?.reason === "missing_ctwa_clid") {
        metaMsg = "Cliente orgánico (sin clic de anuncio CTWA)";
      } else if (meta?.reason === "window_expired") {
        metaMsg = "Ventana CTWA de 7 días vencida para Meta";
      } else if (meta?.reason === "already_sent") {
        metaMsg = `Meta CAPI: ${meta.eventName} ya enviado antes`;
      } else if (meta?.reason === "api_error") {
        metaMsg = `Error Meta CAPI: ${meta.error || "fallo de envío"}`;
      }
      setOutcomeNotice(
        `${outcome === "WON" ? "Venta marcada como GANADA" : "Venta marcada como PERDIDA"} · ${metaMsg}`,
      );
    } catch (error: any) {
      setActionError(apiError(error, "No se pudo registrar el resultado de la venta."));
    } finally {
      setOutcomeSaving(false);
    }
  }

  async function handleSaveChatReschedule(dateValue: string) {
    if (!latestDeal?.id || !selectedConv?.id || !dateValue || savingReschedule) return;
    setSavingReschedule(true);
    setActionError(null);
    setOutcomeNotice(null);
    try {
      const { data: rescheduled } = await api.patch(`/api/pipeline/deals/${latestDeal.id}/reschedule`, {
        date: dateValue,
      });
      setLatestDeal(rescheduled || { ...latestDeal, status: "OPEN", expectedCloseDate: dateValue });
      let notifyText = "";
      if (notifyReschedule) {
        try {
          const { data: nData } = await api.post(`/api/pipeline/deals/${latestDeal.id}/notify-customer`, {
            kind: "reschedule",
            scheduledDate: dateValue,
          });
          if (nData?.sent) {
            notifyText = " · aviso enviado por WhatsApp.";
          } else if (nData?.skippedReason === "blacklisted") {
            notifyText = " · sin aviso (Lista negra).";
          } else if (nData?.skippedReason === "window_closed") {
            notifyText = " · sin aviso (ventana 24h cerrada).";
          }
        } catch {
          notifyText = " · no se pudo enviar el aviso por WhatsApp.";
        }
      }
      setShowRescheduleModal(false);
      setRescheduleDate("");
      const niceLabel = formatScheduledDateLabel(`${dateValue}T12:00:00Z`) || dateValue;
      setOutcomeNotice(`Pedido reprogramado para ${niceLabel}${notifyText}`);
      refreshConversation(selectedConv.id).catch(() => {});
    } catch (error: any) {
      setActionError(apiError(error, "No se pudo reprogramar la fecha del pedido."));
    } finally {
      setSavingReschedule(false);
    }
  }

  async function fetchContactCustomFields(contactId: string) {
    try {
      const { data } = await api.get(`/api/customfields/contact/${contactId}`);
      setContactCustomValues(data);
    } catch { setContactCustomValues([]); }
  }

  async function handleContextChanged() {
    await fetchData();
    if (selectedConvRef.current) await refreshConversation(selectedConvRef.current.id);
  }

  function handleNoteAdded(note: ContactNote) {
    setSelectedConv((current) => current ? {
      ...current,
      contact: { ...current.contact, notes: [note, ...(current.contact.notes || [])] },
    } : current);
  }

  async function fetchSuggestions() {
    if (!selectedConv) return;
    setLoadingSuggestions(true);
    try {
      const { data } = await api.post("/api/ai/suggest-responses", {
        conversationId: selectedConv.id,
      });
      setSuggestions(data.suggestions || []);
    } catch {
      setSuggestions([]);
    } finally {
      setLoadingSuggestions(false);
    }
  }

  async function exportContacts() {
    const res = await api.get("/api/conversations/contacts/export", { responseType: "blob" });
    const url = window.URL.createObjectURL(new Blob([res.data]));
    const a = document.createElement("a");
    a.href = url;
    a.download = "contactos.csv";
    a.click();
  }

  async function handleImportContactsFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || importingContacts) return;
    setImportingContacts(true);
    try {
      const rawText = await file.text();
      const { data } = await api.post("/api/conversations/contacts/import", { rawText });
      await fetchData();
      window.alert(
        `Contactos procesados (${data.total || 0}): ${data.updated || 0} nombres actualizados, ${data.created || 0} nuevos creados, ${data.skipped || 0} omitidos.`,
      );
    } catch (err: any) {
      window.alert(apiError(err, "No se pudo importar el archivo de contactos (.vcf o .csv)."));
    } finally {
      setImportingContacts(false);
    }
  }

  async function handleSaveContactName(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!selectedConv || savingName) return;
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    setSavingName(true);
    setActionError(null);
    try {
      await api.patch(`/api/conversations/contacts/${selectedConv.contact.id}`, { name: trimmed });
      setSelectedConv((prev) =>
        prev ? { ...prev, contact: { ...prev.contact, name: trimmed } } : prev,
      );
      setConversations((prev) =>
        prev.map((c) =>
          c.contact.id === selectedConv.contact.id
            ? { ...c, contact: { ...c.contact, name: trimmed } }
            : c,
        ),
      );
      setEditingName(false);
    } catch (err: any) {
      setActionError(apiError(err, "No se pudo actualizar el nombre del contacto."));
    } finally {
      setSavingName(false);
    }
  }

  async function deleteContact(contactId: string) {
    if (!confirm("Eliminar contacto y todas sus conversaciones?")) return;
    await api.delete(`/api/conversations/contacts/${contactId}`);
    fetchData();
  }

  function getWindowBadge(conv: Conversation) {
    const window = getWindowState(conv);
    if (!window.open || !window.expiresAt) return null;
    const ms = new Date(window.expiresAt).getTime() - Date.now();
    const hours = Math.floor(ms / 3600000);
    if (hours < 2) return <Badge variant="warning"><Clock size={10} className="mr-1" />{hours}h</Badge>;
    return <span className="w-1.5 h-1.5 rounded-full bg-success" />;
  }

  return (
    <div className="relative flex h-[calc(100%+2rem)] md:h-[calc(100%+3rem)] -m-4 md:-m-6 bg-background min-h-0">
      {/* ── Left column: conversation list (360px) ──────────── */}
      <div className={`${selectedConv || selectedContact ? "hidden md:flex" : "flex"} w-full md:w-[360px] flex-col flex-shrink-0 border-r border-border bg-background`}>
        <div className="p-3 border-b border-border flex-shrink-0">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-[15px] font-[650] tracking-tight text-ink">Conversaciones</h2>
            <div className="flex gap-1">
              <button onClick={() => setShowContacts(!showContacts)} className="btn-icon" title="Contactos">
                <Users size={14} />
              </button>
              {isAdmin && (
                <>
                  <input
                    ref={contactsFileInputRef}
                    type="file"
                    accept=".vcf,.csv,.txt"
                    onChange={handleImportContactsFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => contactsFileInputRef.current?.click()}
                    disabled={importingContacts}
                    className="btn-icon disabled:opacity-50"
                    title="Importar agenda (.vcf o .csv) para sincronizar nombres"
                  >
                    {importingContacts ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  </button>
                  <button onClick={exportContacts} className="btn-icon" title="Exportar CSV">
                    <Download size={14} />
                  </button>
                </>
              )}
            </div>
          </div>
          {isAdmin && ((unansweredInfo?.count || 0) > 0 || unansweredInfo?.status?.running) && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11.5px] text-amber-700 dark:text-amber-300">
              <span className="truncate font-medium">
                {unansweredInfo?.status?.running
                  ? `Respondiendo ${unansweredInfo.status.processed}/${unansweredInfo.status.total}...`
                  : `${unansweredInfo?.count} chats sin respuesta del bot (18h)`}
              </span>
              <button
                type="button"
                onClick={handleRecoverUnansweredFromInbox}
                disabled={recoveringUnanswered || Boolean(unansweredInfo?.status?.running)}
                className="flex-shrink-0 rounded-md bg-amber-500 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
              >
                {unansweredInfo?.status?.running ? "En curso" : recoveringUnanswered ? "..." : "Responder con IA"}
              </button>
            </div>
          )}
          <div className="relative mb-2">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2" size={14} style={{ color: "var(--text-3)" }} />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9 h-9 text-[13px]" placeholder="Buscar..." />
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {(["", "waiting_agent"] as const).map((s) => {
              const isSelected = !showBlacklist && statusFilter === s;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setShowBlacklist(false);
                    setStatusFilter(s);
                  }}
                  className={`text-[12px] sm:text-[11.5px] px-2.5 py-1 rounded-lg whitespace-nowrap inline-flex items-center gap-1.5 transition-colors border ${
                    isSelected
                      ? "bg-violet-600 text-white border-violet-500 font-semibold shadow-sm"
                      : "border-transparent text-ink-2 hover:bg-atlas-hover hover:text-ink"
                  }`}
                >
                  <span>{s === "waiting_agent" ? "Por atender" : "Todos"}</span>
                  {s === "waiting_agent" && waitingCount > 0 && (
                    <span className={`rounded-full px-1.5 text-[10px] font-semibold leading-4 ${isSelected ? "bg-white/20 text-white" : "bg-rose-500 text-white"}`}>
                      {waitingCount}
                    </span>
                  )}
                </button>
              );
            })}
            {(() => {
              const extraActiveCount =
                (tagFilter ? 1 : 0) +
                (showBlacklist ? 1 : 0) +
                (["human_attended", "active", "silenced"].includes(statusFilter) ? 1 : 0);
              return (
                <button
                  type="button"
                  onClick={() => setShowFiltersPanel((v) => !v)}
                  className={`ml-auto text-[12px] sm:text-[11.5px] px-2.5 py-1 rounded-lg whitespace-nowrap inline-flex items-center gap-1.5 transition-colors border ${
                    showFiltersPanel || extraActiveCount > 0
                      ? "border-violet-500/50 bg-violet-500/12 text-violet-600 dark:text-violet-300 font-semibold"
                      : "border-border text-ink-2 hover:bg-atlas-hover hover:text-ink"
                  }`}
                  title="Mostrar u ocultar estados adicionales y etiquetas"
                >
                  <SlidersHorizontal size={12} />
                  <span>Filtros</span>
                  {extraActiveCount > 0 && (
                    <span className="rounded-full px-1.5 text-[10px] font-semibold leading-4 bg-violet-600 text-white">
                      {extraActiveCount}
                    </span>
                  )}
                </button>
              );
            })()}
          </div>
          {showFiltersPanel && (
          <div className="pt-2 mt-2 border-t border-border/60 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {["human_attended", "active", "silenced"].map((s) => {
              const isSelected = !showBlacklist && statusFilter === s;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setShowBlacklist(false);
                    setStatusFilter(s);
                  }}
                  className={`text-[12px] sm:text-[11.5px] px-2.5 py-1 rounded-lg whitespace-nowrap inline-flex items-center gap-1.5 transition-colors border ${
                    isSelected
                      ? "bg-violet-600 text-white border-violet-500 font-semibold shadow-sm"
                      : "border-border text-ink-2 hover:bg-atlas-hover hover:text-ink"
                  }`}
                >
                  <span>{s === "human_attended" ? "Atendidos" : statusLabels[s]}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setShowBlacklist((prev) => {
                  const next = !prev;
                  if (next) {
                    setStatusFilter("");
                    setTagFilter("");
                  }
                  return next;
                });
              }}
              className={`text-[12px] sm:text-[11.5px] px-2.5 py-1 rounded-lg whitespace-nowrap inline-flex items-center gap-1.5 transition-colors border ${
                showBlacklist
                  ? "bg-rose-600 text-white border-rose-500 font-semibold shadow-sm"
                  : "border-border text-ink-3 hover:bg-rose-500/10 hover:text-rose-500"
              }`}
              title="Ver únicamente contactos en lista negra (ocultos en la bandeja normal)"
            >
              <span>Lista negra</span>
              {blacklistCount > 0 && (
                <span className={`rounded-full px-1.5 text-[10px] font-semibold leading-4 ${showBlacklist ? "bg-white/20 text-white" : "bg-rose-500/15 text-rose-500"}`}>
                  {blacklistCount}
                </span>
              )}
            </button>
          </div>
          {availableTags.length > 0 && (() => {
            const isBlacklistTag = (n: string) =>
              /^(blacklist|lista\s+negra)$/i.test(
                n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(),
              );
            const sortedTags = [...availableTags]
              .filter((t) => !isBlacklistTag(t.name))
              .sort((a, b) => {
              const prio = (n: string) =>
                n === "Atender humano" ? 0
                : n === "Pedido confirmado" ? 1
                : n === "Cliente desatendido" ? 2
                : n === "Falta GPS" ? 3
                : 4;
              return prio(a.name) - prio(b.name) || a.name.localeCompare(b.name, "es");
            });
            const MAX_VISIBLE_TAGS = 4;
            const visibleTags = showAllTagsFilter
              ? sortedTags
              : (() => {
                  const top = sortedTags.slice(0, MAX_VISIBLE_TAGS);
                  if (tagFilter && !top.some((t) => t.id === tagFilter)) {
                    const activeObj = sortedTags.find((t) => t.id === tagFilter);
                    if (activeObj) return [...top.slice(0, MAX_VISIBLE_TAGS - 1), activeObj];
                  }
                  return top;
                })();
            const hiddenCount = Math.max(0, sortedTags.length - visibleTags.length);
            return (
              <div className="pt-2.5 mt-2.5 border-t border-border/60 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                    <Tag size={11} />
                    Etiquetas
                  </span>
                  <div className="flex items-center gap-2">
                    {(tagFilter || statusFilter) && (
                      <button
                        type="button"
                        onClick={() => { setTagFilter(""); setStatusFilter(""); }}
                        className="text-[11px] text-rose-500 hover:underline font-medium"
                      >
                        Limpiar filtros
                      </button>
                    )}
                    {sortedTags.length > MAX_VISIBLE_TAGS && (
                      <button
                        type="button"
                        onClick={() => setShowAllTagsFilter((v) => !v)}
                        className="text-[11px] text-violet-500 dark:text-violet-300 hover:underline font-medium"
                      >
                        {showAllTagsFilter ? "Ver menos" : `Ver todas (${sortedTags.length})`}
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTagFilter("")}
                    className={`text-[11.5px] px-2.5 py-1 rounded-full transition-colors border ${
                      !tagFilter
                        ? "bg-violet-600 text-white border-violet-500 font-semibold"
                        : "text-ink-2 hover:bg-atlas-hover border-border"
                    }`}
                  >
                    Todas
                  </button>
                  {visibleTags.map((tag) => {
                    const active = tagFilter === tag.id;
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() => setTagFilter(active ? "" : tag.id)}
                        className={`text-[11.5px] px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 transition-colors border ${
                          active ? "font-semibold shadow-sm" : "text-ink-2 hover:bg-atlas-hover border-border"
                        }`}
                        style={active ? { backgroundColor: tag.color + "26", borderColor: tag.color, color: tag.color } : undefined}
                      >
                        <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: tag.color }} />
                        <span>{tag.name}</span>
                        {active && <X size={11} className="opacity-80" />}
                      </button>
                    );
                  })}
                  {!showAllTagsFilter && hiddenCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAllTagsFilter(true)}
                      className="text-[11.5px] px-2.5 py-1 rounded-full border border-dashed border-border text-ink-3 hover:text-ink hover:border-ink-3 transition-colors"
                    >
                      +{hiddenCount} más
                    </button>
                  )}
                </div>
              </div>
            );
          })()}
          </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto">
          {showContacts ? (
            contacts.map((contact) => (
              <div key={contact.id} onClick={() => { setSelectedContact(contact); setSelectedConv(null); fetchContactCustomFields(contact.id); }}
                className={`relative p-3 border-b border-border cursor-pointer transition-colors hover:bg-atlas-hover ${selectedContact?.id === contact.id ? "bg-brand-tint" : ""}`}>
                {selectedContact?.id === contact.id && <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-brand" />}
                <div className="flex items-center gap-2.5">
                  <Avatar id={contact.id} name={contact.name || contact.phone} size="md" />
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-medium truncate text-ink">{contact.name || contact.phone}</p>
                    <p className="text-[11px] truncate text-ink-3">{contact.phone}</p>
                  </div>
                  {isAdmin && (
                    <button onClick={(e) => { e.stopPropagation(); deleteContact(contact.id); }} className="p-1 rounded hover:bg-red-50" title="Eliminar contacto">
                      <Trash2 size={14} className="text-ink-3 hover:text-danger" />
                    </button>
                  )}
                  <span className="text-[11px] text-ink-3">{contact._count.conversations}</span>
                </div>
                {contact.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {contact.tags.slice(0, 3).map((ct) => (
                      <span key={ct.tag.id} className="text-[10.5px] px-1.5 py-0.5 rounded-sm font-medium" style={{ backgroundColor: ct.tag.color + "20", color: ct.tag.color }}>
                        {ct.tag.name}
                      </span>
                    ))}
                    {contact.tags.length > 3 && <span className="text-[10.5px] text-ink-3">+{contact.tags.length - 3}</span>}
                  </div>
                )}
              </div>
            ))
          ) : loading ? (
            <div className="p-8 text-center text-ink-3 text-[13px]">Cargando...</div>
          ) : conversations.length === 0 ? (
            <div className="p-8 text-center text-ink-3 text-[13px]">Sin conversaciones</div>
          ) : (
            conversations.map((conv) => (
              <div key={conv.id} onClick={() => selectConversation(conv)}
                className={`relative p-3 border-b border-border cursor-pointer transition-colors hover:bg-atlas-hover ${
                  selectedConv?.id === conv.id
                    ? "bg-brand-tint"
                    : conv.status === "waiting_agent"
                      ? "border-l-2 border-l-rose-500"
                      : ""
                }`}>
                {selectedConv?.id === conv.id && <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-brand" />}
                <div className="flex items-center gap-2.5">
                  <Avatar id={conv.contact.id} name={conv.contact.name || conv.contact.phone} size="md" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-[13px] font-medium truncate text-ink flex-1 min-w-0">{conv.contact.name || conv.contact.phone}</p>
                      {getWindowBadge(conv)}
                      {(conv.messages[0]?.timestamp || conv.updatedAt) && (
                        <span
                          className="text-[10.5px] text-ink-3 whitespace-nowrap flex-shrink-0"
                          title={new Date(conv.messages[0]?.timestamp || conv.updatedAt).toLocaleString("es-PY")}
                        >
                          {formatConversationListDate(conv.messages[0]?.timestamp || conv.updatedAt)}
                        </span>
                      )}
                    </div>
                    <p className="text-[11.5px] truncate text-ink-2 mt-0.5">
                      {conv.messages[0]?.content || "Sin mensajes"}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5 ml-10">
                  {conv.contact.tags?.slice(0, 2).map((ct) => (
                    <span
                      key={ct.tag.id}
                      className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                      style={{ backgroundColor: ct.tag.color + "20", color: ct.tag.color }}
                    >
                      {ct.tag.name}
                    </span>
                  ))}
                  {conv.bot && <span className="pill text-[10.5px] !py-0 !px-2">{conv.bot.name}</span>}
                  {conv.humanTakeover && conv.status !== "closed" && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      <UserCheck size={9} /> Atendido
                    </span>
                  )}
                  {conv.assignedAgent && <span className="text-[10.5px] text-ink-3">{conv.assignedAgent.name}</span>}
                  {conv.status === "waiting_agent" && formatWaitingBadge(conv.messages[0]?.timestamp || conv.updatedAt) && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-300">
                      <Clock size={9} /> {formatWaitingBadge(conv.messages[0]?.timestamp || conv.updatedAt)}
                    </span>
                  )}
                  <span className="ml-auto w-1.5 h-1.5 rounded-full" style={{ background: statusColors[getDisplayStatus(conv)] || "var(--text-3)" }} title={statusLabels[getDisplayStatus(conv)]} />
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* ── Center column: thread ────────────────────────────── */}
      <div className={`${selectedConv || selectedContact ? "flex" : "hidden md:flex"} flex-1 flex-col min-w-0`}>
        {selectedContact && selectedContact.id !== selectedConv?.contact.id ? (
          <ContactEmptyState
            contact={selectedContact}
            customValues={contactCustomValues}
            onClose={() => setSelectedContact(null)}
          />
        ) : selectedConv ? (
          <>
            <div className="border-b border-border flex-shrink-0 bg-background">
              {/* Fila 1: Volver + Avatar + Nombre + Botones Desktop / Datos Móvil */}
              <div className="px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => {
                      selectedConvRef.current = null;
                      setSelectedConv(null);
                      setSelectedContact(null);
                      if (searchParams.has("chat")) {
                        const next = new URLSearchParams(searchParams);
                        next.delete("chat");
                        setSearchParams(next, { replace: true });
                      }
                    }}
                    className="md:hidden w-11 h-11 rounded-xl border border-border bg-[var(--bg-surface)] flex items-center justify-center flex-shrink-0 text-ink hover:bg-[var(--bg-hover)]"
                    title="Volver a la lista"
                    aria-label="Volver a la lista"
                  >
                    <ArrowLeft size={20} />
                  </button>
                  <Avatar id={selectedConv.contact.id} name={selectedConv.contact.name || selectedConv.contact.phone} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {editingName ? (
                        <form onSubmit={handleSaveContactName} className="flex items-center gap-1 min-w-0 flex-1 max-w-xs">
                          <input
                            type="text"
                            value={nameDraft}
                            onChange={(e) => setNameDraft(e.target.value)}
                            autoFocus
                            maxLength={100}
                            placeholder="Nombre del cliente"
                            className="h-7 px-2 rounded-lg border border-border bg-[var(--bg-surface)] text-[13px] text-ink min-w-0 flex-1 focus:outline-none focus:border-violet-500"
                          />
                          <button
                            type="submit"
                            disabled={savingName || !nameDraft.trim()}
                            className="w-7 h-7 rounded-lg bg-violet-600 text-white flex items-center justify-center flex-shrink-0 disabled:opacity-50"
                            title="Guardar nombre"
                          >
                            {savingName ? <Loader2 size={12} className="animate-spin" /> : <Check size={13} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingName(false);
                              setNameDraft(selectedConv.contact.name || "");
                            }}
                            className="w-7 h-7 rounded-lg border border-border text-ink-3 hover:text-ink flex items-center justify-center flex-shrink-0"
                            title="Cancelar"
                          >
                            <X size={13} />
                          </button>
                        </form>
                      ) : (
                        <>
                          <p className="text-[15px] font-[650] text-ink tracking-tight truncate">
                            {selectedConv.contact.name || selectedConv.contact.phone}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setNameDraft(selectedConv.contact.name || "");
                              setEditingName(true);
                            }}
                            className="p-1 rounded-md text-ink-3 hover:text-ink hover:bg-[var(--bg-hover)] flex-shrink-0 transition-colors"
                            title="Editar nombre del contacto"
                            aria-label="Editar nombre del contacto"
                          >
                            <Pencil size={12} />
                          </button>
                          {getWindowState(selectedConv).open && (
                            <span className="w-2 h-2 rounded-full bg-success flex-shrink-0" title="Ventana de atención abierta" />
                          )}
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <p className="text-[12px] text-ink-3 truncate">{selectedConv.contact.phone}</p>
                      <button
                        type="button"
                        onClick={handleCopyContact}
                        className="p-0.5 rounded text-ink-3 hover:text-ink hover:bg-[var(--bg-hover)] flex-shrink-0 transition-colors"
                        title="Copiar nombre y teléfono"
                        aria-label="Copiar nombre y teléfono"
                      >
                        {copiedContact ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                      </button>
                      <button
                        type="button"
                        onClick={handleCopyChatDebug}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-border bg-[var(--bg-surface)] text-[10.5px] font-medium text-ink-2 hover:text-ink hover:bg-[var(--bg-hover)] flex-shrink-0 transition-colors"
                        title="Copiar resumen y mensajes del chat para revisar"
                      >
                        {copiedChat ? (
                          <>
                            <Check size={11} className="text-emerald-500" />
                            <span className="text-emerald-600 dark:text-emerald-400">Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy size={11} />
                            <span>Copiar chat</span>
                          </>
                        )}
                      </button>
                      {selectedConv.assignedAgent && (
                        <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-ink-3 truncate">
                          · <UserCheck size={11} /> {selectedConv.assignedAgent.name}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Acciones rápidas derechas en Fila 1 (sin pisar el nombre del cliente) */}
                <div className="flex items-center gap-2 flex-shrink-0">
                  {selectedConv.status !== "closed" && !(selectedConv.status === "active" && selectedConv.humanTakeover) && (
                    <button
                      type="button"
                      onClick={() => updateStatus("human_attended")}
                      disabled={statusSaving}
                      className="hidden md:inline-flex h-9 px-3 rounded-xl border border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 text-[12.5px] font-semibold items-center gap-1.5 disabled:opacity-50"
                      title="Marcar conversación como atendida por un humano (pausa la IA)"
                    >
                      <UserCheck size={14} />
                      <span>Marcar atendido</span>
                    </button>
                  )}
                  {(selectedConv.humanTakeover || selectedConv.status === "waiting_agent") && (
                    <button
                      type="button"
                      onClick={() => updateStatus("active")}
                      disabled={statusSaving}
                      className="hidden md:inline-flex h-9 px-3 rounded-xl border border-violet-500/50 bg-violet-500/15 text-violet-600 dark:text-violet-300 hover:bg-violet-500/25 text-[12.5px] font-semibold items-center gap-1.5 disabled:opacity-50"
                      title="Devolver esta conversación al Bot IA"
                    >
                      <Sparkles size={14} />
                      <span>Devolver a la IA</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowContactPanel(!showContactPanel)}
                    className="md:hidden h-11 px-3.5 rounded-xl border border-border bg-[var(--bg-surface)] text-[13px] font-semibold text-ink inline-flex items-center gap-1.5 flex-shrink-0 hover:bg-[var(--bg-hover)]"
                    title="Ver datos del cliente y reinicio"
                  >
                    <Info size={16} />
                    <span>Datos</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowContactPanel(!showContactPanel)}
                    className="hidden md:inline-flex h-9 px-2.5 rounded-xl border border-border bg-[var(--bg-surface)] text-ink-2 hover:text-ink items-center gap-1 text-[12.5px]"
                    title="Panel de contacto"
                    aria-label="Panel de contacto"
                  >
                    <ChevronRight size={15} className={`transition-transform ${showContactPanel ? "rotate-180" : ""}`} />
                  </button>
                </div>
              </div>

              {/* Barra Desktop de acciones (fila dedicada con wrap para que nunca se corte el nombre) */}
              <div className="hidden md:flex flex-wrap items-center gap-2 px-4 pb-2.5">
                <div className="relative" ref={headerTagRef}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!availableTags.length) {
                        api.get("/api/tags").then(({ data }) => Array.isArray(data) && setAvailableTags(data)).catch(() => {});
                      }
                      setShowHeaderTags((v) => !v);
                    }}
                    className={`h-8 px-3 rounded-xl border border-border bg-[var(--bg-surface)] inline-flex items-center gap-1.5 text-[12.5px] font-medium hover:bg-[var(--bg-hover)] transition-colors ${
                      selectedConv.contact.tags?.length ? "text-violet-600 dark:text-violet-300 border-violet-500/40" : "text-ink-2"
                    }`}
                    title="Etiquetar chat"
                  >
                    <Tag size={13} />
                    <span>Etiquetas</span>
                    {(selectedConv.contact.tags?.length || 0) > 0 && (
                      <span className="font-mono text-[11px] px-1.5 rounded-full bg-violet-500/15">
                        {selectedConv.contact.tags?.length}
                      </span>
                    )}
                  </button>
                </div>
                <select
                  value={getDisplayStatus(selectedConv)}
                  disabled={statusSaving}
                  onChange={(e) => updateStatus(e.target.value)}
                  className="h-8 text-[12.5px] font-medium px-2.5 rounded-xl border border-border bg-background text-ink disabled:opacity-50"
                >
                  <option value="active">Bot activo</option>
                  <option value="waiting_agent">Por atender</option>
                  <option value="human_attended">Atendido (humano)</option>
                  <option value="curious">Curioso (reactivar bot)</option>
                  <option value="post_sale">Posventa (IA)</option>
                  <option value="silenced">Silenciada</option>
                  <option value="closed">Cerrada</option>
                </select>
                <button
                  type="button"
                  onClick={() => resolveSaleOutcome("WON")}
                  disabled={outcomeSaving}
                  className="h-8 px-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  title="Marcar venta ganada"
                >
                  <Trophy size={13} />
                  <span>Ganada</span>
                </button>
                <button
                  type="button"
                  onClick={() => resolveSaleOutcome("LOST")}
                  disabled={outcomeSaving}
                  className="h-8 px-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  title="Marcar venta perdida o cancelada"
                >
                  <XCircle size={13} />
                  <span>Perdida</span>
                </button>
                <button
                  type="button"
                  onClick={() => updateStatus("curious")}
                  disabled={statusSaving || outcomeSaving}
                  className="h-8 px-3 rounded-xl border border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/20 text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  title="Marcar como curioso y reactivar el bot"
                >
                  <Eye size={13} />
                  <span>Curioso</span>
                </button>
                <button
                  type="button"
                  onClick={sendToPostSale}
                  disabled={sendingPostSale || statusSaving || outcomeSaving}
                  className="h-8 px-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  title="Activar Modo Posventa para que el bot lea el chat y responda sin prometer cambios ni devoluciones"
                >
                  {sendingPostSale ? <Loader2 size={13} className="animate-spin" /> : <Wrench size={13} />}
                  <span>Posventa</span>
                </button>
                {latestDeal && (
                  <button
                    type="button"
                    onClick={() => {
                      setRescheduleDate(
                        latestDeal.expectedCloseDate
                          ? new Date(latestDeal.expectedCloseDate).toISOString().split("T")[0]
                          : "",
                      );
                      setShowRescheduleModal(true);
                    }}
                    disabled={savingReschedule || statusSaving || outcomeSaving}
                    className="h-8 px-3 rounded-xl border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    title="Poner o cambiar fecha de entrega del pedido"
                  >
                    <CalendarClock size={13} />
                    <span>Fecha</span>
                  </button>
                )}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={resetBot}
                    disabled={resettingBot}
                    className="h-8 px-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 hover:bg-amber-500/20 text-[12.5px] font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
                    title="Reiniciar pedido de prueba y memoria del bot"
                  >
                    {resettingBot ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
                    <span>Reiniciar</span>
                  </button>
                )}
              </div>

              {/* Fila 2: Pedido / etiquetas / agente (hace wrap limpio sin chocar con nada) */}
              {(latestDeal || (selectedConv.contact.tags?.length || 0) > 0 || selectedConv.assignedAgent) && (
                <div className="px-3 sm:px-4 pb-2 flex flex-wrap items-center gap-1.5">
                  {latestDeal && (
                    <Badge variant={latestDeal.status === "WON" ? "success" : latestDeal.status === "LOST" ? "danger" : "brand"}>
                      {latestDeal.status === "WON" ? "Ganada" : latestDeal.status === "LOST" ? "Perdida" : "Pedido"}
                      {latestDeal.value ? ` · Gs. ${Math.round(latestDeal.value).toLocaleString("es-PY")}` : ""}
                    </Badge>
                  )}
                  {latestDeal && latestDeal.status === "OPEN" && latestDeal.expectedCloseDate && (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-semibold bg-sky-500/15 text-sky-700 dark:text-sky-300">
                      <CalendarClock size={10} />
                      Para {formatScheduledDateLabel(latestDeal.expectedCloseDate)}
                    </span>
                  )}
                  {selectedConv.assignedAgent && (
                    <Badge variant="default" className="sm:hidden">
                      <UserCheck size={10} className="mr-1" />
                      {selectedConv.assignedAgent.name}
                    </Badge>
                  )}
                  {selectedConv.contact.tags?.map((ct) => (
                    <span
                      key={ct.tag.id}
                      className="inline-flex items-center gap-1 text-[11px] pl-2 pr-1 py-0.5 rounded-full font-medium"
                      style={{ backgroundColor: ct.tag.color + "22", color: ct.tag.color }}
                    >
                      <span>{ct.tag.name}</span>
                      <button
                        type="button"
                        disabled={togglingTagId === ct.tag.id}
                        onClick={() => toggleHeaderTag(ct.tag.id)}
                        className="rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10 transition-colors disabled:opacity-40"
                        title={`Quitar etiqueta ${ct.tag.name}`}
                        aria-label={`Quitar etiqueta ${ct.tag.name}`}
                      >
                        <X size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {/* Fila 3 (solo móvil): Botones grandes táctiles para vendedoras */}
              <div className="md:hidden px-3 pb-2.5 flex items-center gap-2 overflow-x-auto">
                {selectedConv.status !== "closed" && !(selectedConv.status === "active" && selectedConv.humanTakeover) && (
                  <button
                    type="button"
                    onClick={() => updateStatus("human_attended")}
                    disabled={statusSaving}
                    className="h-10 px-3.5 rounded-xl border border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[13px] font-semibold inline-flex items-center gap-1.5 flex-shrink-0 disabled:opacity-50"
                  >
                    <UserCheck size={15} />
                    <span>Atendido</span>
                  </button>
                )}
                {(selectedConv.humanTakeover || selectedConv.status === "waiting_agent") && (
                  <button
                    type="button"
                    onClick={() => updateStatus("active")}
                    disabled={statusSaving}
                    className="h-10 px-3.5 rounded-xl border border-violet-500/50 bg-violet-500/15 text-violet-600 dark:text-violet-300 text-[13px] font-semibold inline-flex items-center gap-1.5 flex-shrink-0 disabled:opacity-50"
                  >
                    <Sparkles size={15} />
                    <span>Devolver a la IA</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => resolveSaleOutcome("WON")}
                  disabled={outcomeSaving}
                  className="h-10 px-3.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 text-[13px] font-semibold inline-flex items-center gap-1.5 flex-shrink-0 disabled:opacity-50"
                >
                  <Trophy size={15} />
                  <span>Ganada</span>
                </button>
                <button
                  type="button"
                  onClick={() => resolveSaleOutcome("LOST")}
                  disabled={outcomeSaving}
                  className="h-10 px-3.5 rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-600 dark:text-rose-300 text-[13px] font-semibold inline-flex items-center gap-1.5 flex-shrink-0 disabled:opacity-50"
                >
                  <XCircle size={15} />
                  <span>Perdida</span>
                </button>
                {latestDeal && (
                  <button
                    type="button"
                    onClick={() => {
                      setRescheduleDate(
                        latestDeal.expectedCloseDate
                          ? new Date(latestDeal.expectedCloseDate).toISOString().split("T")[0]
                          : "",
                      );
                      setShowRescheduleModal(true);
                    }}
                    disabled={savingReschedule || outcomeSaving}
                    className="h-10 px-3.5 rounded-xl border border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300 text-[13px] font-semibold inline-flex items-center gap-1.5 flex-shrink-0 disabled:opacity-50"
                  >
                    <CalendarClock size={15} />
                    <span>Fecha</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (!availableTags.length) {
                      api.get("/api/tags").then(({ data }) => Array.isArray(data) && setAvailableTags(data)).catch(() => {});
                    }
                    setShowHeaderTags((v) => !v);
                  }}
                  className={`h-10 px-3.5 rounded-xl border bg-[var(--bg-surface)] text-[13px] font-medium inline-flex items-center gap-1.5 flex-shrink-0 ${
                    selectedConv.contact.tags?.length ? "border-violet-500/50 text-violet-600 dark:text-violet-300" : "border-border text-ink"
                  }`}
                >
                  <Tag size={15} />
                  <span>Etiquetas</span>
                  {(selectedConv.contact.tags?.length || 0) > 0 && (
                    <span className="font-mono text-[11px] px-1.5 rounded-full bg-violet-500/15">
                      {selectedConv.contact.tags?.length}
                    </span>
                  )}
                </button>
                <select
                  value={getDisplayStatus(selectedConv)}
                  disabled={statusSaving}
                  onChange={(e) => updateStatus(e.target.value)}
                  className="h-10 px-3 rounded-xl text-[13px] font-medium border border-border bg-background text-ink flex-shrink-0 disabled:opacity-50"
                >
                  <option value="active">Bot activo</option>
                  <option value="waiting_agent">Por atender</option>
                  <option value="human_attended">Atendido (humano)</option>
                  <option value="curious">Curioso (reactivar bot)</option>
                  <option value="post_sale">Posventa (IA)</option>
                  <option value="silenced">Silenciada</option>
                  <option value="closed">Cerrada</option>
                </select>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={resetBot}
                    disabled={resettingBot}
                    className="h-10 px-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 text-[13px] font-medium inline-flex items-center gap-1.5 flex-shrink-0 disabled:opacity-50"
                  >
                    {resettingBot ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
                    <span>Reiniciar</span>
                  </button>
                )}
              </div>

              {/* Modal para reprogramar / poner fecha de entrega desde el chat */}
              {showRescheduleModal && latestDeal && (
                <div
                  className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-4"
                  onClick={() => setShowRescheduleModal(false)}
                >
                  <div
                    className="w-full max-w-sm rounded-2xl border border-border bg-[var(--bg-surface)] shadow-xl p-4 space-y-3"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-ink inline-flex items-center gap-1.5">
                        <CalendarClock size={15} className="text-sky-500" />
                        Fecha de entrega
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowRescheduleModal(false)}
                        className="w-8 h-8 rounded-xl border border-border flex items-center justify-center text-ink-2"
                        aria-label="Cerrar fecha"
                      >
                        <X size={15} />
                      </button>
                    </div>
                    <p className="text-xs text-ink-2 leading-snug">{latestDeal.name}</p>
                    {latestDeal.status !== "OPEN" && (
                      <p className="text-[11px] px-2.5 py-1.5 rounded-lg bg-amber-500/12 text-amber-700 dark:text-amber-300">
                        Al guardar una fecha, el pedido volverá a quedar abierto y reprogramado en Ventas.
                      </p>
                    )}
                    <label className="flex items-center gap-2 text-xs text-ink-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={notifyReschedule}
                        onChange={(e) => setNotifyReschedule(e.target.checked)}
                        className="rounded"
                      />
                      Avisar al cliente por WhatsApp (por la tarde)
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={savingReschedule}
                        onClick={() => handleSaveChatReschedule(getTomorrowParaguayKey())}
                        className="h-9 px-3 rounded-xl border border-sky-500/45 bg-sky-500/10 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
                      >
                        Mañana
                      </button>
                      <input
                        type="date"
                        min={getTomorrowParaguayKey()}
                        value={rescheduleDate}
                        onChange={(e) => setRescheduleDate(e.target.value)}
                        className="h-9 px-2.5 rounded-xl border border-border bg-background text-xs text-ink flex-1 min-w-0"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setShowRescheduleModal(false)}
                        className="h-8 px-3 rounded-xl border border-border text-xs text-ink-2 hover:text-ink"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={!rescheduleDate || savingReschedule}
                        onClick={() => handleSaveChatReschedule(rescheduleDate)}
                        className="h-8 px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-40"
                      >
                        {savingReschedule ? "Guardando..." : "Guardar fecha"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Selector de etiquetas grande y fácil de tocar (funciona en móvil y desktop) */}
              {showHeaderTags && (
                <div
                  className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-4"
                  onClick={() => setShowHeaderTags(false)}
                >
                  <div
                    className="w-full max-w-sm rounded-2xl border border-border bg-[var(--bg-surface)] shadow-xl p-4 space-y-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-ink">Etiquetar chat</p>
                      <button
                        type="button"
                        onClick={() => setShowHeaderTags(false)}
                        className="w-9 h-9 rounded-xl border border-border flex items-center justify-center text-ink-2"
                        aria-label="Cerrar etiquetas"
                      >
                        <X size={16} />
                      </button>
                    </div>
                    {availableTags.length === 0 ? (
                      <p className="py-4 text-center text-xs text-ink-3">Sin etiquetas creadas</p>
                    ) : (
                      <div className="space-y-1.5 max-h-72 overflow-y-auto">
                        {availableTags.map((tag) => {
                          const assigned = selectedConv.contact.tags?.some((ct) => ct.tag.id === tag.id);
                          return (
                            <button
                              key={tag.id}
                              type="button"
                              disabled={togglingTagId === tag.id}
                              onClick={() => toggleHeaderTag(tag.id)}
                              className={`w-full text-left px-3.5 py-3 rounded-xl border text-[14px] flex items-center justify-between transition-colors disabled:opacity-50 ${
                                assigned
                                  ? "border-violet-500/50 bg-violet-500/10 font-semibold text-ink"
                                  : "border-border hover:bg-[var(--bg-hover)] text-ink"
                              }`}
                            >
                              <span className="inline-flex items-center gap-2.5 truncate">
                                <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: tag.color }} />
                                <span className="truncate">{tag.name}</span>
                              </span>
                              {assigned && <Check size={17} className="text-emerald-500 flex-shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {actionError && (
              <div className="px-4 py-2 border-b border-border text-danger text-[12px] flex items-center gap-2" style={{ background: "var(--danger-muted)" }} role="alert">
                <AlertCircle size={13} className="flex-shrink-0" />{actionError}
              </div>
            )}

            {outcomeNotice && (
              <div className="px-4 py-2 border-b border-border text-ink text-[12px] flex items-center justify-between gap-2 bg-brand-tint">
                <span>{outcomeNotice}</span>
                <button onClick={() => setOutcomeNotice(null)} className="text-ink-3 hover:text-ink"><X size={13} /></button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-1.5" style={{ background: "var(--chat-bg)" }}>
              {loadingMessages && messages.length === 0 ? (
                <div className="h-full flex items-center justify-center gap-2 text-xs text-ink-3">
                  <Loader2 size={16} className="animate-spin" />
                  <span>Cargando conversación...</span>
                </div>
              ) : (
                messages.map((msg, idx) => {
                  const prevMsg = idx > 0 ? messages[idx - 1] : null;
                  const showDayDivider = !prevMsg || getDateDayKey(msg.timestamp) !== getDateDayKey(prevMsg.timestamp);
                  return (
                  <div key={msg.id} className="space-y-1.5">
                    {showDayDivider && (
                      <div className="flex justify-center py-2">
                        <span className="px-3 py-1 rounded-full text-[11px] font-medium border border-border bg-[var(--bg-surface)] text-ink-2 shadow-sm">
                          {formatWhatsAppDayLabel(msg.timestamp, true)}
                        </span>
                      </div>
                    )}
                    <div className={`flex ${msg.direction === "outbound" ? "justify-end" : "justify-start"}`}>
                      <div className={msg.direction === "outbound" ? "bubble-out" : "bubble-in"} style={{ maxWidth: msg.type !== "text" ? "75%" : undefined }}>
                        {msg.aiGenerated && (
                          <div className="inline-flex items-center gap-1 mb-1.5 px-1.5 py-0.5 rounded text-[10px] font-medium" style={{ background: "var(--accent-soft)", color: "var(--accent-text)" }}>
                            <Sparkles size={10} /> Bot IA
                          </div>
                        )}
                        {msg.type && msg.type !== "text" && msg.type !== "location" && msg.mediaUrl && (
                          <MediaContent msg={msg} />
                        )}
                        {msg.type === "location" && <LocationContent msg={msg} contact={selectedConv.contact} deal={latestDeal} />}
                        {msg.content && msg.type !== "location" && msg.content !== `[${msg.type}]` && (
                          <p className="text-[13.5px] whitespace-pre-wrap leading-relaxed">{renderWhatsAppText(msg.content)}</p>
                        )}
                        {msg.transcription && (
                          <div className="mt-1.5 p-2 rounded text-[12px] italic border-t" style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}>
                            <span className="text-[10.5px] uppercase tracking-wide text-ink-3 not-italic">Transcripción</span>
                            <br />
                            {msg.transcription}
                          </div>
                        )}
                        <div
                          className="flex items-center justify-end gap-1 mt-0.5 text-[10.5px]"
                          style={{ color: "var(--text-3)" }}
                          title={new Date(msg.timestamp).toLocaleString("es-PY")}
                        >
                          <span>{new Date(msg.timestamp).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}</span>
                          {msg.direction === "outbound" && (msg.aiGenerated ? <Sparkles size={10} /> : <CheckCheck size={12} />)}
                        </div>
                      </div>
                    </div>
                  </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* ── AI Suggestions panel (compacto cuando está colapsado) ──────────── */}
            {(loadingSuggestions || suggestions.length > 0) && (
            <div className="px-3 sm:px-4 py-2 border-t border-border bg-atlas-subtle">
              {loadingSuggestions ? (
                <div className="space-y-2 py-1">
                  <div className="flex items-center justify-between">
                    <span className="section-label flex items-center gap-1.5">
                      <Sparkles size={12} className="text-brand-text" /> Generando ideas con IA...
                    </span>
                  </div>
                  <div className="flex gap-2">
                    {[0, 1, 2].map((i) => <div key={i} className="skeleton h-14 flex-1" />)}
                  </div>
                </div>
              ) : (
                <div className="space-y-2 py-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Sparkles size={12} className="text-brand-text" />
                      <span className="section-label">Tocá una respuesta para enviarla</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={fetchSuggestions}
                        className="h-8 px-2.5 rounded-lg border border-border bg-background text-[12px] font-medium text-ink hover:border-brand"
                      >
                        Otras ideas
                      </button>
                      <button
                        type="button"
                        onClick={() => setSuggestions([])}
                        className="w-8 h-8 rounded-lg border border-border bg-background flex items-center justify-center text-ink-3 hover:text-ink"
                        aria-label="Cerrar sugerencias"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {suggestions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => sendMessage(s.text)}
                        className="text-left p-2.5 rounded-xl border border-border bg-background hover:border-brand hover:bg-brand-tint transition-all group"
                      >
                        <p className="text-[12.5px] text-ink leading-relaxed line-clamp-3">{s.text}</p>
                        <div className="flex items-center justify-between mt-1.5">
                          <span className="text-[10.5px] text-ink-3 uppercase tracking-wide">{s.tone}</span>
                          <ArrowRight size={12} className="text-ink-3 group-hover:text-brand-text transition-colors" />
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            )}

            {/* ── Composer (24h + Free Entry Point enforcement) ──────────── */}
            {!getWindowState(selectedConv).open ? (
              <WindowClosedComposer
                conversationId={selectedConv.id}
                conversation={selectedConv}
                onSent={(message) => {
                  if (selectedConvRef.current?.id === selectedConv.id) {
                    setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message]);
                    setSelectedConv((current) => current?.id === selectedConv.id ? { ...current, humanTakeover: true, updatedAt: message.timestamp } : current);
                  }
                  fetchData();
                  refreshConversation(selectedConv.id).catch(() => {});
                }}
              />
            ) : (
              <Composer
                newMessage={newMessage}
                setNewMessage={setNewMessage}
                sendMessage={sendMessage}
                conversationId={selectedConv.id}
                onSuggestReply={fetchSuggestions}
                loadingSuggestions={loadingSuggestions}
                onMediaSent={(message) => {
                  if (message && selectedConvRef.current?.id === selectedConv.id) {
                    setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message]);
                    setSelectedConv((current) => current?.id === selectedConv.id ? { ...current, humanTakeover: true, updatedAt: message.timestamp } : current);
                  }
                  fetchData();
                  refreshConversation(selectedConv.id).catch(() => {});
                }}
              />
            )}
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center bg-background">
            <div className="text-center max-w-sm">
              <div className="w-16 h-16 rounded-full bg-atlas-panel mx-auto mb-4 flex items-center justify-center">
                <MessageSquare size={28} className="text-ink-3 opacity-60" />
              </div>
              <p className="text-[14px] font-[650] text-ink tracking-tight mb-1">Inbox de conversaciones</p>
              <p className="text-[12px] text-ink-3">Selecciona una conversación para ver mensajes y respuestas sugeridas por IA.</p>
            </div>
          </div>
        )}
      </div>

      {/* ── Right column: contact panel (320px, collapsible) ── */}
      {showContactPanel && (selectedConv || selectedContact) && (
        <>
          <div
            className="lg:hidden fixed inset-0 z-20 bg-black/40 backdrop-blur-[1px]"
            onClick={() => setShowContactPanel(false)}
          />
          <div className="absolute inset-y-0 right-0 z-30 flex w-full max-w-[320px] flex-col border-l border-border bg-background shadow-xl lg:static lg:z-auto lg:w-[320px] lg:flex-shrink-0 lg:shadow-none">
            <ContactPanel
              conversation={selectedConv}
              contact={selectedContact || selectedConv?.contact}
              customValues={selectedConv ? contactCustomValues : []}
              messages={messages}
              isAdmin={isAdmin}
              statusSaving={statusSaving}
              resettingBot={resettingBot}
              actionError={actionError}
              onStatusChange={updateStatus}
              onResetBot={resetBot}
              onConversationRefresh={handleContextChanged}
              onNoteAdded={handleNoteAdded}
              onClose={() => setShowContactPanel(false)}
              onTagsChanged={handleContextChanged}
            />
          </div>
        </>
      )}
    </div>
  );
}

/* ── Sub-components ─────────────────────────────────────── */

function ContactEmptyState({ contact, customValues, onClose }: { contact: Contact; customValues: any[]; onClose: () => void }) {
  return (
    <>
      <div className="px-4 py-3 border-b border-border flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar id={contact.id} name={contact.name || contact.phone} size="lg" />
          <div>
            <p className="text-[14px] font-[650] text-ink tracking-tight">{contact.name || contact.phone}</p>
            <p className="text-[11.5px] text-ink-3">{contact.phone}</p>
          </div>
        </div>
        <button onClick={onClose} className="btn-icon !w-8 !h-8"><X size={14} /></button>
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        <h3 className="section-label mb-2">Campos Personalizados</h3>
        {customValues.length === 0 ? (
          <p className="text-[12.5px] text-ink-3">Sin campos personalizados</p>
        ) : (
          <div className="space-y-1.5">
            {customValues.map((cv: any) => (
              <div key={cv.id} className="flex justify-between py-1.5 border-b border-border text-[12.5px]">
                <span className="text-ink-2">{cv.customField.name}</span>
                <span className="text-ink font-medium">{cv.value}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function ContactPanel({ conversation, contact, customValues, messages, isAdmin, statusSaving, resettingBot, actionError, onStatusChange, onResetBot, onConversationRefresh, onNoteAdded, onClose, onTagsChanged }: {
  conversation: Conversation | null;
  contact: ConversationContact | undefined;
  customValues: any[];
  messages: any[];
  isAdmin: boolean;
  statusSaving: boolean;
  resettingBot: boolean;
  actionError: string | null;
  onStatusChange: (status: string) => Promise<void>;
  onResetBot: () => Promise<void>;
  onConversationRefresh: () => Promise<void>;
  onNoteAdded: (note: ContactNote) => void;
  onClose: () => void;
  onTagsChanged?: () => void | Promise<void>;
}) {
  const [availableTags, setAvailableTags] = useState<any[]>([]);
  const [showTagDropdown, setShowTagDropdown] = useState(false);
  const [copiedDispatch, setCopiedDispatch] = useState(false);
  const tagDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (showTagDropdown) {
      api.get("/api/tags").then(({ data }) => setAvailableTags(data)).catch(() => {});
    }
  }, [showTagDropdown]);

  useEffect(() => {
    if (!showTagDropdown) return;
    function handleClick(e: MouseEvent) {
      if (tagDropdownRef.current && !tagDropdownRef.current.contains(e.target as Node)) setShowTagDropdown(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [showTagDropdown]);

  async function toggleTag(tagId: string) {
    if (!contact) return;
    const hasTag = contact.tags?.some((ct) => ct.tag.id === tagId);
    const targetTag = availableTags.find((t) => t.id === tagId);
    const isBlTag = /^(blacklist|lista\s+negra)$/i.test(
      (targetTag?.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(),
    );
    try {
      if (hasTag) {
        await api.delete("/api/tags/assign", { data: { contactId: contact.id, tagId } });
      } else {
        await api.post("/api/tags/assign", { contactId: contact.id, tagId });
      }
      setShowTagDropdown(false);
      if (isBlTag) {
        onClose();
      }
      await onTagsChanged?.();
    } catch {}
  }
  if (!contact) return null;
  const inbound = messages.filter((m) => m.direction === "inbound").length;
  const outbound = messages.filter((m) => m.direction === "outbound").length;

  return (
    <>
      <div className="px-4 py-3 border-b border-border flex items-center justify-between flex-shrink-0">
        <h3 className="section-label">Contacto</h3>
        <button onClick={onClose} className="btn-icon"><X size={14} /></button>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        <div className="flex flex-col items-center text-center pb-3 border-b border-border">
          <Avatar id={contact.id} name={contact.name || contact.phone} size="lg" />
          <p className="text-[14px] font-[650] text-ink mt-2 tracking-tight">{contact.name || "Sin nombre"}</p>
          <p className="text-[12px] text-ink-3 mt-0.5">{contact.phone}</p>
          {conversation?.leadScore !== undefined && (
            <div className="mt-2.5">
              <Badge variant={conversation.leadScore > 80 ? "success" : "default"}>
                <Hash size={10} className="mr-1" />Puntaje: {conversation.leadScore}
              </Badge>
            </div>
          )}
        </div>

        {conversation && (
          <AiControl
            conversation={conversation}
            saving={statusSaving}
            error={actionError}
            onStatusChange={onStatusChange}
          />
        )}

        {conversation && (
          <PipelineSection contact={contact} onChanged={onConversationRefresh} />
        )}

        {conversation && <WindowSection conversation={conversation} />}

        {(contact.address || contact.locationName || googleMapsUrl(contact.latitude, contact.longitude)) && (
          <div>
            <h4 className="section-label mb-2">Ubicación</h4>
            <div className="rounded-md border border-border p-3 space-y-1.5">
              <div className="flex items-start gap-2">
                <MapPin size={15} className="text-brand-text flex-shrink-0 mt-0.5" />
                <div className="min-w-0">
                  {contact.locationName && <p className="text-[12.5px] text-ink font-medium">{contact.locationName}</p>}
                  {contact.address && <p className="text-[12px] text-ink-2 leading-relaxed">{contact.address}</p>}
                  {!contact.locationName && !contact.address && <p className="text-[12px] text-ink-2">Ubicación compartida por WhatsApp</p>}
                </div>
              </div>
              {googleMapsUrl(contact.latitude, contact.longitude) && (
                <a href={googleMapsUrl(contact.latitude, contact.longitude)!} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11.5px] text-brand-text hover:underline">
                  Abrir en Google Maps <ArrowRight size={11} />
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  const activeDeal = contact.deals?.find((d) => d.status === "OPEN") || contact.deals?.[0];
                  const dispatchText = buildDeliveryDispatchText({
                    clientName: contact.name,
                    phone: contact.phone,
                    summary: activeDeal?.name,
                    value: activeDeal?.value,
                    latitude: contact.latitude,
                    longitude: contact.longitude,
                    address: contact.address,
                    locationName: contact.locationName,
                    notes: activeDeal?.notes,
                  });
                  navigator.clipboard?.writeText(dispatchText).then(() => {
                    setCopiedDispatch(true);
                    setTimeout(() => setCopiedDispatch(false), 2000);
                  }).catch(() => {});
                }}
                className="w-full h-10 mt-1 px-3 rounded-xl border border-border bg-atlas-subtle hover:border-brand text-[12.5px] font-medium text-ink inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                {copiedDispatch ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
                <span>{copiedDispatch ? "¡Ficha copiada!" : "Copiar ficha para repartidor"}</span>
              </button>
              {contact.locationUpdatedAt && (
                <p className="text-[10.5px] text-ink-3">Actualizada: {new Date(contact.locationUpdatedAt).toLocaleString("es-PY")}</p>
              )}
            </div>
          </div>
        )}

        {conversation && (
          <NotesSection contact={contact} onNoteAdded={onNoteAdded} />
        )}

        {conversation && (
          <div>
            <h4 className="section-label mb-2">Estadísticas</h4>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-md border border-border p-2.5 text-center">
                <p className="text-[18px] font-[650] text-ink tracking-tight">{inbound}</p>
                <p className="text-[10.5px] text-ink-3 uppercase tracking-wide">Recibidos</p>
              </div>
              <div className="rounded-md border border-border p-2.5 text-center">
                <p className="text-[18px] font-[650] text-ink tracking-tight">{outbound}</p>
                <p className="text-[10.5px] text-ink-3 uppercase tracking-wide">Enviados</p>
              </div>
            </div>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-2 relative">
            <h4 className="section-label">Etiquetas</h4>
            <button onClick={() => setShowTagDropdown(!showTagDropdown)} className="text-ink-3 hover:text-ink transition-colors" title="Agregar tag"><Plus size={12} /></button>
            {showTagDropdown && (
              <div ref={tagDropdownRef} className="absolute right-0 top-6 z-50 w-52 rounded-lg border border-border shadow-lg py-1" style={{ background: "var(--bg-card)" }}>
                {availableTags.length === 0 ? (
                  <p className="px-3 py-2 text-[11px] text-ink-3">Sin etiquetas disponibles</p>
                ) : (
                  availableTags.map((tag) => {
                    const assigned = contact.tags?.some((ct) => ct.tag.id === tag.id);
                    return (
                      <button key={tag.id} onClick={() => toggleTag(tag.id)}
                        className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-[12px] hover:bg-atlas-hover transition-colors"
                        style={{ color: assigned ? tag.color : "var(--text-primary)" }}>
                        <div className="w-3 h-3 rounded-full flex-shrink-0" style={{ background: tag.color }} />
                        <span className="flex-1 truncate">{tag.name}</span>
                        {assigned && <Check size={12} />}
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
          {contact.tags?.length ? (
            <div className="flex flex-wrap gap-1.5">
              {contact.tags.map((ct) => (
                <span key={ct.tag.id} className="inline-flex items-center gap-1 text-[11px] pl-2 pr-1 py-0.5 rounded-full font-medium" style={{ backgroundColor: ct.tag.color + "20", color: ct.tag.color }}>
                  <span>{ct.tag.name}</span>
                  <button
                    type="button"
                    onClick={() => toggleTag(ct.tag.id)}
                    className="rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
                    title={`Quitar etiqueta ${ct.tag.name}`}
                    aria-label={`Quitar etiqueta ${ct.tag.name}`}
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-ink-3">Sin etiquetas</p>
          )}
        </div>

        {customValues.length > 0 && (
          <div>
            <h4 className="section-label mb-2">Campos Personalizados</h4>
            <div className="space-y-1.5">
              {customValues.map((cv: any) => (
                <div key={cv.id} className="flex justify-between py-1.5 border-b border-border text-[12.5px]">
                  <span className="text-ink-2">{cv.customField.name}</span>
                  <span className="text-ink font-medium">{cv.value}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {isAdmin && conversation && (
          <section className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-2">
            <h4 className="text-[12.5px] font-semibold text-ink">Pruebas y reinicio</h4>
            <p className="text-[11.5px] text-ink-2 leading-relaxed">
              Reinicia la memoria del bot, limpia el pedido abierto, la ubicación de prueba y las etiquetas automáticas para volver a probar desde cero.
            </p>
            <button
              type="button"
              onClick={onResetBot}
              disabled={resettingBot}
              className="w-full h-11 px-3 rounded-xl border border-amber-500/50 bg-[var(--bg-surface)] text-amber-700 dark:text-amber-300 hover:bg-amber-500/15 text-[13px] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {resettingBot ? <Loader2 size={16} className="animate-spin" /> : <RotateCcw size={16} />}
              Reiniciar pedido y bot (pruebas)
            </button>
          </section>
        )}
      </div>
    </>
  );
}

function AiControl({ conversation, saving, error, onStatusChange }: {
  conversation: Conversation;
  saving: boolean;
  error: string | null;
  onStatusChange: (status: string) => Promise<void>;
}) {
  const aiActive = !!conversation.bot && conversation.status === "active" && !conversation.humanTakeover;
  const isHumanAttended = conversation.status === "active" && !!conversation.humanTakeover;
  const label = !conversation.bot
    ? isHumanAttended
      ? "Atendido por humano"
      : "Sin IA asignada"
    : aiActive
      ? "IA activa"
      : isHumanAttended
        ? "Atendido por humano"
        : conversation.humanTakeover
          ? "Atención humana"
          : "IA pausada";

  return (
    <section className="rounded-lg border border-border bg-atlas-subtle p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className={`w-7 h-7 rounded-md flex items-center justify-center ${aiActive ? "bg-brand-soft text-brand-text" : isHumanAttended ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-atlas-panel text-ink-3"}`}>
            {isHumanAttended ? <UserCheck size={15} /> : <Bot size={15} />}
          </div>
          <div className="min-w-0">
            <h4 className="text-[12.5px] font-[650] text-ink">{label}</h4>
            <p className="text-[11px] text-ink-3 truncate">{conversation.bot?.name || "Asigná un bot para automatizar"}</p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={aiActive}
          aria-label={aiActive ? "Pausar IA" : "Reactivar IA"}
          disabled={!conversation.bot || saving}
          onClick={() => onStatusChange(aiActive ? "waiting_agent" : "active")}
          className={`relative w-9 h-5 rounded-full transition-colors flex-shrink-0 disabled:opacity-40 ${aiActive ? "bg-brand" : "bg-border"}`}
        >
          <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${aiActive ? "translate-x-4 left-0.5" : "left-0.5"}`} />
        </button>
      </div>
      <p className="text-[11px] text-ink-3 mt-2.5 leading-relaxed">
        {aiActive
          ? "La IA responde automáticamente los mensajes entrantes."
          : isHumanAttended
            ? "Un humano ya atendió esta conversación; la IA no responderá hasta que la reactives."
            : conversation.humanTakeover
              ? "Una persona tiene el control; la IA no responderá."
              : "La automatización está detenida para esta conversación."}
      </p>
      {!isHumanAttended && conversation.status !== "closed" && (
        <Button size="sm" variant="outline" className="w-full mt-2.5" disabled={saving} onClick={() => onStatusChange("human_attended")}>
          {saving ? <Loader2 size={13} className="animate-spin" /> : <UserCheck size={13} />}
          Marcar atendido por humano
        </Button>
      )}
      {!aiActive && conversation.bot && (
        <Button size="sm" variant="outline" className="w-full mt-2" disabled={saving} onClick={() => onStatusChange("active")}>
          {saving ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
          Reactivar IA
        </Button>
      )}
      {aiActive && (
        <p className="text-[10.5px] text-ink-3 mt-2 flex items-center gap-1"><Pause size={10} />Podés pausarla con el interruptor.</p>
      )}
      {!aiActive && conversation.bot && (
        <p className="text-[10.5px] text-ink-3 mt-2">La reactivación conserva la memoria y el paso actual.</p>
      )}
      {error && <p className="text-[11px] text-danger mt-2" role="alert">{error}</p>}
    </section>
  );
}

function PipelineSection({ contact, onChanged }: { contact: ConversationContact; onChanged: () => Promise<void> }) {
  const deal = contact.deals?.find((item) => item.status === "OPEN") || contact.deals?.[0];
  const [defaultPipeline, setDefaultPipeline] = useState<{ id: string; name: string; stages: PipelineStage[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasDeals = !!contact.deals?.length;

  useEffect(() => {
    if (hasDeals) return;
    let cancelled = false;
    setLoading(true);
    api.get("/api/pipeline")
      .then(({ data }) => {
        if (cancelled) return;
        const pipeline = data.find((item: any) => item.isDefault && item.stages?.length) || data.find((item: any) => item.stages?.length);
        setDefaultPipeline(pipeline || null);
      })
      .catch((requestError) => { if (!cancelled) setError(apiError(requestError, "No se pudo cargar el pipeline.")); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [contact.id, hasDeals]);

  async function moveDeal(stageId: string) {
    if (!deal || stageId === deal.stageId) return;
    setSaving(true);
    setError(null);
    try {
      await api.post("/api/pipeline/deals/move", { dealId: deal.id, stageId });
      await onChanged();
    } catch (requestError: any) {
      setError(apiError(requestError, "No se pudo cambiar la etapa."));
    } finally {
      setSaving(false);
    }
  }

  async function createDeal() {
    const firstStage = defaultPipeline?.stages[0];
    if (!defaultPipeline || !firstStage) return;
    setSaving(true);
    setError(null);
    try {
      await api.post("/api/pipeline/deals", {
        name: `Oportunidad - ${contact.name || contact.phone}`,
        contactId: contact.id,
        pipelineId: defaultPipeline.id,
        stageId: firstStage.id,
        currency: "PYG",
      });
      await onChanged();
    } catch (requestError: any) {
      setError(apiError(requestError, "No se pudo crear la oportunidad."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section>
      <h4 className="section-label mb-2">Etapa de la venta</h4>
      <div className="rounded-md border border-border p-2.5">
        {deal ? (
          <>
            <div className="flex items-center gap-1.5 mb-2">
              <span className="w-2 h-2 rounded-full" style={{ background: deal.stage.color }} />
              <p className="text-[12px] font-medium text-ink truncate">{deal.name}</p>
            </div>
            <select value={deal.stageId} disabled={saving} onChange={(event) => moveDeal(event.target.value)} className="w-full text-[12px] py-1.5 px-2 rounded-md border border-border bg-background text-ink disabled:opacity-50">
              {(deal.pipeline?.stages || [deal.stage]).map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
            </select>
            {deal.pipeline?.name && <p className="text-[10.5px] text-ink-3 mt-1.5">{deal.pipeline.name}</p>}
          </>
        ) : loading ? (
          <p className="text-[12px] text-ink-3">Cargando ventas...</p>
        ) : defaultPipeline ? (
          <>
            <p className="text-[11.5px] text-ink-3 mb-2">Este contacto aún no tiene un pedido en ventas.</p>
            <Button size="sm" variant="outline" className="w-full" disabled={saving} onClick={createDeal}>
              {saving ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
              Crear pedido
            </Button>
          </>
        ) : (
          <p className="text-[11.5px] text-ink-3">No hay etapas de venta configuradas.</p>
        )}
        {error && <p className="text-[11px] text-danger mt-2" role="alert">{error}</p>}
      </div>
    </section>
  );
}

function NotesSection({ contact, onNoteAdded }: { contact: ConversationContact; onNoteAdded: (note: ContactNote) => void }) {
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setContent("");
    setError(null);
  }, [contact.id]);

  async function saveNote() {
    const noteContent = content.trim();
    if (!noteContent) return;
    setSaving(true);
    setError(null);
    try {
      const { data } = await api.post(`/api/conversations/${contact.id}/notes`, { content: noteContent });
      onNoteAdded(data.note);
      setContent("");
    } catch (requestError: any) {
      setError(apiError(requestError, "No se pudo guardar la nota."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section>
      <h4 className="section-label mb-2">Notas internas</h4>
      <Textarea value={content} onChange={(event) => setContent(event.target.value)} rows={2} maxLength={2000} placeholder="Visible solo para el equipo..." className="text-[12px] min-h-[58px]" />
      <Button size="sm" variant="outline" className="w-full mt-2" disabled={saving || !content.trim()} onClick={saveNote}>
        {saving ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
        Guardar nota
      </Button>
      {error && <p className="text-[11px] text-danger mt-2" role="alert">{error}</p>}
      <div className="space-y-2 mt-3">
        {contact.notes?.length ? contact.notes.map((note) => (
          <div key={note.id} className="rounded-md bg-atlas-subtle border border-border p-2.5">
            <p className="text-[12px] text-ink-2 whitespace-pre-wrap leading-relaxed">{note.content}</p>
            <p className="text-[10px] text-ink-3 mt-1.5">
              {note.agent?.name || "Equipo"} · {new Date(note.createdAt).toLocaleString("es", { dateStyle: "short", timeStyle: "short" })}
            </p>
          </div>
        )) : <p className="text-[11.5px] text-ink-3">Todavía no hay notas internas.</p>}
      </div>
    </section>
  );
}

function WindowSection({ conversation }: { conversation: Conversation }) {
  const window = getWindowState(conversation);
  return (
    <section>
      <div className="flex items-center justify-between mb-2">
        <h4 className="section-label">Ventana de atención</h4>
        <Badge variant={window.open ? "success" : "default"}>{window.open ? "Abierta" : "Cerrada"}</Badge>
      </div>
      <div className="rounded-md border border-border p-2.5 text-[12px]">
        {window.open && window.expiresAt ? (
          <>
            <div className="flex items-center gap-1.5 text-ink-2">
              {window.regularOpen ? <Clock size={12} className="text-success" /> : <Sparkles size={12} className="text-brand-text" />}
              <span>{window.regularOpen ? "Mensajes libres (24 h)" : "Ventana gratuita de anuncio (72 h)"}</span>
            </div>
            <p className="font-medium text-ink mt-1.5">{formatRemaining(window.expiresAt)}</p>
            <p className="text-[10.5px] text-ink-3 mt-0.5">Hasta {new Date(window.expiresAt).toLocaleString("es", { dateStyle: "short", timeStyle: "short" })}</p>
          </>
        ) : (
          <div className="flex items-start gap-1.5 text-ink-3">
            <AlertCircle size={12} className="mt-0.5 flex-shrink-0" />
            <span>Cerrada. Usá una plantilla aprobada para volver a escribirle.</span>
          </div>
        )}
        {window.regularOpen && window.freeEntryPointOpen && window.freeEntryPointUntil && (
          <p className="text-[10.5px] text-brand-text border-t border-border mt-2 pt-2">
            Anuncio: ventana gratuita adicional hasta {new Date(window.freeEntryPointUntil).toLocaleString("es", { dateStyle: "short", timeStyle: "short" })}.
          </p>
        )}
      </div>
    </section>
  );
}

/* ── Window Closed Composer (24h enforcement) ────── */

function templateVariableIndexes(bodyText: string) {
  return [...new Set([...bodyText.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1])))].sort((a, b) => a - b);
}

function WindowClosedComposer({
  conversationId,
  conversation,
  onSent,
}: {
  conversationId: string;
  conversation: Conversation;
  onSent: (message: any) => void;
}) {
  const [templates, setTemplates] = useState<any[]>([]);
  const [showTemplates, setShowTemplates] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<any | null>(null);
  const [variables, setVariables] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (showTemplates && templates.length === 0) loadTemplates();
  }, [showTemplates]);

  useEffect(() => {
    setSelectedTemplate(null);
    setVariables([]);
    setError(null);
  }, [conversationId]);

  async function loadTemplates() {
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get("/api/templates/approved");
      setTemplates(data.templates || []);
    } catch (err: any) {
      setError(apiError(err, "No se pudieron cargar las plantillas."));
    } finally { setLoading(false); }
  }

  function selectTemplate(template: any) {
    const indexes = templateVariableIndexes(template.bodyText || "");
    const defs: Array<{ key?: string; label?: string }> = Array.isArray(template.variables) ? template.variables : [];
    const rawName = (conversation.contact?.name || "").trim();
    const firstHumanName =
      rawName && !/^\+?\d[\d\s-]{5,}$/.test(rawName)
        ? rawName.split(/\s+/)[0]?.replace(/[^a-zA-ZÁÉÍÓÚáéíóúÑñüÜ-]/g, "") || ""
        : "";
    const activePromoName = conversation.contextVars?.activePromo?.name || "";

    setSelectedTemplate(template);
    setVariables(
      indexes.map((idx, pos) => {
        const key = defs[pos]?.key || (idx === 1 ? "contact_name" : idx === 2 ? "product_name" : "");
        if (key === "contact_name" && firstHumanName) return firstHumanName;
        if (key === "product_name" && activePromoName) return activePromoName;
        return "";
      }),
    );
    setError(null);
  }

  async function sendSelectedTemplate() {
    if (!selectedTemplate || sending || variables.some((value) => !value.trim())) return;
    setSending(true);
    setError(null);
    try {
      const { data } = await api.post(`/api/conversations/${conversationId}/template`, {
        templateId: selectedTemplate.id,
        variables: variables.map((value) => value.trim()),
      });
      onSent(data.message);
      setSelectedTemplate(null);
      setVariables([]);
      setShowTemplates(false);
    } catch (err: any) {
      setError(apiError(err, "Meta no pudo enviar la plantilla."));
    } finally {
      setSending(false);
    }
  }

  const variableIndexes = selectedTemplate ? templateVariableIndexes(selectedTemplate.bodyText || "") : [];

  return (
    <div className="px-4 py-4 border-t border-border bg-warn-chip-bg">
      {!showTemplates ? (
        <div className="text-center">
          <div className="flex items-center justify-center gap-1.5 mb-2">
            <AlertTriangle size={14} className="text-warn-chip-text" />
            <p className="text-[12.5px] font-[600] text-warn-chip-text">Ventana 24h cerrada</p>
          </div>
          <p className="text-[11.5px] text-warn-chip-text/80 mb-3 leading-relaxed">
            Pasaron más de 24 horas desde el último mensaje del cliente. Usá una plantilla aprobada para volver a escribirle.
          </p>
          <Button variant="outline" size="sm" onClick={() => setShowTemplates(true)}>
            <Send size={12} />Reabrir con plantilla
          </Button>
        </div>
      ) : (
        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="section-label text-warn-chip-text">Plantillas aprobadas</p>
            <button onClick={() => { setShowTemplates(false); setSelectedTemplate(null); }} disabled={sending} className="text-warn-chip-text hover:opacity-70" aria-label="Cerrar plantillas">
              <X size={12} />
            </button>
          </div>
          {loading ? (
            <Loader2 className="animate-spin mx-auto block" size={16} style={{ color: "var(--warn-chip-text)" }} />
          ) : templates.length === 0 ? (
            <p className="text-[11.5px] text-warn-chip-text/80 text-center py-2">No hay plantillas aprobadas</p>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {templates.map((t) => (
                <button key={t.id} onClick={() => selectTemplate(t)} disabled={sending}
                  className={`w-full text-left p-2 rounded-md border bg-background hover:bg-warn-chip-bg transition-colors ${selectedTemplate?.id === t.id ? "border-brand" : "border-warn-chip-border"}`}>
                  <p className="text-[11.5px] font-[600] text-ink">{t.name}</p>
                  <p className="text-[11px] text-ink-2 line-clamp-2">{t.bodyText}</p>
                </button>
              ))}
            </div>
          )}
          {selectedTemplate && (
            <div className="mt-3 space-y-2">
              {variableIndexes.map((index, position) => {
                const varLabel = selectedTemplate?.variables?.[position]?.label;
                return (
                  <Input
                    key={index}
                    value={variables[position] || ""}
                    disabled={sending}
                    onChange={(event) =>
                      setVariables((current) =>
                        current.map((value, i) => (i === position ? event.target.value : value)),
                      )
                    }
                    placeholder={varLabel ? `${varLabel} ({{${index}}})` : `Valor para {{${index}}}`}
                    aria-label={varLabel || `Variable ${index}`}
                  />
                );
              })}
              <Button size="sm" className="w-full" onClick={sendSelectedTemplate}
                disabled={sending || variables.some((value) => !value.trim())}>
                {sending ? <Loader2 className="animate-spin" size={14} /> : <Send size={14} />}
                {sending ? "Enviando a Meta..." : `Enviar ${selectedTemplate.name}`}
              </Button>
            </div>
          )}
          {error && <p role="alert" className="mt-2 text-[11.5px] text-red-600">{error}</p>}
        </div>
      )}
    </div>
  );
}

/* ── Composer with media upload + drag-drop ─────────── */

function formatRecordDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function Composer({ newMessage, setNewMessage, sendMessage, conversationId, onMediaSent, onSuggestReply, loadingSuggestions }: {
  newMessage: string;
  setNewMessage: (v: string) => void;
  sendMessage: (override?: string) => Promise<void>;
  conversationId: string;
  onMediaSent?: (message: any) => void;
  onSuggestReply?: () => void;
  loadingSuggestions?: boolean;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingFile, setPendingFile] = useState<{ file: File; preview: string; type: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [caption, setCaption] = useState("");
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [recordedAudio, setRecordedAudio] = useState<{ file: File; url: string; seconds: number } | null>(null);
  const [showResourcesMenu, setShowResourcesMenu] = useState(false);
  const [resourcesLoading, setResourcesLoading] = useState(false);
  const [promoResources, setPromoResources] = useState<Array<{
    id: string;
    title: string;
    type: "video" | "image" | "document";
    url: string;
    promoId: string;
    promoName: string;
    isActivePromo: boolean;
  }>>([]);
  const [sentResourceIds, setSentResourceIds] = useState<string[]>([]);
  const [sendingResourceId, setSendingResourceId] = useState<string | null>(null);

  async function loadPromoResources() {
    setResourcesLoading(true);
    try {
      const { data } = await api.get(`/api/conversations/${conversationId}/promo-resources`);
      setPromoResources(Array.isArray(data?.resources) ? data.resources : []);
      setSentResourceIds(Array.isArray(data?.sentResourceIds) ? data.sentResourceIds : []);
    } catch {
      setPromoResources([]);
    } finally {
      setResourcesLoading(false);
    }
  }

  async function handleSendPromoResource(item: { id: string; promoId: string }) {
    setSendingResourceId(item.id);
    setRecordError(null);
    try {
      const { data } = await api.post(`/api/conversations/${conversationId}/promo-resources/send`, {
        promoId: item.promoId,
        resourceId: item.id,
      });
      if (Array.isArray(data?.sentResourceIds)) {
        setSentResourceIds(data.sentResourceIds);
      } else {
        setSentResourceIds((prev) => Array.from(new Set([...prev, item.id])));
      }
      setShowResourcesMenu(false);
      if (data?.message) onMediaSent?.(data.message);
    } catch (err: any) {
      setRecordError(err?.response?.data?.error || "No se pudo enviar el recurso.");
    } finally {
      setSendingResourceId(null);
    }
  }

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const recordSecondsRef = useRef(0);
  const cancelledRecordRef = useRef(false);

  function cleanupRecorder() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    mediaRecorderRef.current = null;
  }

  function discardRecordedAudio() {
    setRecordedAudio((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }

  useEffect(() => {
    return () => {
      cancelledRecordRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try { mediaRecorderRef.current.stop(); } catch {}
      }
      cleanupRecorder();
    };
  }, [conversationId]);

  useEffect(() => {
    discardRecordedAudio();
    setShowResourcesMenu(false);
  }, [conversationId]);

  function detectType(file: File): string {
    if (file.type.startsWith("image/")) return "image";
    if (file.type.startsWith("video/")) return "video";
    if (file.type.startsWith("audio/")) return "audio";
    return "document";
  }

  function handleFileSelect(file: File) {
    if (file.size > 50 * 1024 * 1024) {
      setRecordError("El archivo supera el máximo de 50 MB.");
      return;
    }
    const type = detectType(file);
    const preview = type === "image" || type === "video" ? URL.createObjectURL(file) : "";
    setPendingFile({ file, preview, type });
  }

  function onFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) handleFileSelect(f);
    e.target.value = "";
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) handleFileSelect(f);
  }

  async function uploadAndSend(file: File, type: string, extraFields?: Record<string, string>) {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      if (caption) form.append("caption", caption);
      form.append("type", type);
      if (extraFields) {
        Object.entries(extraFields).forEach(([k, v]) => form.append(k, v));
      }
      const { data } = await api.post(`/api/conversations/${conversationId}/media`, form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      onMediaSent?.(data?.message);
      return true;
    } catch (err: any) {
      alert("Error: " + (err.response?.data?.error || err.message));
      return false;
    } finally {
      setUploading(false);
    }
  }

  async function sendFile() {
    if (!pendingFile) return;
    const ok = await uploadAndSend(pendingFile.file, pendingFile.type);
    if (ok) clearPending();
  }

  function clearPending() {
    if (pendingFile?.preview) URL.revokeObjectURL(pendingFile.preview);
    setPendingFile(null);
    setCaption("");
  }

  async function startRecording() {
    setRecordError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setRecordError("Tu navegador no permite grabar audio. Podes adjuntar un audio con el clip.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = [
        "audio/ogg;codecs=opus",
        "audio/webm;codecs=opus",
        "audio/mp4",
        "audio/webm",
      ];
      const chosenMime = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
      const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);

      chunksRef.current = [];
      cancelledRecordRef.current = false;
      mediaStreamRef.current = stream;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const wasCancelled = cancelledRecordRef.current;
        const mimeType = recorder.mimeType || chosenMime || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const recordedLen = recordSecondsRef.current;
        chunksRef.current = [];
        cleanupRecorder();
        setRecording(false);
        setRecordSeconds(0);
        recordSecondsRef.current = 0;

        if (wasCancelled || blob.size === 0) return;
        const ext = mimeType.includes("ogg") ? "ogg" : mimeType.includes("mp4") ? "m4a" : "webm";
        const audioFile = new File([blob], `nota-voz-${Date.now()}.${ext}`, { type: mimeType });
        const url = URL.createObjectURL(blob);
        setRecordedAudio((prev) => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          return { file: audioFile, url, seconds: recordedLen };
        });
      };

      recorder.start(250);
      setRecording(true);
      setRecordSeconds(0);
      recordSecondsRef.current = 0;
      timerRef.current = window.setInterval(() => {
        recordSecondsRef.current += 1;
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      cleanupRecorder();
      setRecordError("Permiso de microfono denegado o no disponible.");
    }
  }

  function stopAndSendRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      cancelledRecordRef.current = false;
      mediaRecorderRef.current.stop();
    }
  }

  async function sendRecordedAudio() {
    if (!recordedAudio || uploading) return;
    const ok = await uploadAndSend(recordedAudio.file, "audio", { voiceNote: "true" });
    if (ok) discardRecordedAudio();
  }

  function cancelRecording() {
    cancelledRecordRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecorder();
      setRecording(false);
      setRecordSeconds(0);
    }
  }

  return (
    <div
      className={`px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t flex-shrink-0 bg-background ${dragOver ? "border-brand bg-brand-tint" : "border-border"}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      {/* File preview */}
      {pendingFile && (
        <div className="mb-2 p-2 rounded-md border border-border bg-atlas-subtle flex items-start gap-2">
          {pendingFile.type === "image" && (
            <img src={pendingFile.preview} className="w-14 h-14 object-cover rounded" />
          )}
          {pendingFile.type === "video" && (
            <video src={pendingFile.preview} className="w-14 h-14 object-cover rounded" muted />
          )}
          {pendingFile.type === "audio" && (
            <div className="w-14 h-14 rounded bg-atlas-panel flex items-center justify-center">
              <Mic size={20} className="text-ink-2" />
            </div>
          )}
          {pendingFile.type === "document" && (
            <div className="w-14 h-14 rounded bg-atlas-panel flex items-center justify-center">
              <FileText size={20} className="text-ink-2" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <p className="text-[12.5px] font-[600] text-ink truncate">{pendingFile.file.name}</p>
            <p className="text-[10.5px] text-ink-3">
              {(pendingFile.file.size / 1024).toFixed(1)} KB · {pendingFile.type === "image" ? "imagen" : pendingFile.type === "document" ? "archivo" : pendingFile.type}
            </p>
            <input
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Texto para la foto o archivo (opcional)"
              className="input text-[12px] mt-1.5 h-8"
            />
          </div>
          <button onClick={clearPending} className="btn-icon" title="Quitar">
            <X size={13} />
          </button>
        </div>
      )}

      {recordError && (
        <p className="text-[11px] text-rose-500 mb-1.5">{recordError}</p>
      )}

      {recording ? (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2">
          <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse flex-shrink-0" />
          <span className="text-xs font-medium text-ink">Grabando nota de voz</span>
          <span className="font-mono text-xs font-semibold text-rose-600 dark:text-rose-400 ml-auto">
            {formatRecordDuration(recordSeconds)}
          </span>
          <button
            type="button"
            onClick={cancelRecording}
            className="btn-icon !w-11 !h-11 rounded-xl text-ink-2 hover:text-rose-500"
            title="Cancelar audio"
          >
            <Trash2 size={18} />
          </button>
          <Button onClick={stopAndSendRecording} disabled={uploading} className="h-11 px-3.5 rounded-xl" title="Detener y escuchar antes de enviar">
            <Check size={17} />
            <span className="text-xs font-semibold">Listo</span>
          </Button>
        </div>
      ) : recordedAudio ? (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border border-violet-500/40 bg-violet-500/10 p-2.5">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <audio src={recordedAudio.url} controls className="h-10 flex-1 min-w-0" />
            <span className="font-mono text-xs text-ink-2 flex-shrink-0">
              {formatRecordDuration(recordedAudio.seconds)}
            </span>
          </div>
          <div className="flex items-center gap-2 justify-end flex-shrink-0">
            <button
              type="button"
              onClick={discardRecordedAudio}
              disabled={uploading}
              className="btn-icon !w-11 !h-11 rounded-xl text-ink-2 hover:text-rose-500"
              title="Descartar audio"
            >
              <Trash2 size={18} />
            </button>
            <Button onClick={sendRecordedAudio} disabled={uploading} className="h-11 px-4 rounded-xl">
              {uploading ? <Loader2 className="animate-spin" size={18} /> : <Send size={18} />}
              <span className="text-xs font-semibold">Enviar audio</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="relative flex gap-2 items-end">
          {showResourcesMenu && (
            <div className="absolute bottom-14 left-0 z-40 w-[300px] sm:w-[340px] max-h-72 overflow-y-auto rounded-xl border border-border bg-[var(--bg-surface)] shadow-xl p-2 space-y-1">
              <div className="flex items-center justify-between px-2 py-1 border-b border-border/70">
                <span className="text-[11.5px] font-semibold text-ink">Recursos rápidos de promos</span>
                <button
                  type="button"
                  onClick={() => setShowResourcesMenu(false)}
                  className="text-ink-3 hover:text-ink"
                >
                  <X size={14} />
                </button>
              </div>
              {resourcesLoading ? (
                <div className="flex items-center justify-center py-6 text-xs text-ink-3">
                  <Loader2 size={14} className="animate-spin mr-1.5" /> Cargando recursos...
                </div>
              ) : promoResources.length === 0 ? (
                <p className="text-[11.5px] text-ink-3 px-2 py-4 text-center">
                  Todavía no cargaste recursos en tus promos (agregalos en Promos → Recursos de apoyo).
                </p>
              ) : (
                promoResources.map((item) => {
                  const alreadySent = sentResourceIds.includes(item.id);
                  const isSending = sendingResourceId === item.id;
                  return (
                    <button
                      key={`${item.promoId}-${item.id}`}
                      type="button"
                      disabled={Boolean(sendingResourceId)}
                      onClick={() => handleSendPromoResource(item)}
                      className="w-full text-left rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)] transition-colors flex items-center gap-2.5 disabled:opacity-60"
                    >
                      <span className="w-8 h-8 rounded-lg bg-violet-500/15 text-violet-500 flex items-center justify-center flex-shrink-0">
                        {isSending ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : item.type === "video" ? (
                          <Film size={15} />
                        ) : item.type === "document" ? (
                          <FileText size={15} />
                        ) : (
                          <ImageIcon size={15} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-medium text-ink truncate">{item.title}</span>
                          {item.isActivePromo && (
                            <span className="text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 flex-shrink-0">
                              Promo activa
                            </span>
                          )}
                        </div>
                        <p className="text-[10.5px] text-ink-3 truncate">
                          {item.promoName}
                          {alreadySent ? " · ✓ Enviado" : ""}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.txt"
            onChange={onFileInput}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="btn-icon !w-11 !h-11 rounded-xl flex-shrink-0 disabled:opacity-50"
            title="Adjuntar foto, video, audio o documento"
          >
            <Paperclip size={20} />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !showResourcesMenu;
              setShowResourcesMenu(next);
              if (next) loadPromoResources();
            }}
            disabled={uploading}
            className={`btn-icon !w-11 !h-11 rounded-xl flex-shrink-0 disabled:opacity-50 ${
              showResourcesMenu ? "!bg-violet-500/15 !text-violet-500" : ""
            }`}
            title="Enviar recurso de promo (video, foto o guía)"
          >
            <Film size={19} />
          </button>
          {onSuggestReply && (
            <button
              type="button"
              onClick={onSuggestReply}
              disabled={uploading || loadingSuggestions}
              className="btn-icon !w-11 !h-11 rounded-xl flex-shrink-0 disabled:opacity-50 text-brand-text hover:bg-brand-tint"
              title="Sugerir respuesta con IA"
            >
              {loadingSuggestions ? <Loader2 size={18} className="animate-spin" /> : <Sparkles size={19} />}
            </button>
          )}
          <Textarea
            value={newMessage}
            onChange={(e) => setNewMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
              }
            }}
            rows={1}
            className="min-h-[44px] max-h-32 text-[15px] sm:text-[13.5px]"
            placeholder={pendingFile ? "Agregar texto (opcional)..." : "Escribe un mensaje o graba un audio..."}
          />
          {pendingFile ? (
            <Button onClick={sendFile} disabled={uploading} size="icon" className="h-11 w-11 rounded-xl flex-shrink-0">
              {uploading ? <Loader2 className="animate-spin" size={20} /> : <Send size={20} />}
            </Button>
          ) : newMessage.trim() ? (
            <Button onClick={() => sendMessage()} size="icon" className="h-11 w-11 rounded-xl flex-shrink-0">
              <Send size={20} />
            </Button>
          ) : (
            <Button
              type="button"
              onClick={startRecording}
              disabled={uploading}
              size="icon"
              className="h-11 w-11 rounded-xl flex-shrink-0"
              title="Grabar nota de voz"
            >
              {uploading ? <Loader2 className="animate-spin" size={20} /> : <Mic size={20} />}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Location Content Renderer ────────────────────── */

function LocationContent({ msg, contact, deal }: { msg: any; contact?: ConversationContact | null; deal?: ConversationDeal | null }) {
  const [copied, setCopied] = useState(false);
  const mapsUrl = googleMapsUrl(msg.latitude, msg.longitude);
  return (
    <div className="min-w-[210px] py-0.5">
      <div className="flex items-start gap-2">
        <MapPin size={17} className="text-brand-text flex-shrink-0 mt-0.5" />
        <div>
          <p className="text-[13px] font-medium text-ink">{msg.locationName || "Ubicación compartida"}</p>
          {msg.locationAddress && <p className="text-[12px] text-ink-2 mt-0.5 leading-relaxed">{msg.locationAddress}</p>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 mt-2 ml-6">
        {mapsUrl && (
          <a href={mapsUrl} target="_blank" rel="noreferrer"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-text hover:underline">
            Ver en Google Maps <ArrowRight size={12} />
          </a>
        )}
        <button
          type="button"
          onClick={() => {
            const txt = buildDeliveryDispatchText({
              clientName: contact?.name,
              phone: contact?.phone,
              summary: deal?.name,
              value: deal?.value,
              latitude: msg.latitude ?? contact?.latitude,
              longitude: msg.longitude ?? contact?.longitude,
              address: msg.locationAddress ?? contact?.address,
              locationName: msg.locationName ?? contact?.locationName,
              notes: deal?.notes,
            });
            navigator.clipboard?.writeText(txt).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }).catch(() => {});
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background text-[11.5px] font-medium text-ink hover:border-brand"
        >
          {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
          {copied ? "¡Copiado!" : "Copiar para reparto"}
        </button>
      </div>
    </div>
  );
}

/* ── Media Content Renderer ─────────────────────── */

function MediaContent({ msg }: { msg: any }) {
  const url = msg.mediaUrl;
  const type = msg.type;
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!lightboxOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setLightboxOpen(false);
        setZoomed(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen]);

  if (type === "image" || type === "sticker") {
    return (
      <>
        <button
          type="button"
          onClick={() => {
            setZoomed(false);
            setLightboxOpen(true);
          }}
          className="block rounded-md overflow-hidden cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-violet-500"
          title="Ver imagen en grande"
        >
          <img src={url} alt={msg.mediaFilename || "imagen"} className="rounded-md max-w-full max-h-80 object-cover" loading="lazy" />
        </button>
        {lightboxOpen &&
          createPortal(
            <div
              className="fixed inset-0 z-[9999] bg-black/90 flex flex-col"
              role="dialog"
              aria-modal="true"
              onClick={() => {
                setLightboxOpen(false);
                setZoomed(false);
              }}
            >
              <div
                className="flex items-center justify-between gap-2 px-4 py-3 bg-black/60 border-b border-white/10"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="text-xs text-white/80 truncate">{msg.mediaFilename || "Imagen"}</span>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => setZoomed((z) => !z)}
                    className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium inline-flex items-center gap-1"
                    title={zoomed ? "Ajustar a pantalla" : "Ampliar"}
                  >
                    {zoomed ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
                    <span className="hidden sm:inline">{zoomed ? "Ajustar" : "Zoom"}</span>
                  </button>
                  <a
                    href={url}
                    download={msg.mediaFilename || "imagen"}
                    className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium inline-flex items-center gap-1"
                    title="Descargar imagen"
                  >
                    <Download size={14} />
                    <span className="hidden sm:inline">Descargar</span>
                  </a>
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium inline-flex items-center gap-1"
                    title="Abrir en otra pestaña"
                  >
                    <ExternalLink size={14} />
                    <span className="hidden sm:inline">Pestaña</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setLightboxOpen(false);
                      setZoomed(false);
                    }}
                    className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/20 text-white inline-flex items-center justify-center"
                    title="Cerrar (Esc)"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-auto flex items-center justify-center p-4">
                <img
                  src={url}
                  alt={msg.mediaFilename || "imagen"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setZoomed((z) => !z);
                  }}
                  className={
                    zoomed
                      ? "max-w-none cursor-zoom-out rounded"
                      : "max-h-[85vh] max-w-[92vw] object-contain cursor-zoom-in rounded shadow-2xl"
                  }
                />
              </div>
            </div>,
            document.body,
          )}
      </>
    );
  }

  if (type === "video") {
    return (
      <video src={url} controls className="rounded-md max-w-full max-h-80" preload="metadata">
        Tu navegador no soporta video.
      </video>
    );
  }

  if (type === "audio" || type === "voice") {
    return (
      <div className="flex items-center gap-2 py-1">
        <div className="w-9 h-9 rounded-full bg-atlas-panel flex items-center justify-center flex-shrink-0">
          <Mic size={16} style={{ color: "var(--ink-2)" }} />
        </div>
        <audio src={url} controls className="h-9 flex-1" preload="metadata" />
      </div>
    );
  }

  if (type === "document") {
    const sizeKb = msg.mediaSize ? (msg.mediaSize / 1024).toFixed(1) : "?";
    return (
      <a href={url} target="_blank" rel="noopener noreferrer"
        className="flex items-center gap-2.5 p-2.5 rounded-md border bg-atlas-subtle border-border hover:border-brand transition-colors min-w-[200px]">
        <div className="w-9 h-9 rounded-md bg-background flex items-center justify-center flex-shrink-0">
          <FileText size={18} className="text-ink-2" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[12.5px] font-medium text-ink truncate">{msg.mediaFilename || "documento"}</p>
          <p className="text-[10.5px] text-ink-3">{sizeKb} KB</p>
        </div>
        <Download size={14} className="text-ink-3" />
      </a>
    );
  }

  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="text-[12px] underline">
      Descargar archivo
    </a>
  );
}
