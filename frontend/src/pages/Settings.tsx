import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import api from "../services/api";
import { useAuthStore } from "../store/authStore";
import { useTranslation } from "react-i18next";
import { Save, Wifi, WifiOff, Plus, Trash2, Check, TestTube, Eye, EyeOff, Play, Bot, Webhook, Copy, RefreshCw, Power, PowerOff, Send, Bell, ExternalLink, Loader2, Search, Key, Users, Clock, Sparkles, Upload, ShieldCheck, MapPin } from "lucide-react";
function N8n(){
  const[,sw]=useState<any[]>([]);const[i,si]=useState(false);const[r,sr]=useState("");const[e,se]=useState("");
  const[ak,sak]=useState("");const[au,sau]=useState("");const[sc,ssc]=useState(false);
  useEffect(()=>{api.get("/api/n8n/config").then(({data})=>{sak(data.apiKey||"");sau(data.apiUrl||"");se(data.configured?"":"API key no configurada")}).catch(()=>se("n8n no disponible"))},[]);
  async function save(){ssc(true);try{await api.put("/api/n8n/config",{apiKey:ak,apiUrl:au});se("");sak("");ssc(false);api.get("/api/n8n/workflows").then(({data})=>{const l=data?.data||data;sw(Array.isArray(l)?l:[])}).catch(()=>{})}catch(er:any){se(er.response?.data?.error||"Error al guardar");ssc(false)}}
  return(<div className="max-w-2xl">
    <div className="card mb-6">
      <h3 className="text-lg font-semibold mb-2"style={{color:"var(--text-primary)"}}>n8n API Key</h3>
      <input value={ak}onChange={e=>sak(e.target.value)}className="input mb-2"placeholder="eyJhbGciOiJIUzI1NiIs..."type="password"/>
      <input value={au}onChange={e=>sau(e.target.value)}className="input mb-4"placeholder="https://n8n.seiva.com.py"/>
      <button onClick={save}disabled={sc||!ak}className="btn-primary disabled:opacity-50">{sc?"Guardando...":"Guardar"}</button>
      {e?<div className="mt-4 p-4 rounded-lg text-sm"style={{background:"var(--danger-muted)",color:"var(--danger)"}}>{e}</div>:null}
    </div>
    <div className="card">
      <button onClick={async()=>{si(true);try{const{data}=await api.post("/api/n8n/setup",{});sr((data.steps||[]).map((s:any)=>s.step+":ok").join("\n"))}catch(er:any){sr("Error:"+(er.response?.data?.error||er.message))}finally{si(false)}}}disabled={i}className="btn-primary disabled:opacity-50">{i?"Configurando...":"Setup Completo"}</button>
      {r?<pre className="mt-4 p-3 rounded text-xs"style={{background:"var(--bg-muted)",color:"var(--text-primary)"}}>{r}</pre>:null}
    </div>
  </div>);}

function TagsManagement() {
  const [tags, setTags] = useState<any[]>([]);
  const [form, setForm] = useState({ name: "", color: "#3B82F6" });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", color: "" });
  const [saving, setSaving] = useState(false);

  useEffect(() => { fetchTags(); }, []);

  async function fetchTags() {
    try {
      const { data } = await api.get("/api/tags");
      setTags(data);
    } catch {}
  }

  async function handleCreate() {
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      await api.post("/api/tags", { name: form.name.trim(), color: form.color });
      setForm({ name: "", color: "#3B82F6" });
      fetchTags();
    } catch (e: any) { alert(e.response?.data?.error || "Error al crear tag"); }
    finally { setSaving(false); }
  }

  async function handleUpdate(id: string) {
    if (!editForm.name.trim()) return;
    setSaving(true);
    try {
      await api.put(`/api/tags/${id}`, { name: editForm.name.trim(), color: editForm.color });
      setEditingId(null);
      fetchTags();
    } catch (e: any) { alert(e.response?.data?.error || "Error al actualizar tag"); }
    finally { setSaving(false); }
  }

  async function handleDelete(id: string) {
    if (!confirm("Eliminar esta etiqueta? Los contactos que la usan la perderan.")) return;
    try { await api.delete(`/api/tags/${id}`); fetchTags(); } catch {}
  }

  const PRESET_COLORS = ["#3B82F6", "#10B981", "#F59E0B", "#EF4444", "#8B5CF6", "#EC4899", "#06B6D4", "#84CC16"];

  return (
    <div className="max-w-2xl">
      <div className="card mb-6">
        <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text-primary)" }}>Crear Etiqueta</h3>
        <div className="flex gap-3 items-end">
          <div className="flex-1">
            <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Nombre</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" placeholder="ej: lead, VIP, blacklist" onKeyDown={(e) => e.key === "Enter" && handleCreate()} />
          </div>
          <div>
            <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Color</label>
            <div className="flex gap-1.5 items-center">
              {PRESET_COLORS.map((c) => (
                <button key={c} onClick={() => setForm({ ...form, color: c })}
                  className="w-7 h-7 rounded-md border-2 transition-transform hover:scale-110"
                  style={{ background: c, borderColor: form.color === c ? "var(--text-primary)" : "transparent" }} />
              ))}
              <input type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })}
                className="w-7 h-7 rounded cursor-pointer border-0" />
            </div>
          </div>
          <button onClick={handleCreate} disabled={saving || !form.name.trim()} className="btn-primary disabled:opacity-50 whitespace-nowrap">
            <Plus size={16} /> {saving ? "..." : "Crear"}
          </button>
        </div>
      </div>

      <div className="card">
        <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text-primary)" }}>Etiquetas ({tags.length})</h3>
        {tags.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--text-tertiary)" }}>Sin etiquetas. Crea una arriba.</p>
        ) : (
          <div className="space-y-2">
            {tags.map((tag) => (
              <div key={tag.id} className="p-3 rounded-lg flex items-center gap-3" style={{ background: "var(--bg-muted)" }}>
                {editingId === tag.id ? (
                  <>
                    <input type="color" value={editForm.color} onChange={(e) => setEditForm({ ...editForm, color: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0" />
                    <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="input flex-1 text-sm" onKeyDown={(e) => e.key === "Enter" && handleUpdate(tag.id)} autoFocus />
                    <button onClick={() => handleUpdate(tag.id)} disabled={saving} className="btn-secondary text-xs px-2 py-1"><Check size={14} /></button>
                    <button onClick={() => setEditingId(null)} className="btn-secondary text-xs px-2 py-1">Cancelar</button>
                  </>
                ) : (
                  <>
                    <div className="w-4 h-4 rounded-full flex-shrink-0" style={{ background: tag.color }} />
                    <span className="font-medium text-sm flex-1" style={{ color: "var(--text-primary)" }}>{tag.name}</span>
                    <button onClick={() => { setEditingId(tag.id); setEditForm({ name: tag.name, color: tag.color }); }} className="btn-secondary text-xs px-2 py-1">Editar</button>
                    <button onClick={() => handleDelete(tag.id)} className="btn-secondary text-xs px-2 py-1" style={{ color: "var(--danger)" }}><Trash2 size={12} /></button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function Settings() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const [searchParams, setSearchParams] = useSearchParams();
  const validTabs = ["whatsapp", "telegram", "encomiendas", "ai", "bots", "users", "customfields", "webhooks", "tags", "n8n"] as const;
  type SettingsTabId = (typeof validTabs)[number];
  const initialTab = validTabs.includes(searchParams.get("tab") as SettingsTabId)
    ? (searchParams.get("tab") as SettingsTabId)
    : "whatsapp";
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);

  useEffect(() => {
    const paramTab = searchParams.get("tab") as SettingsTabId | null;
    if (paramTab && validTabs.includes(paramTab) && paramTab !== activeTab) {
      setActiveTab(paramTab);
    } else if (!paramTab && activeTab === "users") {
      setActiveTab("whatsapp");
    }
  }, [searchParams]);

  function selectTab(tabId: SettingsTabId) {
    setActiveTab(tabId);
    if (tabId === "whatsapp") {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: tabId }, { replace: true });
    }
  }

  const tabs = [
    { id: "whatsapp" as const, label: t("settings.tabs.whatsapp") },
    ...(user?.role === "ADMIN" ? [{ id: "users" as const, label: "Equipo y Vendedoras" }] : []),
    ...(user?.role === "ADMIN" ? [{ id: "telegram" as const, label: "Telegram" }] : []),
    ...(user?.role === "ADMIN" ? [{ id: "encomiendas" as const, label: "Pruebas Encomiendas" }] : []),
    { id: "ai" as const, label: t("settings.tabs.ai") },
    { id: "bots" as const, label: t("settings.tabs.bots") },
    ...(user?.role === "ADMIN" ? [{ id: "customfields" as const, label: t("settings.tabs.custom_fields") }] : []),
    ...(user?.role === "ADMIN" ? [{ id: "webhooks" as const, label: t("settings.tabs.webhooks") }] : []),
    ...(user?.role === "ADMIN" ? [{ id: "tags" as const, label: t("settings.tabs.tags") || "Etiquetas" }] : []),
    ...(user?.role === "ADMIN" ? [{ id: "n8n" as const, label: "n8n" }] : []),
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>{t("settings.title")}</h1>
          <p>{t("settings.subtitle")}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 mb-6 border-b pb-4" style={{ borderColor: "var(--border-default)" }}>
        {tabs.map((tab) => (
          <button key={tab.id} onClick={() => selectTab(tab.id)}
            className="px-4 py-2 rounded-lg text-sm font-medium transition-colors"
            style={{
              background: activeTab === tab.id ? "var(--accent-muted)" : "transparent",
              color: activeTab === tab.id ? "var(--accent)" : "var(--text-tertiary)",
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "whatsapp" && <WhatsappSettings />}
      {activeTab === "telegram" && user?.role === "ADMIN" && <TelegramSettings />}
      {activeTab === "encomiendas" && user?.role === "ADMIN" && <EncomiendaProofsSettings />}
      {activeTab === "ai" && <AISettings />}
      {activeTab === "bots" && <BotSettings />}
      {activeTab === "users" && user?.role === "ADMIN" && <UserSettings />}
      {activeTab === "customfields" && user?.role === "ADMIN" && <CustomFieldsSettings />}
      {activeTab === "webhooks" && user?.role === "ADMIN" && <WebhookSettings />}
      {activeTab === "tags" && user?.role === "ADMIN" && <TagsManagement />}
      {activeTab === "n8n" && user?.role === "ADMIN" && <N8n />}
    </div>
  );
}
function WhatsappSettings() {
  const [config, setConfig] = useState({ phoneNumberId: "", accessToken: "", verifyToken: "" });
  const [status, setStatus] = useState<any>({ status: "offline", lastPing: null, configured: false });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [connectionResult, setConnectionResult] = useState<{ ok: boolean; message: string; checkedAt: string } | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [signupCode, setSignupCode] = useState("");
  const [signupResult, setSignupResult] = useState<any>(null);
  const [signingUp, setSigningUp] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  // Fase 1/2 del Embedded Signup: primero se analiza el codigo para ver los
  // numeros disponibles, despues se conecta el elegido.
  const [signupToken, setSignupToken] = useState("");
  const [signupWabas, setSignupWabas] = useState<any[]>([]);
  const [signupPhones, setSignupPhones] = useState<any[]>([]);
  const [selectedWabaId, setSelectedWabaId] = useState("");
  const [selectedPhoneId, setSelectedPhoneId] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [signupCfg, setSignupCfg] = useState<{ available: boolean; appId?: string; configId?: string }>({ available: false });
  const [fbLoading, setFbLoading] = useState(false);
  const [metaCapi, setMetaCapi] = useState<{
    configured: boolean;
    source: string;
    wabaId: string;
    datasetId: string;
    testEventCode: string;
    hasCustomToken: boolean;
    usesWhatsappToken: boolean;
    whatsappConfigured: boolean;
    fbLoginAvailable: boolean;
    appId: string | null;
  } | null>(null);
  const [metaCapiForm, setMetaCapiForm] = useState({ wabaId: "", datasetId: "", testEventCode: "", accessToken: "" });
  const [capiConnecting, setCapiConnecting] = useState(false);
  const [capiFbLoading, setCapiFbLoading] = useState(false);
  const [capiTesting, setCapiTesting] = useState(false);
  const [capiSaving, setCapiSaving] = useState(false);
  const [capiNotice, setCapiNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [profiles, setProfiles] = useState<any[]>([]);
  const [activeProfile, setActiveProfile] = useState<any | null>(null);
  const [profileLabel, setProfileLabel] = useState("Pruebas");
  const [profileEnv, setProfileEnv] = useState<"production" | "sandbox">("sandbox");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileActivatingId, setProfileActivatingId] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [showConnectAnother, setShowConnectAnother] = useState(false);
  const [discoveringNumbers, setDiscoveringNumbers] = useState(false);
  const [discoveredNumbers, setDiscoveredNumbers] = useState<any[] | null>(null);
  const [connectingDiscoveredId, setConnectingDiscoveredId] = useState<string | null>(null);
  const [discoverCustomToken, setDiscoverCustomToken] = useState("");
  const [discoverUsedToken, setDiscoverUsedToken] = useState("");

  const [unansweredHours, setUnansweredHours] = useState(18);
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
      finishedAt: string | null;
      lastError: string | null;
    };
    items: Array<{
      conversationId: string;
      contactName: string;
      contactPhone: string;
      lastMessageAt: string;
      preview: string;
    }>;
  } | null>(null);
  const [loadingUnanswered, setLoadingUnanswered] = useState(false);
  const [recoveringUnanswered, setRecoveringUnanswered] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const prevRecoveryRunningRef = useRef(false);

  async function fetchUnanswered(hours = unansweredHours, silent = false) {
    if (!silent) setLoadingUnanswered(true);
    try {
      const { data } = await api.get(`/api/whatsapp/unanswered?hours=${hours}`);
      setUnansweredInfo(data || null);
    } catch {
      if (!silent) setUnansweredInfo(null);
    } finally {
      if (!silent) setLoadingUnanswered(false);
    }
  }

  async function handleRecoverUnanswered() {
    const count = unansweredInfo?.count || 0;
    if (count === 0) return;
    if (
      !window.confirm(
        `¿Hacer que el bot responda ahora a ${count} chat(s) pendiente(s) de las últimas ${unansweredHours}h? Se enviarán de a uno con pausa entre mensajes.`,
      )
    ) {
      return;
    }
    setRecoveringUnanswered(true);
    setRecoveryNotice(null);
    try {
      const { data } = await api.post("/api/whatsapp/recover-unanswered", { hours: unansweredHours });
      if (data?.status) {
        setUnansweredInfo((prev) =>
          prev
            ? { ...prev, status: data.status }
            : { count: data.total || 0, hoursBack: unansweredHours, status: data.status, items: [] },
        );
      }
      if (data?.alreadyRunning) {
        setRecoveryNotice({ ok: true, text: "Ya hay una recuperación en curso." });
      } else if (data?.started) {
        setRecoveryNotice({ ok: true, text: `Iniciada recuperación de ${data.total} chat(s)...` });
      } else {
        setRecoveryNotice({ ok: true, text: "No hay chats pendientes para responder." });
      }
    } catch (e: any) {
      setRecoveryNotice({
        ok: false,
        text: e?.response?.data?.error || "No se pudo iniciar la recuperación de chats.",
      });
    } finally {
      setRecoveringUnanswered(false);
    }
  }

  useEffect(() => { fetchStatus(); fetchMetaCapi(); fetchProfiles(); }, []);

  useEffect(() => {
    fetchUnanswered(unansweredHours);
  }, [unansweredHours]);

  useEffect(() => {
    const isRunning = Boolean(unansweredInfo?.status?.running);
    if (prevRecoveryRunningRef.current && !isRunning && unansweredInfo?.status) {
      const s = unansweredInfo.status;
      setRecoveryNotice({
        ok: s.failed === 0,
        text: `Recuperación finalizada: ${s.replied} respondido(s), ${s.skipped} omitido(s), ${s.failed} fallido(s).`,
      });
      fetchUnanswered(unansweredHours, true);
    }
    prevRecoveryRunningRef.current = isRunning;
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      fetchUnanswered(unansweredHours, true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [unansweredInfo?.status?.running, unansweredHours]);

  async function fetchProfiles() {
    try {
      const { data } = await api.get("/api/whatsapp/profiles");
      const list = Array.isArray(data?.profiles) ? data.profiles : [];
      setProfiles(list);
      setActiveProfile(data?.activeProfile || null);
      if (list.some((p: any) => p.environment === "sandbox") && !list.some((p: any) => p.environment === "production")) {
        setProfileEnv("production");
        setProfileLabel("Produccion");
      }
    } catch {}
  }

  async function handleSaveCurrentProfile() {
    setProfileSaving(true);
    setProfileNotice(null);
    try {
      const { data } = await api.post("/api/whatsapp/profiles/save-current", {
        label: profileLabel.trim() || (profileEnv === "production" ? "Produccion" : "Pruebas"),
        environment: profileEnv,
      });
      setProfiles(data.profiles || []);
      setActiveProfile(data.activeProfile || null);
      setProfileNotice({
        ok: true,
        text: `Perfil "${profileLabel.trim() || (profileEnv === "production" ? "Produccion" : "Pruebas")}" guardado. Ya podes cambiar entre numeros en 1 clic.`,
      });
    } catch (e: any) {
      setProfileNotice({ ok: false, text: e.response?.data?.error || "No se pudo guardar el perfil" });
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleActivateProfile(profile: any) {
    setProfileActivatingId(profile.id);
    setProfileNotice(null);
    try {
      const { data } = await api.post(`/api/whatsapp/profiles/${profile.id}/activate`);
      setProfiles(data.profiles || []);
      setActiveProfile(data.activeProfile || null);
      await Promise.all([fetchStatus(), fetchMetaCapi()]);
      setProfileNotice({
        ok: true,
        text: `Cambiado a "${profile.label}" (${profile.displayPhoneNumber || profile.phoneNumberId}).`,
      });
    } catch (e: any) {
      setProfileNotice({ ok: false, text: e.response?.data?.error || "No se pudo activar el perfil" });
    } finally {
      setProfileActivatingId(null);
    }
  }

  async function handleDeleteProfile(profile: any) {
    if (!confirm(`Quitar el perfil guardado "${profile.label}"?`)) return;
    try {
      const { data } = await api.delete(`/api/whatsapp/profiles/${profile.id}`);
      setProfiles(data.profiles || []);
      setActiveProfile(data.activeProfile || null);
    } catch {}
  }

  async function handleDiscoverNumbers(customToken?: string) {
    setDiscoveringNumbers(true);
    setProfileNotice(null);
    const trimmed = (customToken ?? "").trim();
    try {
      const { data } = await api.post("/api/whatsapp/profiles/discover", {
        accessToken: trimmed || undefined,
      });
      const list = Array.isArray(data?.numbers) ? data.numbers : [];
      setDiscoveredNumbers(list);
      setDiscoverUsedToken(trimmed);
      if (list.length === 0) {
        setProfileNotice({
          ok: false,
          text: "No se encontraron números en ese token. Probá pegando el Access Token de tu número real abajo.",
        });
      } else {
        setProfileNotice({
          ok: true,
          text: `Detectados ${list.length} número${list.length === 1 ? "" : "s"} en tu cuenta de Meta.`,
        });
      }
    } catch (e: any) {
      setProfileNotice({
        ok: false,
        text: e.response?.data?.error || "No se pudieron consultar los números en Meta.",
      });
    } finally {
      setDiscoveringNumbers(false);
    }
  }

  async function handleConnectDiscovered(item: any) {
    setConnectingDiscoveredId(item.phoneNumberId);
    setProfileNotice(null);
    try {
      const env = item.isTestNumber ? "sandbox" : "production";
      const { data } = await api.post("/api/whatsapp/profiles/connect-discovered", {
        phoneNumberId: item.phoneNumberId,
        wabaId: item.wabaId || undefined,
        accessToken: discoverUsedToken || undefined,
        environment: env,
        label: env === "production" ? (item.verifiedName || "Produccion") : "Pruebas",
      });
      setProfiles(data.profiles || []);
      setActiveProfile(data.activeProfile || null);
      setDiscoveredNumbers((curr) =>
        curr ? curr.map((n) => ({ ...n, isActive: n.phoneNumberId === item.phoneNumberId })) : curr,
      );
      await Promise.all([fetchStatus(), fetchMetaCapi()]);
      setProfileNotice({
        ok: true,
        text: `Conectado ${item.displayPhoneNumber || item.phoneNumberId} como ${env === "production" ? "Producción" : "Pruebas"}${data.metaDatasetId ? ` (Dataset ${data.metaDatasetId} vinculado)` : ""}.`,
      });
    } catch (e: any) {
      setProfileNotice({
        ok: false,
        text: e.response?.data?.error || "No se pudo conectar el número seleccionado.",
      });
    } finally {
      setConnectingDiscoveredId(null);
    }
  }

  async function fetchMetaCapi() {
    try {
      const { data } = await api.get("/api/whatsapp/meta-capi/config");
      setMetaCapi(data);
      setMetaCapiForm((cur) => ({
        ...cur,
        wabaId: data.wabaId || "",
        datasetId: data.datasetId || "",
        testEventCode: data.testEventCode || "",
      }));
    } catch {}
  }

  async function handleAutoConnectMetaCapi() {
    setCapiConnecting(true);
    setCapiNotice(null);
    try {
      const { data } = await api.post("/api/whatsapp/meta-capi/connect", {
        wabaId: metaCapiForm.wabaId.trim() || undefined,
      });
      await fetchMetaCapi();
      setCapiNotice({
        ok: true,
        text: `Conectado! Dataset ${data.datasetId} (${data.created ? "creado automaticamente" : "vinculado a tu WABA"}).`,
      });
    } catch (e: any) {
      setCapiNotice({ ok: false, text: e.response?.data?.error || e.message || "No se pudo autodetectar" });
    } finally {
      setCapiConnecting(false);
    }
  }

  async function handleFbLoginMetaCapi() {
    if (!metaCapi?.appId) return;
    setCapiFbLoading(true);
    setCapiNotice(null);
    try {
      await loadFbSdk(metaCapi.appId);
      const w = window as any;
      w.FB.login(
        async (response: any) => {
          const token = response?.authResponse?.accessToken;
          if (!token) {
            setCapiFbLoading(false);
            setCapiNotice({ ok: false, text: "Inicio de sesion con Meta cancelado o sin permisos." });
            return;
          }
          try {
            const { data } = await api.post("/api/whatsapp/meta-capi/connect", { accessToken: token });
            await fetchMetaCapi();
            setCapiNotice({
              ok: true,
              text: `Meta conectado con Facebook! Dataset ${data.datasetId} (${data.created ? "creado automaticamente" : "vinculado"}).`,
            });
          } catch (err: any) {
            setCapiNotice({ ok: false, text: err.response?.data?.error || err.message || "Error conectando con Meta" });
          } finally {
            setCapiFbLoading(false);
          }
        },
        { scope: "whatsapp_business_management,whatsapp_business_messaging,business_management" } as any,
      );
    } catch (e: any) {
      setCapiFbLoading(false);
      setCapiNotice({ ok: false, text: e.message || "No se pudo abrir Facebook Login" });
    }
  }

  async function handleTestMetaCapi() {
    setCapiTesting(true);
    setCapiNotice(null);
    try {
      const { data } = await api.post("/api/whatsapp/meta-capi/test");
      setCapiNotice({
        ok: true,
        text: `Conexion verificada: Dataset ${data.datasetId}${data.datasetName ? ` (${data.datasetName})` : ""} en WABA ${data.wabaId}.`,
      });
    } catch (e: any) {
      setCapiNotice({ ok: false, text: e.response?.data?.error || e.message || "Error verificando Dataset" });
    } finally {
      setCapiTesting(false);
    }
  }

  async function handleSaveMetaCapiManual() {
    setCapiSaving(true);
    setCapiNotice(null);
    try {
      await api.put("/api/whatsapp/meta-capi/config", {
        wabaId: metaCapiForm.wabaId,
        datasetId: metaCapiForm.datasetId,
        testEventCode: metaCapiForm.testEventCode,
        ...(metaCapiForm.accessToken.trim() ? { accessToken: metaCapiForm.accessToken.trim() } : {}),
      });
      setMetaCapiForm((cur) => ({ ...cur, accessToken: "" }));
      await fetchMetaCapi();
      setCapiNotice({ ok: true, text: "Configuracion de Meta Conversiones API guardada." });
    } catch (e: any) {
      setCapiNotice({ ok: false, text: e.response?.data?.error || e.message || "No se pudo guardar" });
    } finally {
      setCapiSaving(false);
    }
  }

  useEffect(() => {
    api.get("/api/whatsapp/signup-config")
      .then(({ data }) => setSignupCfg(data))
      .catch(() => setSignupCfg({ available: false }));
  }, []);

  async function fetchStatus() {
    try {
      const { data } = await api.get("/api/whatsapp/config");
      setStatus({ ...data, configured: data.configured, lastPing: data.lastPing });
      setConfig((current) => ({ ...current, phoneNumberId: data.phoneNumberId || current.phoneNumberId }));
    } catch {}
  }

  async function handleSave() {
    setSaving(true);
    try {
      await api.put("/webhook/config", config);
      setConfig((current) => ({ ...current, accessToken: "", verifyToken: "" }));
      setConnectionResult(null);
      await fetchStatus();
      await fetchProfiles();
    } catch (e: any) {
      alert("No se pudo guardar: " + (e.response?.data?.error || e.message));
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setConnectionResult(null);
    try {
      const { data } = await api.post("/webhook/test");
      await fetchStatus();
      setConnectionResult({
        ok: true,
        message: data?.message || "Token valido. Conexion exitosa con Meta.",
        checkedAt: data?.checkedAt || new Date().toISOString(),
      });
    }
    catch (e: any) {
      const d = e.response?.data;
      const message = d?.metaCode === 190
        ? "Token invalido o vencido. Renova el token de Meta, guardalo y volve a probar."
        : [d?.error, d?.detail].filter(Boolean).join(": ") || "Error de conexion";
      setConnectionResult({ ok: false, message, checkedAt: d?.checkedAt || new Date().toISOString() });
      await fetchStatus();
    }
    finally { setTesting(false); }
  }

  function resetSignupFlow() {
    setSignupToken("");
    setSignupWabas([]);
    setSignupPhones([]);
    setSelectedWabaId("");
    setSelectedPhoneId("");
    setSignupResult(null);
  }

  async function loadPhones(token: string, wabaId: string) {
    const { data } = await api.post("/api/whatsapp/phone-numbers", { accessToken: token, wabaId });
    const phones = data.phones || [];
    setSignupPhones(phones);
    // Preferimos el numero en Coexistence (app + Cloud API), despues el verificado.
    // En Coexistence Meta solo permite un numero por WABA, asi que casi siempre hay una opcion.
    const preferred =
      phones.find((p: any) => p.isOnBizApp && p.platformType === "CLOUD_API") ||
      phones.find((p: any) => p.codeVerificationStatus === "VERIFIED") ||
      phones[0];
    setSelectedPhoneId(preferred?.id || "");
    return phones;
  }

  /** Carga perezosa del Facebook JS SDK (una sola vez). */
  function loadFbSdk(appId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const w = window as any;
      if (w.FB) { w.FB.init({ appId, cookie: true, xfbml: false, version: "v21.0" }); return resolve(); }
      w.fbAsyncInit = () => {
        w.FB.init({ appId, cookie: true, xfbml: false, version: "v21.0" });
        resolve();
      };
      const s = document.createElement("script");
      s.src = "https://connect.facebook.net/es_LA/sdk.js";
      s.async = true;
      s.onerror = () => reject(new Error("No se pudo cargar el SDK de Facebook (bloqueador de anuncios?)"));
      document.body.appendChild(s);
    });
  }

  /** Embedded Signup con un click: FB.login devuelve el code directo, sin pegado manual. */
  async function handleFbSignup() {
    if (!signupCfg.available || !signupCfg.appId || !signupCfg.configId) return;
    setFbLoading(true);
    try {
      await loadFbSdk(signupCfg.appId);
      const w = window as any;
      w.FB.login(
        (response: any) => {
          const code = response?.authResponse?.code;
          setFbLoading(false);
          if (!code) {
            alert("El signup se cancelo o Meta no devolvio el code");
            return;
          }
          setSignupCode(code);
          handleAnalyze(code);
        },
        {
          config_id: signupCfg.configId,
          response_type: "code",
          override_default_response_type: true,
          extras: { featureType: "", sessionInfoVersion: "3" },
        } as any
      );
    } catch (e: any) {
      setFbLoading(false);
      alert(e.message || "Error iniciando el signup de Meta");
    }
  }

  /** Fase 1: canjear el code y listar los numeros disponibles para elegir. */
  async function handleAnalyze(codeOverride?: string) {
    const code = (codeOverride ?? signupCode).trim();
    if (!code) return;
    setAnalyzing(true);
    try {
      resetSignupFlow();
      const ex = await api.post("/api/whatsapp/exchange", { code });
      const token = ex.data.accessToken;
      setSignupToken(token);

      const w = await api.post("/api/whatsapp/wabas", { accessToken: token });
      const wabas = w.data.wabas || [];
      setSignupWabas(wabas);
      if (wabas.length === 0) throw new Error("No se encontraron WABAs para este usuario");

      const wabaId = wabas[0].id;
      setSelectedWabaId(wabaId);
      await loadPhones(token, wabaId);
    } catch (e: any) {
      alert("No se pudo analizar el codigo: " + (e.response?.data?.error || e.message));
      resetSignupFlow();
    } finally {
      setAnalyzing(false);
    }
  }

  /** Fase 2: conectar el numero elegido (reutiliza el token ya canjeado). */
  async function handleConnect() {
    if (!signupToken || !selectedPhoneId) {
      alert("Analiza primero el codigo y elige un numero");
      return;
    }
    setSigningUp(true);
    try {
      const { data } = await api.post("/api/whatsapp/complete-signup", {
        accessToken: signupToken,
        wabaId: selectedWabaId,
        phoneNumberId: selectedPhoneId,
      });
      setSignupResult(data);
      setSignupCode("");
      setSignupToken("");
      setSignupPhones([]);
      fetchStatus();
      fetchMetaCapi();
      fetchProfiles();
      setShowConnectAnother(false);
      const num = data.phoneNumber?.displayPhoneNumber || "";
      alert(data.coexistence
        ? `Conectado en Coexistence! Numero: ${num}\nEl numero sigue activo en la app del celular.`
        : `Conectado! Numero: ${num}`);
    } catch (e: any) {
      alert("Error: " + (e.response?.data?.error || e.message));
    } finally {
      setSigningUp(false);
    }
  }

  async function handleDisconnect() {
    if (!confirm("Desconectar WhatsApp? El bot dejara de responder. Las claves se conservaran para reconectar.")) return;
    setDisconnecting(true);
    try {
      await api.post("/api/whatsapp/disconnect");
      setConnectionResult(null);
      await fetchStatus();
    } finally { setDisconnecting(false); }
  }

  return (
    <div className="max-w-2xl">
      {/* ── Selector 1-clic entre Produccion y Pruebas ──── */}
      <div className="card rounded-2xl mb-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-ink">Perfiles de WhatsApp (Produccion / Pruebas)</h3>
            <p className="text-xs text-ink-3">
              Guarda tu numero de pruebas y tu numero real de produccion para alternar entre ambos en 1 clic sin volver a pegar tokens.
            </p>
          </div>
          {activeProfile && (
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-medium ${
                activeProfile.environment === "production"
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                  : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
              }`}
            >
              {activeProfile.environment === "production" ? "En Produccion" : "Modo Pruebas"}
            </span>
          )}
        </div>

        {activeProfile?.environment === "sandbox" && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            Modo Pruebas activo: mientras probas aqui, el bot no responde automaticamente en el numero de Produccion. Volve a activar Produccion al terminar.
          </div>
        )}

        {profiles.length > 0 && (
          <div className="space-y-2">
            {profiles.map((p) => (
              <div
                key={p.id}
                className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-3 ${
                  p.isActive
                    ? "border-violet-500 bg-violet-500/5"
                    : "border-border bg-[var(--bg-surface)]"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-ink">{p.label}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                        p.environment === "production"
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {p.environment === "production" ? "Produccion" : "Pruebas"}
                    </span>
                    {p.isActive && (
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-violet-600 text-white">
                        ACTIVO
                      </span>
                    )}
                    {p.coexistence && (
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
                        Coexistence
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-[11px] text-ink-3 mt-1 truncate">
                    {p.displayPhoneNumber || `Phone ID: ${p.phoneNumberId}`}
                    {p.verifiedName ? ` · ${p.verifiedName}` : ""}
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  {!p.isActive && (
                    <button
                      type="button"
                      onClick={() => handleActivateProfile(p)}
                      disabled={profileActivatingId === p.id}
                      className="btn-primary rounded-xl text-xs !py-1.5 !px-3 disabled:opacity-50"
                    >
                      {profileActivatingId === p.id ? "Activando..." : "Activar"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteProfile(p)}
                    className="btn-icon !w-8 !h-8 hover:!text-danger"
                    title="Quitar perfil"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {status.configured && (
          <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-ink">Detectar mi número real automáticamente desde Meta</p>
                <p className="text-[11px] text-ink-3">
                  Busca tus números en Meta sin usar el SDK de Facebook (no lo bloquean los adblockers) y conecta Producción en 1 clic.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDiscoverNumbers()}
                disabled={discoveringNumbers}
                className="btn-primary rounded-xl text-xs !py-1.5 !px-3 disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {discoveringNumbers ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                {discoveringNumbers ? "Buscando en Meta..." : "Detectar mis números en Meta (1 clic)"}
              </button>
            </div>

            {discoveredNumbers && discoveredNumbers.length > 0 && (
              <div className="space-y-2">
                {discoveredNumbers.map((item) => (
                  <div
                    key={item.phoneNumberId}
                    className={`rounded-xl border p-2.5 flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-surface)] ${
                      item.isActive ? "border-violet-500" : "border-border"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-ink">
                          {item.displayPhoneNumber || item.phoneNumberId}
                        </span>
                        {item.verifiedName && (
                          <span className="text-xs text-ink-2">· {item.verifiedName}</span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                            item.isTestNumber
                              ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                              : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          }`}
                        >
                          {item.isTestNumber ? "Pruebas" : "Producción"}
                        </span>
                        {item.qualityRating && (
                          <span className="text-[10px] text-ink-3 font-mono">{item.qualityRating}</span>
                        )}
                      </div>
                      <p className="text-[10.5px] font-mono text-ink-3 mt-0.5 truncate">
                        Phone ID: {item.phoneNumberId}
                        {item.wabaId ? ` · WABA: ${item.wabaId}` : ""}
                      </p>
                    </div>
                    {item.isActive ? (
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-violet-600 text-white">
                        Conectado ahora
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleConnectDiscovered(item)}
                        disabled={connectingDiscoveredId === item.phoneNumberId}
                        className="btn-primary rounded-xl text-xs !py-1.5 !px-3 disabled:opacity-50 inline-flex items-center gap-1.5"
                      >
                        {connectingDiscoveredId === item.phoneNumberId && (
                          <Loader2 size={12} className="animate-spin" />
                        )}
                        {connectingDiscoveredId === item.phoneNumberId
                          ? "Conectando..."
                          : item.isTestNumber
                            ? "Conectar como Pruebas"
                            : "Conectar como Producción"}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <details>
              <summary className="text-[11px] text-ink-3 cursor-pointer">
                ¿Tu número real está en otra cuenta o usa otro Access Token?
              </summary>
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <input
                  type="password"
                  value={discoverCustomToken}
                  onChange={(e) => setDiscoverCustomToken(e.target.value)}
                  placeholder="Pegá el Access Token de tu número de Producción..."
                  className="input flex-1 min-w-[200px] rounded-xl text-xs !py-1.5"
                />
                <button
                  type="button"
                  onClick={() => handleDiscoverNumbers(discoverCustomToken)}
                  disabled={discoveringNumbers || !discoverCustomToken.trim()}
                  className="btn-secondary rounded-xl text-xs !py-1.5 !px-3 disabled:opacity-50"
                >
                  Buscar con este token
                </button>
              </div>
            </details>
          </div>
        )}

        {status.configured && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3 space-y-2.5">
            <p className="text-xs font-medium text-ink">
              Guardar numero conectado ahora ({status.displayPhoneNumber || status.phoneNumberId}) como perfil:
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={profileLabel}
                onChange={(e) => setProfileLabel(e.target.value)}
                placeholder="Ej: Pruebas o Produccion Seiva"
                className="input flex-1 min-w-[160px] rounded-xl text-xs !py-1.5"
              />
              <select
                value={profileEnv}
                onChange={(e) => {
                  const env = e.target.value === "production" ? "production" : "sandbox";
                  setProfileEnv(env);
                  if (profileLabel === "Pruebas" || profileLabel === "Produccion") {
                    setProfileLabel(env === "production" ? "Produccion" : "Pruebas");
                  }
                }}
                className="input rounded-xl text-xs !py-1.5"
              >
                <option value="sandbox">Pruebas</option>
                <option value="production">Produccion</option>
              </select>
              <button
                type="button"
                onClick={handleSaveCurrentProfile}
                disabled={profileSaving}
                className="btn-primary rounded-xl text-xs !py-1.5 !px-3 disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <Save size={13} />
                {profileSaving ? "Guardando..." : "Guardar perfil actual"}
              </button>
            </div>
          </div>
        )}

        {profileNotice && (
          <div
            className={`rounded-xl px-3 py-2 text-xs ${
              profileNotice.ok
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
            }`}
          >
            {profileNotice.text}
          </div>
        )}
      </div>

      <div className="card mb-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            {status.status === "online" ? <Wifi size={24} style={{ color: "var(--accent)" }} /> : <WifiOff size={24} style={{ color: "var(--danger)" }} />}
            <div>
              <p className="font-medium" style={{ color: "var(--text-primary)" }}>{status.status === "online" ? "En linea" : "Desconectado"}</p>
              <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>
                {status.displayPhoneNumber
                  ? `${status.displayPhoneNumber}${status.verifiedName ? ` · ${status.verifiedName}` : ""}`
                  : status.phoneNumberId
                    ? `Phone ID: ${status.phoneNumberId}`
                    : "Sin conexion"}
                {status.lastPing && ` · Ultimo ping: ${new Date(status.lastPing).toLocaleString("es")}`}
              </p>
            </div>
          </div>
          <span className={`status-dot ${status.status === "online" ? "status-online" : "status-offline"}`} />
        </div>
        {status.coexistence && (
          <div className="mt-3 p-2.5 rounded-md text-xs" style={{ background: "var(--accent-muted)", color: "var(--accent)" }}>
            <span className="font-medium">Coexistence activo.</span> Este numero corre a la vez en la
            WhatsApp Business App (celular) y en Cloud API. Los mensajes se espejean entre ambos.
            <ul className="mt-1.5 ml-4 list-disc space-y-0.5" style={{ color: "var(--text-tertiary)" }}>
              <li>Throughput fijo de 20 mensajes/segundo</li>
              <li>No habilita el sello azul (Official Business Account)</li>
              <li>Los grupos no se sincronizan, solo chats 1:1</li>
              <li>Meta desconecta el numero si la app esta inactiva ~14 dias</li>
            </ul>
          </div>
        )}
        {status.configured && (
          <div className="flex flex-wrap gap-2 mt-3">
            <button
              onClick={status.status === "online" ? handleDisconnect : handleTest}
              disabled={disconnecting || testing}
              className={`${status.status === "online" ? "btn-ghost text-danger" : "btn-primary"} text-xs flex-1 justify-center`}
            >
              {disconnecting ? "Desconectando..." : testing ? "Reconectando..." : status.status === "online" ? "Desconectar" : "Reconectar con datos guardados"}
            </button>
            <button
              type="button"
              onClick={() => setShowConnectAnother((v) => !v)}
              className="btn-secondary text-xs rounded-xl"
            >
              {showConnectAnother ? "Ocultar conexion nueva" : "+ Conectar otro numero"}
            </button>
          </div>
        )}
      </div>

      {/* ── Recuperación manual de chats sin respuesta del bot ───────── */}
      <div className="card mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
              Chats sin respuesta del bot
            </h3>
            <p className="text-xs mt-0.5" style={{ color: "var(--text-tertiary)" }}>
              Responde de a uno los chats con bot activo que quedaron sin contestar (no toca lista negra ni atención humana).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={unansweredHours}
              onChange={(e) => setUnansweredHours(Number(e.target.value))}
              disabled={Boolean(unansweredInfo?.status?.running)}
              className="input text-xs py-1.5 px-2.5 w-auto"
            >
              <option value={6}>Últimas 6h</option>
              <option value={12}>Últimas 12h</option>
              <option value={18}>Últimas 18h</option>
              <option value={24}>Últimas 24h</option>
            </select>
            <button
              type="button"
              onClick={() => fetchUnanswered(unansweredHours)}
              disabled={loadingUnanswered || Boolean(unansweredInfo?.status?.running)}
              className="btn-secondary text-xs rounded-xl px-2.5 py-1.5"
              title="Actualizar lista"
            >
              <RefreshCw size={13} className={loadingUnanswered ? "animate-spin" : ""} />
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs" style={{ color: "var(--text-secondary)" }}>
            {unansweredInfo?.status?.running ? (
              <span className="font-medium text-amber-500">
                Respondiendo {unansweredInfo.status.processed}/{unansweredInfo.status.total} ({unansweredInfo.status.replied} enviados)...
              </span>
            ) : loadingUnanswered ? (
              <span>Buscando chats pendientes...</span>
            ) : (unansweredInfo?.count || 0) > 0 ? (
              <span className="font-semibold text-amber-500">
                {unansweredInfo?.count} chats pendientes
              </span>
            ) : (
              <span>Sin chats pendientes</span>
            )}
          </div>
          <button
            type="button"
            onClick={handleRecoverUnanswered}
            disabled={
              recoveringUnanswered ||
              loadingUnanswered ||
              (unansweredInfo?.count || 0) === 0 ||
              status.status !== "online" ||
              Boolean(unansweredInfo?.status?.running)
            }
            className="btn-primary text-xs rounded-xl disabled:opacity-50"
          >
            {unansweredInfo?.status?.running
              ? "Respondiendo..."
              : recoveringUnanswered
                ? "Iniciando..."
                : "Responder pendientes con IA"}
          </button>
        </div>

        {status.status !== "online" && (unansweredInfo?.count || 0) > 0 && (
          <p className="mt-2 text-[11px] text-amber-500">
            Reconectá WhatsApp arriba antes de responder los chats pendientes.
          </p>
        )}

        {recoveryNotice && (
          <div
            className={`mt-3 p-2.5 rounded-md text-xs ${
              recoveryNotice.ok
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
            }`}
          >
            {recoveryNotice.text}
          </div>
        )}

        {unansweredInfo && unansweredInfo.items.length > 0 && (
          <div className="mt-3 border-t border-border/60 pt-2.5 space-y-1.5">
            {unansweredInfo.items.slice(0, 5).map((item) => (
              <div key={item.conversationId} className="flex items-center justify-between gap-2 text-[11.5px]">
                <div className="truncate" style={{ color: "var(--text-primary)" }}>
                  <span className="font-medium">{item.contactName}</span>
                  <span className="ml-1.5" style={{ color: "var(--text-tertiary)" }}>
                    {item.preview}
                  </span>
                </div>
                <span className="flex-shrink-0 text-[10.5px]" style={{ color: "var(--text-tertiary)" }}>
                  {new Date(item.lastMessageAt).toLocaleTimeString("es-PY", { hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── OAuth Connect with Meta ──────────────────── */}
      {(!status.configured || showConnectAnother) && (
        <div className="card mb-6">
          <h3 className="text-lg font-semibold mb-2" style={{ color: "var(--text-primary)" }}>Conectar con Meta (Embedded Signup)</h3>
          <p className="text-xs mb-4" style={{ color: "var(--text-tertiary)" }}>
            Recomendado: tu app de Meta debe tener habilitado "Embedded Signup" en WhatsApp &rarr; Configuration. Despues del dialog de Meta, pega el <code>code</code> aqui.
          </p>
          <div className="space-y-3">
            {signupCfg.available && (
              <button onClick={handleFbSignup} disabled={fbLoading || analyzing} className="btn-primary w-full disabled:opacity-50">
                {fbLoading ? "Abriendo Meta..." : "Conectar con Meta (1 click)"}
              </button>
            )}
            {signupCfg.available && (
              <p className="text-[11px] text-center" style={{ color: "var(--text-tertiary)" }}>
                o pega el code manualmente abajo
              </p>
            )}
            <div>
              <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Authorization Code de Meta</label>
              <textarea
                value={signupCode}
                onChange={(e) => setSignupCode(e.target.value)}
                rows={3}
                className="input font-mono text-[12px]"
                placeholder="pega aqui el code que devuelve el dialog de Facebook Login..."
              />
            </div>

            {signupPhones.length === 0 ? (
              <button onClick={() => handleAnalyze()} disabled={!signupCode.trim() || analyzing} className="btn-primary w-full disabled:opacity-50">
                {analyzing ? "Analizando..." : "1. Analizar numeros"}
              </button>
            ) : (
              <>
                <div>
                  <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>WABA</label>
                  <select
                    value={selectedWabaId}
                    onChange={async (e) => { setSelectedWabaId(e.target.value); await loadPhones(signupToken, e.target.value); }}
                    className="input"
                  >
                    {signupWabas.map((w: any) => <option key={w.id} value={w.id}>{w.name || w.id}</option>)}
                  </select>
                </div>

                <div>
                  <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Numero de telefono</label>
                  <div className="space-y-1.5">
                    {signupPhones.map((p: any) => (
                      <label
                        key={p.id}
                        className="flex items-start gap-2.5 p-2.5 rounded-md cursor-pointer border"
                        style={{
                          borderColor: selectedPhoneId === p.id ? "var(--accent)" : "var(--border-default)",
                          background: selectedPhoneId === p.id ? "var(--accent-muted)" : "transparent",
                        }}
                      >
                        <input
                          type="radio"
                          name="signup-phone"
                          checked={selectedPhoneId === p.id}
                          onChange={() => setSelectedPhoneId(p.id)}
                          className="mt-0.5"
                        />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium" style={{ color: "var(--text-primary)" }}>
                            {p.displayPhoneNumber}
                            {p.verifiedName ? ` · ${p.verifiedName}` : ""}
                          </span>
                          <span className="block text-[11px] break-all" style={{ color: "var(--text-tertiary)" }}>
                            {p.codeVerificationStatus}
                            {p.qualityRating ? ` · calidad ${p.qualityRating}` : ""}
                            {p.isOnBizApp && p.platformType === "CLOUD_API" && " · Coexistence"}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>

                <button onClick={handleConnect} disabled={!selectedPhoneId || signingUp} className="btn-primary w-full disabled:opacity-50">
                  {signingUp ? "Conectando..." : "2. Conectar este numero"}
                </button>
                <button onClick={() => { resetSignupFlow(); setSignupCode(""); }} disabled={signingUp} className="btn-ghost w-full text-xs">
                  Empezar de nuevo
                </button>
              </>
            )}

            {signupResult && (
              <div className="p-3 rounded-md text-[12px]" style={{ background: "var(--success-muted)", color: "var(--success)" }}>
                <p className="font-medium">Conectado a {signupResult.waba?.name}</p>
                <p>Numero: {signupResult.phoneNumber?.displayPhoneNumber}</p>
                {signupResult.coexistence && (
                  <p className="mt-1 font-medium">Coexistence activo: el numero sigue en la app del celular.</p>
                )}
                <p>Webhook: {signupResult.webhookUrl}</p>
                {signupResult.webhookSubscribed === false ? (
                  <div className="mt-1.5 p-2 rounded" style={{ background: "var(--warn-chip-bg)", color: "var(--warn-chip-text)" }}>
                    <span className="font-medium">No se pudo suscribir el webhook automaticamente.</span>
                    {signupResult.webhookError && <> ({signupResult.webhookError})</>}
                    <br />Suscribelo a mano en Meta: URL <code>{signupResult.webhookUrl}</code>, evento
                    {" "}<code>messages</code>, verify token el que generaste.
                  </div>
                ) : (
                  <p className="mt-1">Webhook suscrito correctamente.</p>
                )}
              </div>
            )}
          </div>
          <details className="mt-3">
            <summary className="text-[11.5px] cursor-pointer" style={{ color: "var(--text-3)" }}>Setup manual (avanzado)</summary>
            <div className="mt-3 space-y-4">
              <div>
                <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Phone Number ID</label>
                <input value={config.phoneNumberId} onChange={(e) => setConfig({ ...config, phoneNumberId: e.target.value })} className="input" placeholder="Tu Phone Number ID de Meta" />
              </div>
              <div>
                <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Access Token</label>
                <div className="relative">
                  <input type={showToken ? "text" : "password"} value={config.accessToken} onChange={(e) => setConfig({ ...config, accessToken: e.target.value })} className="input pr-10" placeholder="Tu Access Token de Meta" />
                  <button onClick={() => setShowToken(!showToken)} className="absolute right-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-tertiary)" }}>
                    {showToken ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Verify Token</label>
                <input value={config.verifyToken} onChange={(e) => setConfig({ ...config, verifyToken: e.target.value })} className="input" placeholder="Token de verificacion" />
              </div>
              <div className="flex gap-2">
                <button onClick={handleSave} disabled={saving} className="btn-primary disabled:opacity-50"><Save size={16} /> {saving ? "Guardando..." : "Guardar"}</button>
                <button onClick={handleTest} disabled={testing || !config.phoneNumberId} className="btn-secondary disabled:opacity-50"><TestTube size={16} /> {testing ? "Probando..." : "Probar token"}</button>
              </div>
              <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>La prueba usa el token guardado. Si pegaste uno nuevo, primero presiona Guardar.</p>
            </div>
          </details>
        </div>
      )}

      {status.configured && (
        <div className="card">
          <h3 className="text-lg font-semibold mb-2" style={{ color: "var(--text-primary)" }}>Configuracion activa</h3>
          <div className="space-y-2 text-sm">
            {status.displayPhoneNumber && (
              <div className="flex justify-between py-1.5">
                <span style={{ color: "var(--text-secondary)" }}>Numero</span>
                <span style={{ color: "var(--text-primary)" }}>
                  {status.displayPhoneNumber}{status.verifiedName ? ` · ${status.verifiedName}` : ""}
                </span>
              </div>
            )}
            <div className="flex justify-between py-1.5">
              <span style={{ color: "var(--text-secondary)" }}>Phone Number ID</span>
              <code style={{ background: "var(--bg-muted)", padding: "2px 6px", borderRadius: 4 }}>{status.phoneNumberId}</code>
            </div>
            <div className="flex justify-between py-1.5">
              <span style={{ color: "var(--text-secondary)" }}>Webhook URL</span>
              <code style={{ background: "var(--bg-muted)", padding: "2px 6px", borderRadius: 4, fontSize: 11 }}>{status.webhookUrl}</code>
            </div>
            <div className="flex justify-between py-1.5">
              <span style={{ color: "var(--text-secondary)" }}>Coexistence</span>
              {status.coexistence ? (
                <span className="text-xs font-medium" style={{ color: "var(--accent)" }}>Activo (app + Cloud API)</span>
              ) : (
                <span className="text-xs" style={{ color: "var(--text-tertiary)" }}>No</span>
              )}
            </div>
            <div className="flex justify-between items-center py-1.5">
              <span style={{ color: "var(--text-secondary)" }}>Ultimo estado guardado</span>
              <span className="flex items-center gap-2" style={{ color: status.status === "online" ? "var(--success)" : "var(--danger)" }}>
                <span className={`status-dot ${status.status === "online" ? "status-online" : "status-offline"}`} />
                {status.status === "online" ? "En linea" : "Sin conexion"}
              </span>
            </div>
            {status.lastPing && (
              <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>
                Ultima validacion exitosa: {new Date(status.lastPing).toLocaleString("es-PY")}
              </p>
            )}
          </div>
          <button onClick={handleTest} disabled={testing} className="btn-secondary w-full justify-center mt-4">
            <TestTube size={14} /> {testing ? "Consultando a Meta..." : "Verificar token ahora"}
          </button>
          {connectionResult && (
            <div className="mt-3 p-3 rounded-md text-sm" style={{ background: connectionResult.ok ? "var(--success-muted)" : "var(--danger-muted)", color: connectionResult.ok ? "var(--success)" : "var(--danger)" }} role="status">
              <p className="font-medium">{connectionResult.message}</p>
              <p className="mt-1 text-xs">Comprobado: {new Date(connectionResult.checkedAt).toLocaleString("es-PY")}</p>
            </div>
          )}
          <details className="mt-4 pt-4" style={{ borderTop: "1px solid var(--border-default)" }}>
            <summary className="text-sm cursor-pointer" style={{ color: "var(--text-secondary)" }}>Actualizar claves guardadas</summary>
            <div className="mt-3 space-y-3">
              <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Las claves anteriores se conservan cifradas. Deja un token vacio para mantener el actual; completalo solo si queres reemplazarlo.</p>
              <div>
                <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Phone Number ID</label>
                <input value={config.phoneNumberId} onChange={(e) => setConfig({ ...config, phoneNumberId: e.target.value })} className="input" />
              </div>
              <div>
                <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Nuevo Access Token (opcional)</label>
                <div className="relative">
                  <input type={showToken ? "text" : "password"} value={config.accessToken} onChange={(e) => setConfig({ ...config, accessToken: e.target.value })} className="input pr-10" placeholder="••••••••  Token actual conservado" autoComplete="new-password" />
                  <button onClick={() => setShowToken(!showToken)} className="absolute right-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-tertiary)" }} aria-label="Mostrar u ocultar token">
                    {showToken ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Nuevo Verify Token (opcional)</label>
                <input type="password" value={config.verifyToken} onChange={(e) => setConfig({ ...config, verifyToken: e.target.value })} className="input" placeholder="••••••••  Token actual conservado" autoComplete="new-password" />
              </div>
              <button onClick={handleSave} disabled={saving || !config.phoneNumberId} className="btn-primary w-full justify-center disabled:opacity-50">
                <Save size={16} /> {saving ? "Guardando..." : "Guardar cambios"}
              </button>
            </div>
          </details>
        </div>
      )}

      {/* ── Meta Conversions API (WhatsApp CTWA) ────────── */}
      <div className="card mt-6">
        <div className="flex items-center justify-between mb-2">
          <div>
            <h3 className="text-lg font-semibold" style={{ color: "var(--text-primary)" }}>
              Meta Conversiones API (WhatsApp CTWA)
            </h3>
            <p className="text-xs mt-0.5" style={{ color: "var(--text-tertiary)" }}>
              Detecta tu WABA y Dataset de WhatsApp para enviar automaticamente ventas ganadas (Purchase) y perdidas (OrderCanceled) a Meta Ads sin tocar Dokploy.
            </p>
          </div>
          <span
            className="text-[11px] px-2.5 py-1 rounded-full font-medium flex-shrink-0"
            style={{
              background: metaCapi?.configured ? "var(--success-muted)" : "var(--bg-hover)",
              color: metaCapi?.configured ? "var(--success)" : "var(--text-tertiary)",
            }}
          >
            {metaCapi?.configured ? "Conectado" : "Sin configurar"}
          </span>
        </div>

        {metaCapi?.configured && (
          <div className="space-y-1.5 text-sm my-3 p-3 rounded-md" style={{ background: "var(--bg-muted)" }}>
            {metaCapi.wabaId && (
              <div className="flex justify-between">
                <span style={{ color: "var(--text-secondary)" }}>WABA ID</span>
                <code style={{ fontSize: 12 }}>{metaCapi.wabaId}</code>
              </div>
            )}
            <div className="flex justify-between">
              <span style={{ color: "var(--text-secondary)" }}>Dataset ID</span>
              <code style={{ fontSize: 12 }}>{metaCapi.datasetId}</code>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--text-secondary)" }}>Autenticacion</span>
              <span className="text-xs" style={{ color: "var(--text-primary)" }}>
                {metaCapi.hasCustomToken
                  ? "Token Meta OAuth guardado"
                  : metaCapi.usesWhatsappToken
                    ? "Token de WhatsApp conectado"
                    : "Variables de entorno"}
              </span>
            </div>
            {metaCapi.testEventCode && (
              <div className="flex justify-between">
                <span style={{ color: "var(--text-secondary)" }}>Test Event Code</span>
                <code style={{ fontSize: 12 }}>{metaCapi.testEventCode}</code>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-2 mt-3">
          {metaCapi?.fbLoginAvailable && (
            <button
              onClick={handleFbLoginMetaCapi}
              disabled={capiFbLoading || capiConnecting}
              className="btn-primary text-xs disabled:opacity-50"
            >
              {capiFbLoading ? "Conectando con Meta..." : "Conectar con Meta (Facebook)"}
            </button>
          )}
          <button
            onClick={handleAutoConnectMetaCapi}
            disabled={capiConnecting || capiFbLoading || !status.configured}
            className={`${metaCapi?.fbLoginAvailable ? "btn-secondary" : "btn-primary"} text-xs disabled:opacity-50`}
          >
            <RefreshCw size={14} /> {capiConnecting ? "Autodetectando..." : "Autodetectar desde mi WhatsApp (1 clic)"}
          </button>
          {metaCapi?.configured && (
            <button
              onClick={handleTestMetaCapi}
              disabled={capiTesting}
              className="btn-secondary text-xs disabled:opacity-50"
            >
              <TestTube size={14} /> {capiTesting ? "Probando..." : "Probar conexion"}
            </button>
          )}
        </div>

        {!status.configured && (
          <p className="text-xs mt-2" style={{ color: "var(--text-tertiary)" }}>
            Conecta primero tu numero de WhatsApp arriba para poder autodetectar tu Dataset.
          </p>
        )}

        {capiNotice && (
          <div
            className="mt-3 p-3 rounded-md text-xs"
            style={{
              background: capiNotice.ok ? "var(--success-muted)" : "var(--danger-muted)",
              color: capiNotice.ok ? "var(--success)" : "var(--danger)",
            }}
            role="status"
          >
            {capiNotice.text}
          </div>
        )}

        <details className="mt-4 pt-3" style={{ borderTop: "1px solid var(--border-default)" }}>
          <summary className="text-xs cursor-pointer" style={{ color: "var(--text-secondary)" }}>
            Opciones avanzadas / Codigo de prueba (Test Events)
          </summary>
          <div className="mt-3 space-y-3">
            <div>
              <label className="block text-xs mb-1" style={{ color: "var(--text-secondary)" }}>WABA ID</label>
              <input
                value={metaCapiForm.wabaId}
                onChange={(e) => setMetaCapiForm((p) => ({ ...p, wabaId: e.target.value }))}
                className="input text-sm"
                placeholder="Ej: 103172896143334"
              />
            </div>
            <div>
              <label className="block text-xs mb-1" style={{ color: "var(--text-secondary)" }}>Dataset ID</label>
              <input
                value={metaCapiForm.datasetId}
                onChange={(e) => setMetaCapiForm((p) => ({ ...p, datasetId: e.target.value }))}
                className="input text-sm"
                placeholder="Se completa solo con Autodetectar o pega tu Dataset ID"
              />
            </div>
            <div>
              <label className="block text-xs mb-1" style={{ color: "var(--text-secondary)" }}>
                Test Event Code (opcional, para ver eventos en Administrador de Eventos → Probar eventos)
              </label>
              <input
                value={metaCapiForm.testEventCode}
                onChange={(e) => setMetaCapiForm((p) => ({ ...p, testEventCode: e.target.value }))}
                className="input text-sm"
                placeholder="Ej: TEST12345 (dejar vacio en produccion real)"
              />
            </div>
            <div>
              <label className="block text-xs mb-1" style={{ color: "var(--text-secondary)" }}>
                Token personalizado (opcional — por defecto usa tu token de WhatsApp)
              </label>
              <input
                type="password"
                value={metaCapiForm.accessToken}
                onChange={(e) => setMetaCapiForm((p) => ({ ...p, accessToken: e.target.value }))}
                className="input text-sm"
                placeholder="Dejar vacio para usar el token conectado"
                autoComplete="new-password"
              />
            </div>
            <button onClick={handleSaveMetaCapiManual} disabled={capiSaving} className="btn-secondary text-xs disabled:opacity-50">
              <Save size={14} /> {capiSaving ? "Guardando..." : "Guardar cambios"}
            </button>
          </div>
        </details>
      </div>
    </div>
  );
}
function AISettings() {
  const { user } = useAuthStore();
  const isAdmin = user?.role === "ADMIN";
  const [configs, setConfigs] = useState<any[]>([]);
  const [form, setForm] = useState({ name: "", provider: "openrouter", apiKey: "", model: "", endpoint: "https://openrouter.ai/api/v1" });
  const [editingId, setEditingId] = useState(null);
  const [testMsg, setTestMsg] = useState("");
  const [testResult, setTestResult] = useState("");
  const [testConfigId, setTestConfigId] = useState("");
  const [testLoading, setTestLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [handoffSettings, setHandoffSettings] = useState({
    autoResumeEnabled: true,
    inactivityHours: 4,
    promoResumeHours: 2,
    humanOpenHour: 8,
    humanCloseHour: 19,
    botReplyDelaySeconds: 30,
    transferPaymentInfo: "",
    vacationEnabled: false,
    vacationStartDate: "",
    vacationReturnDate: "",
    vacationReason: "",
  });
  const [handoffLoading, setHandoffLoading] = useState(true);
  const [handoffSaving, setHandoffSaving] = useState(false);
  const [handoffNotice, setHandoffNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [groupedCitiesText, setGroupedCitiesText] = useState("Ypané, Areguá, Itauguá");
  const [groupedDefaultDay, setGroupedDefaultDay] = useState("sábados");
  const [confirmCitiesText, setConfirmCitiesText] = useState("Limpio");
  const [zonesSaving, setZonesSaving] = useState(false);
  const [zonesNotice, setZonesNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [dispatchCutoffTime, setDispatchCutoffTime] = useState("13:00");
  const [dispatchCfgSaving, setDispatchCfgSaving] = useState(false);
  const [dispatchCfgNotice, setDispatchCfgNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [autoWinConfig, setAutoWinConfig] = useState({ enabled: true, delayHours: 24, skipSundays: true });
  const [autoWinSaving, setAutoWinSaving] = useState(false);
  const [autoWinNotice, setAutoWinNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [waInfo, setWaInfo] = useState<{ status?: string; displayPhoneNumber?: string; verifiedName?: string; phoneNumberId?: string } | null>(null);
  const [orgBots, setOrgBots] = useState<Array<{ id: string; name: string; isActive: boolean; isDefault?: boolean; flowSteps?: Array<{ stepType: string; config?: any }> }>>([]);
  const [copyKeyFromId, setCopyKeyFromId] = useState("");
  const [copyingKeyId, setCopyingKeyId] = useState<string | null>(null);

  useEffect(() => {
    fetchConfigs();
    fetchHandoffSettings();
    fetchDeliveryZones();
    fetchDispatchCutoff();
    fetchOrderAutoWin();
    Promise.all([
      api.get("/api/whatsapp/config").then(({ data }: any) => data || null).catch(() => null),
      api.get("/api/whatsapp/profiles").then(({ data }: any) => (Array.isArray(data?.profiles) ? data.profiles : [])).catch(() => []),
    ]).then(([cfg, profiles]) => {
      const activeProfile = profiles.find((p: any) => p.isActive) || profiles[0] || null;
      if (cfg || activeProfile) {
        setWaInfo({
          status: cfg?.status || (activeProfile ? "online" : undefined),
          displayPhoneNumber: cfg?.displayPhoneNumber || activeProfile?.displayPhoneNumber || undefined,
          verifiedName: cfg?.verifiedName || activeProfile?.verifiedName || activeProfile?.label || undefined,
          phoneNumberId: cfg?.phoneNumberId || activeProfile?.phoneNumberId || undefined,
        });
      }
    });
    api.get("/api/bots").then(({ data }: any) => setOrgBots(Array.isArray(data?.bots) ? data.bots : Array.isArray(data) ? data : [])).catch(() => {});
  }, []);

  async function fetchDispatchCutoff() {
    try {
      const { data }: any = await api.get("/api/dispatch/status");
      const cfg = data?.config;
      if (cfg?.cutoffTime) setDispatchCutoffTime(cfg.cutoffTime);
    } catch {}
  }

  async function handleSaveDispatchCutoff() {
    setDispatchCfgSaving(true);
    setDispatchCfgNotice(null);
    try {
      const { data }: any = await api.put("/api/dispatch/config", {
        cutoffTime: dispatchCutoffTime,
        autoTransitMinutes: 0,
      });
      if (data?.cutoffTime) setDispatchCutoffTime(data.cutoffTime);
      setDispatchCfgNotice({
        ok: true,
        text: `Horario de cierre de despacho guardado (${data?.cutoffTime || dispatchCutoffTime} hs). Ya aplica al bot y a Pedidos Confirmados.`,
      });
    } catch (e: any) {
      setDispatchCfgNotice({ ok: false, text: "Error: " + (e.response?.data?.error || e.message) });
    } finally {
      setDispatchCfgSaving(false);
    }
  }

  async function fetchOrderAutoWin() {
    try {
      const { data }: any = await api.get("/api/ai/order-auto-win");
      if (data?.config) setAutoWinConfig(data.config);
    } catch {}
  }

  async function handleSaveOrderAutoWin() {
    setAutoWinSaving(true);
    setAutoWinNotice(null);
    try {
      const { data }: any = await api.put("/api/ai/order-auto-win", autoWinConfig);
      if (data?.config) setAutoWinConfig(data.config);
      setAutoWinNotice({ ok: true, text: "Auto-cierre de ventas guardado." });
    } catch (e: any) {
      setAutoWinNotice({ ok: false, text: "Error: " + (e.response?.data?.error || e.message) });
    } finally {
      setAutoWinSaving(false);
    }
  }

  async function fetchDeliveryZones() {
    try {
      const { data }: any = await api.get("/api/ai/delivery-zones");
      const z = data?.zones;
      if (z) {
        if (Array.isArray(z.groupedCities)) setGroupedCitiesText(z.groupedCities.join(", "));
        if (typeof z.groupedDefaultDay === "string" && z.groupedDefaultDay) setGroupedDefaultDay(z.groupedDefaultDay);
        if (Array.isArray(z.confirmCities)) setConfirmCitiesText(z.confirmCities.join(", "));
      }
    } catch {}
  }

  async function handleSaveDeliveryZones() {
    setZonesSaving(true);
    setZonesNotice(null);
    try {
      const { data }: any = await api.put("/api/ai/delivery-zones", {
        groupedCities: groupedCitiesText,
        groupedDefaultDay,
        confirmCities: confirmCitiesText,
      });
      const z = data?.zones;
      if (z) {
        setGroupedCitiesText((z.groupedCities || []).join(", "));
        setGroupedDefaultDay(z.groupedDefaultDay || "sábados");
        setConfirmCitiesText((z.confirmCities || []).join(", "));
      }
      setZonesNotice({ ok: true, text: "Zonas de delivery guardadas y activas al instante en el bot y planilla." });
    } catch (e: any) {
      setZonesNotice({ ok: false, text: "Error: " + (e.response?.data?.error || e.message) });
    } finally {
      setZonesSaving(false);
    }
  }

  async function fetchHandoffSettings() {
    setHandoffLoading(true);
    try {
      const { data }: any = await api.get("/api/ai/handoff-settings");
      if (data?.settings) {
        setHandoffSettings({
          botReplyDelaySeconds: 30,
          transferPaymentInfo: "",
          vacationEnabled: false,
          vacationStartDate: "",
          vacationReturnDate: "",
          vacationReason: "",
          ...data.settings,
        });
      }
    } catch {}
    finally { setHandoffLoading(false); }
  }

  async function handleSaveHandoffSettings() {
    setHandoffSaving(true);
    setHandoffNotice(null);
    try {
      const { data }: any = await api.put("/api/ai/handoff-settings", handoffSettings);
      if (data?.settings) {
        setHandoffSettings({
          botReplyDelaySeconds: 30,
          transferPaymentInfo: "",
          vacationEnabled: false,
          vacationStartDate: "",
          vacationReturnDate: "",
          vacationReason: "",
          ...data.settings,
        });
      }
      setHandoffNotice({ ok: true, text: "Ajustes guardados: se aplican al instante sin reiniciar el servidor." });
    } catch (e: any) {
      setHandoffNotice({ ok: false, text: "Error: " + (e.response?.data?.error || e.message) });
    } finally {
      setHandoffSaving(false);
    }
  }

  async function fetchConfigs() {
    try {
      const { data }: any = await api.get("/api/ai");
      const list = data.configs || [];
      setConfigs(list);
      // Preseleccionar la config default en el panel de prueba
      if (!testConfigId) {
        const def = list.find((c: any) => c.isDefault) || list[0];
        if (def) setTestConfigId(def.id);
      }
    } catch {}
  }

  const [showNewForm, setShowNewForm] = useState(false);
  const [testingCardId, setTestingCardId] = useState<string | null>(null);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [cardTestStatus, setCardTestStatus] = useState<Record<string, { ok: boolean; ms: number; text: string }>>({});

  async function handleSave() {
    setSaving(true);
    setFeedback(null);
    try {
      const payload: any = { ...form };
      if (copyKeyFromId) {
        payload.copyKeyFromId = copyKeyFromId;
        delete payload.apiKey;
      } else if (editingId && !payload.apiKey.trim()) {
        delete payload.apiKey;
      }
      if (editingId) {
        await api.put(`/api/ai/${editingId}`, payload);
      } else {
        await api.post("/api/ai", payload);
      }
      setForm({ name: "", provider: "openrouter", apiKey: "", model: "", endpoint: "https://openrouter.ai/api/v1" });
      setCopyKeyFromId("");
      setEditingId(null);
      setShowNewForm(false);
      setFeedback({ ok: true, text: "✓ Configuración guardada." });
      fetchConfigs();
    } catch (e: any) {
      setFeedback({ ok: false, text: "Error: " + (e.response?.data?.error || e.message) });
    }
    finally { setSaving(false); }
  }

  async function handleCopyKeyFrom(targetConfig: any, sourceConfig: any) {
    setCopyingKeyId(targetConfig.id);
    setFeedback(null);
    try {
      await api.put(`/api/ai/${targetConfig.id}`, { copyKeyFromId: sourceConfig.id });
      await fetchConfigs();
      setFeedback({ ok: true, text: `✓ API Key copiada desde "${sourceConfig.name}" a "${targetConfig.name}". Probando conexión...` });
      await testSingleConfig(targetConfig);
    } catch (e: any) {
      setFeedback({ ok: false, text: "No se pudo copiar la API Key: " + (e.response?.data?.error || e.message) });
    } finally {
      setCopyingKeyId(null);
    }
  }

  async function handleEdit(c: any) {
    setForm({ name: c.name, provider: c.provider, apiKey: c.apiKey || "", model: c.model, endpoint: c.endpoint || "" });
    setCopyKeyFromId("");
    setEditingId(c.id);
    setShowNewForm(true);
    setFeedback(null);
  }

  async function handleDelete(id: string) {
    if (!confirm("¿Eliminar esta configuración de IA?")) return;
    try { await api.delete(`/api/ai/${id}`); fetchConfigs(); } catch {}
  }

  async function handleToggleActive(c: any) {
    if (c.isDefault && c.isActive) {
      setFeedback({ ok: false, text: "Primero elegí otro modelo como default antes de pausar el actual." });
      return;
    }
    try {
      await api.put(`/api/ai/${c.id}`, { isActive: !c.isActive });
      setFeedback({ ok: true, text: !c.isActive ? `✓ "${c.name}" activado.` : `"${c.name}" pausado.` });
      fetchConfigs();
    } catch (e: any) {
      setFeedback({ ok: false, text: "Error: " + (e.response?.data?.error || e.message) });
    }
  }

  async function testSingleConfig(c: any): Promise<boolean> {
    setTestingCardId(c.id);
    const started = performance.now();
    try {
      const { data }: any = await api.post("/api/ai/test-generate", {
        configId: c.id,
        messages: [{ role: "user", content: "Respondé únicamente OK" }],
        maxTokens: 20,
      });
      const ms = Math.round(performance.now() - started);
      const reply = String(data?.response || "").trim();
      if (!reply) {
        setCardTestStatus((prev) => ({ ...prev, [c.id]: { ok: false, ms, text: "Respondió vacío" } }));
        return false;
      }
      setCardTestStatus((prev) => ({
        ...prev,
        [c.id]: { ok: true, ms, text: reply.slice(0, 60) },
      }));
      return true;
    } catch (e: any) {
      const ms = Math.round(performance.now() - started);
      setCardTestStatus((prev) => ({
        ...prev,
        [c.id]: { ok: false, ms, text: e.response?.data?.error || e.message || "Error de conexión" },
      }));
      return false;
    } finally {
      setTestingCardId(null);
    }
  }

  async function handleSetDefault(id: string, name?: string) {
    setPromotingId(id);
    setFeedback(null);
    try {
      await api.put(`/api/ai/${id}/default`);
      setTestConfigId(id);
      setFeedback({ ok: true, text: `✓ "${name || "Modelo"}" ahora es el modelo por defecto del CRM.` });
      await fetchConfigs();
    } catch (e: any) {
      setFeedback({ ok: false, text: "Error al cambiar default: " + (e.response?.data?.error || e.message) });
    } finally {
      setPromotingId(null);
    }
  }

  async function handleTestAndSetDefault(c: any) {
    setPromotingId(c.id);
    setFeedback(null);
    const ok = await testSingleConfig(c);
    if (!ok) {
      setPromotingId(null);
      setFeedback({ ok: false, text: `No se cambió el default porque "${c.name}" falló la prueba. Revisá el error en la tarjeta.` });
      return;
    }
    await handleSetDefault(c.id, c.name);
  }

  async function handleTest() {
    if (!testConfigId || !testMsg) return;
    setTestLoading(true);
    try {
      const { data }: any = await api.post("/api/ai/test-generate", { configId: testConfigId, messages: [{ role: "user", content: testMsg }] });
      setTestResult(data.response || "Sin respuesta");
    } catch (e: any) { setTestResult("Error: " + (e.response?.data?.error || e.message)); }
    finally { setTestLoading(false); }
  }

  const providers = [
    { value: "openrouter", label: "OpenRouter" },
    { value: "opencode", label: "OpenCode Zen" },
    { value: "deepseek", label: "DeepSeek" },
    { value: "custom", label: "Custom Endpoint" },
  ];

  const modelSuggestions: Record<string, string[]> = {
    openrouter: [
      "deepseek/deepseek-v4.1-flash-1214",
      "deepseek/deepseek-v4.1-flash-1017",
      "deepseek/deepseek-v4.1-flash",
      "xiaomi/mimo-v2.6-flash",
      "deepseek/deepseek-v3.2",
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash",
    ],
    opencode: ["mimo-v2.6-flash", "mimo-v2.6-flash-free", "deepseek-v4-flash", "qwen3-coder-480b", "llama-3.1-70b"],
    deepseek: ["deepseek-chat", "deepseek-reasoner"],
    custom: ["mimo-v2.6-flash", "mimo-v2.6-flash-free", "deepseek-v4-flash", "llama-3.1-70b", "gemini-2.0-flash"],
  };

  const endpointSuggestions: Record<string, string> = {
    openrouter: "https://openrouter.ai/api/v1",
    opencode: "https://api.opencode.ai/v1",
    deepseek: "https://api.deepseek.com/v1",
    custom: "",
  };

  const defaultConfig = configs.find((c) => c.isDefault) || null;
  const sortedConfigs = [...configs].sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    return String(a.name || "").localeCompare(String(b.name || ""), "es");
  });

  return (
    <div className="max-w-2xl">
      {/* Modelos de IA del CRM (arriba de todo, con estado y prueba en 1 clic) */}
      <div className="card mb-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
              <Bot size={18} className="text-emerald-500" />
              Modelos de IA del CRM
            </h3>
            <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>
              La IA marcada como <b>Default</b> responde los chats (recomendado: <code>deepseek/deepseek-v4.1-flash-1214</code>). Cualquier otra IA <b>Activa</b> (ej. MiMo) funciona automáticamente como respaldo si la principal falla.
            </p>
            {(() => {
              const waLabel = waInfo?.displayPhoneNumber
                ? `${waInfo.displayPhoneNumber}${waInfo.verifiedName ? ` · ${waInfo.verifiedName}` : ""}`
                : waInfo?.phoneNumberId || "";
              const isOnline = waInfo?.status === "online";
              return (
                <div className="mt-2 inline-flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-1 rounded-full border border-border" style={{ background: "var(--bg-muted)", color: "var(--text-primary)" }}>
                  <span className={`w-1.5 h-1.5 rounded-full ${isOnline ? "bg-emerald-500" : "bg-amber-500"}`} />
                  {waLabel ? `WhatsApp activo: ${waLabel}` : "WhatsApp sin número conectado"}
                </div>
              );
            })()}
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                if (showNewForm && !editingId) {
                  setShowNewForm(false);
                } else {
                  setEditingId(null);
                  setForm({ name: "", provider: "openrouter", apiKey: "", model: "", endpoint: "https://openrouter.ai/api/v1" });
                  setShowNewForm(true);
                }
              }}
              className="btn-primary rounded-xl text-xs px-3 py-2 inline-flex items-center gap-1.5"
            >
              <Plus size={14} />
              {showNewForm && !editingId ? "Cerrar formulario" : "Nuevo modelo"}
            </button>
          )}
        </div>

        {/* Aviso solo si todavía no hay un modelo Principal */}
        {!defaultConfig && sortedConfigs.length > 0 && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
            Ningún modelo está marcado como <b>Principal</b> todavía. Tocá <b>Usar como Principal</b> en el que quieras activar.
          </div>
        )}

        {feedback && (
          <div
            className={`rounded-xl px-3 py-2 text-xs font-medium ${
              feedback.ok
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Formulario colapsable para crear o editar un modelo */}
        {isAdmin && showNewForm && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3" style={{ background: "var(--bg-muted)" }}>
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
                {editingId ? "Editar modelo de IA" : "Agregar nuevo modelo de IA"}
              </h4>
              <button
                type="button"
                onClick={() => { setShowNewForm(false); setEditingId(null); }}
                className="text-xs underline"
                style={{ color: "var(--text-tertiary)" }}
              >
                Cancelar
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: "var(--text-secondary)" }}>Nombre visible</label>
                <input value={form.name} autoComplete="off" onChange={(e) => setForm({ ...form, name: e.target.value })} className="input text-sm" placeholder="ej: OpenRouter DeepSeek Flash" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: "var(--text-secondary)" }}>Proveedor</label>
                <select value={form.provider} onChange={(e) => {
                  const p = e.target.value;
                  setForm({ ...form, provider: p, endpoint: endpointSuggestions[p] || "", model: "" });
                }}
                  className="input text-sm" style={{ color: "var(--text-primary)", background: "var(--bg-card)" }}>
                  {providers.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: "var(--text-secondary)" }}>
                API Key {editingId && <span style={{ color: "var(--text-tertiary)" }}>(dejá tal cual para conservar la guardada)</span>}
              </label>
              <input value={form.apiKey} autoComplete="new-password" disabled={Boolean(copyKeyFromId)} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} className="input text-sm disabled:opacity-50" placeholder="sk-..." type="password" />
              {(() => {
                const sameProviderDonors = sortedConfigs.filter(
                  (other) => other.id !== editingId && other.provider === form.provider && other.hasApiKey !== false && Boolean(other.apiKey),
                );
                if (sameProviderDonors.length === 0) return null;
                return (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]" style={{ color: "var(--text-tertiary)" }}>
                    <span>O reutilizar la API Key de:</span>
                    <select
                      value={copyKeyFromId}
                      onChange={(e) => setCopyKeyFromId(e.target.value)}
                      className="h-7 px-2 rounded-lg border border-border bg-background text-ink text-[11px]"
                    >
                      <option value="">Escribir / mantener API Key propia</option>
                      {sameProviderDonors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.apiKey})
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })()}
            </div>
            {(form.provider === "custom" || form.provider === "deepseek") && (
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: "var(--text-secondary)" }}>Endpoint URL</label>
                <input value={form.endpoint} autoComplete="off" onChange={(e) => setForm({ ...form, endpoint: e.target.value })} className="input text-sm" placeholder="https://api.deepseek.com/v1" />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: "var(--text-secondary)" }}>Modelo</label>
              <input value={form.model} autoComplete="off" onChange={(e) => setForm({ ...form, model: e.target.value })} className="input text-sm font-mono" placeholder="deepseek/deepseek-v4.1-flash-1214" />
              {modelSuggestions[form.provider]?.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {modelSuggestions[form.provider].map((m) => (
                    <button key={m} type="button" onClick={() => setForm({ ...form, model: m })}
                      className="text-xs px-2 py-1 rounded-full transition-colors"
                      style={{
                        background: form.model === m ? "var(--accent-muted)" : "var(--bg-card)",
                        color: form.model === m ? "var(--accent)" : "var(--text-secondary)",
                        border: `1px solid ${form.model === m ? "var(--accent)" : "var(--border-default)"}`,
                      }}>
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex gap-2 items-center flex-wrap pt-1">
              <button onClick={handleSave} disabled={saving || !form.name || (!editingId && !form.apiKey && !copyKeyFromId) || !form.model} className="btn-primary text-xs rounded-xl disabled:opacity-50 inline-flex items-center gap-1.5">
                <Save size={14} /> {saving ? "Guardando..." : editingId ? "Guardar cambios" : "Crear modelo"}
              </button>
            </div>
          </div>
        )}

        {/* Lista de modelos con estado claro, prueba rápida y cambio seguro de default */}
        {sortedConfigs.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--text-tertiary)" }}>Sin modelos configurados. Tocá <b>Nuevo modelo</b> arriba para agregar uno.</p>
        ) : (
          <div className="space-y-2.5">
            {sortedConfigs.map((c) => {
              const testInfo = cardTestStatus[c.id];
              const isTesting = testingCardId === c.id;
              const isPromoting = promotingId === c.id;
              const isCopyingKey = copyingKeyId === c.id;
              const hasKey = c.hasApiKey !== false && Boolean(c.apiKey);
              const donor = sortedConfigs.find(
                (other) => other.id !== c.id && other.provider === c.provider && other.hasApiKey !== false && Boolean(other.apiKey),
              );
              const showCopyKeyButton = Boolean(
                isAdmin &&
                  donor &&
                  (!hasKey || (testInfo && !testInfo.ok && /401|auth|key/i.test(testInfo.text))),
              );
              const waLabel = waInfo?.displayPhoneNumber
                ? `${waInfo.displayPhoneNumber}${waInfo.verifiedName ? ` · ${waInfo.verifiedName}` : ""}`
                : waInfo?.phoneNumberId || "";
              const explicitBotNames = orgBots
                .filter((b) => b.isActive && (b.flowSteps || []).some((s) => s.stepType === "AI_AGENT" && s.config?.configId === c.id))
                .map((b) => b.name);
              const defaultBotNames = c.isDefault
                ? orgBots
                    .filter((b) => b.isActive && (b.flowSteps || []).some((s) => s.stepType === "AI_AGENT" && !s.config?.configId))
                    .map((b) => b.name)
                : [];
              const assignedBotNames = Array.from(new Set([...explicitBotNames, ...defaultBotNames]));
              return (
                <div
                  key={c.id}
                  className={`p-3.5 rounded-xl border space-y-2.5 transition-colors ${
                    c.isDefault
                      ? "border-emerald-500/50 bg-emerald-500/5"
                      : c.isActive === false
                        ? "border-slate-200 dark:border-slate-800 opacity-70"
                        : "border-slate-200 dark:border-slate-800"
                  }`}
                  style={!c.isDefault ? { background: "var(--bg-muted)" } : undefined}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm" style={{ color: "var(--text-primary)" }}>{c.name}</span>
                        {c.isDefault ? (
                          c.isActive !== false ? (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                              Principal · Responde los chats
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-600 dark:text-rose-300">
                              Principal (Pausada)
                            </span>
                          )
                        ) : c.isActive !== false ? (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-300">
                            Respaldo automático
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-600 dark:text-slate-400">
                            Pausada (no se usa)
                          </span>
                        )}
                        {hasKey ? (
                          <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded border border-border text-ink-3">
                            🔑 {c.apiKey}
                          </span>
                        ) : (
                          <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-300">
                            ⚠️ Sin API Key
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-mono mt-0.5 break-all" style={{ color: "var(--text-tertiary)" }}>
                        {c.provider} · {c.model}
                      </p>
                      {c.isDefault && c.isActive !== false ? (
                        <p className="text-[11px] mt-1 font-medium text-emerald-700 dark:text-emerald-300">
                          Atendiendo clientes en {waLabel || "WhatsApp conectado"}
                          {assignedBotNames.length > 0 ? ` · Bots: ${assignedBotNames.join(", ")}` : ""}
                        </p>
                      ) : !c.isDefault && c.isActive !== false ? (
                        <p className="text-[11px] mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                          Respaldo automático para {waLabel || "WhatsApp"} · Solo responde si falla la principal.
                          {explicitBotNames.length > 0 ? ` (Fija en: ${explicitBotNames.join(", ")})` : ""}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {testInfo && (
                    <div
                      className={`rounded-lg px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 ${
                        testInfo.ok
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                      }`}
                    >
                      <span className="truncate">
                        {testInfo.ok ? `✓ Funciona (${testInfo.ms} ms) · "${testInfo.text}"` : `✗ Error (${testInfo.ms} ms): ${testInfo.text}`}
                      </span>
                    </div>
                  )}

                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {!c.isDefault && (
                        <button
                          type="button"
                          onClick={() => handleTestAndSetDefault(c)}
                          disabled={isTesting || isPromoting}
                          className="h-7 px-2.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                          title="Prueba que responda bien y la deja como Principal"
                        >
                          {isPromoting ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                          {isPromoting ? "Verificando..." : "Usar como Principal"}
                        </button>
                      )}

                      {showCopyKeyButton && donor && (
                        <button
                          type="button"
                          onClick={() => handleCopyKeyFrom(c, donor)}
                          disabled={isTesting || isPromoting || isCopyingKey}
                          className="h-7 px-2.5 rounded-lg border border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                          title={`Copia la API Key encriptada de "${donor.name}" y prueba la conexión`}
                        >
                          {isCopyingKey ? <Loader2 size={12} className="animate-spin" /> : null}
                          {isCopyingKey ? "Copiando..." : `Usar API Key de "${donor.name}"`}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => testSingleConfig(c)}
                        disabled={isTesting || isPromoting}
                        className="btn-secondary text-xs px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        {isTesting ? <Loader2 size={12} className="animate-spin" /> : <TestTube size={12} />}
                        {isTesting ? "Probando..." : "Probar"}
                      </button>

                      {(!c.isDefault || c.isActive === false) && (
                        <button
                          type="button"
                          onClick={() => handleToggleActive(c)}
                          className="btn-secondary text-xs px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1"
                          title={c.isActive !== false ? "Pausar respaldo" : "Activar modelo"}
                        >
                          {c.isActive !== false ? <PowerOff size={12} /> : <Power size={12} />}
                          {c.isActive !== false ? "Pausar" : "Activar"}
                        </button>
                      )}

                      <button type="button" onClick={() => handleEdit(c)} className="btn-secondary text-xs px-2.5 py-1.5 rounded-lg">
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(c.id)}
                        className="btn-secondary text-xs px-2 py-1.5 rounded-lg ml-auto"
                        style={{ color: "var(--danger)" }}
                        title="Eliminar modelo"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Control IA y Horario de Vendedoras */}
      <div className="card mb-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
              <Sparkles size={18} className="text-violet-500" />
              Control IA y Horario de Vendedoras
            </h3>
            <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>
              Ajustá cuánto tiempo espera la IA después de que atiende una vendedora antes de volver a responder sola, y el horario real de atención humana.
            </p>
          </div>
          {handoffLoading && <Loader2 size={16} className="animate-spin flex-shrink-0 text-ink-3" />}
        </div>

        <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 cursor-pointer">
          <div>
            <p className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>
              Reactivar IA automáticamente tras inactividad humana
            </p>
            <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>
              Si el cliente vuelve a escribir luego de varias horas sin respuesta humana, el bot retoma la charla.
            </p>
          </div>
          <input
            type="checkbox"
            checked={handoffSettings.autoResumeEnabled}
            onChange={(e) => setHandoffSettings({ ...handoffSettings, autoResumeEnabled: e.target.checked })}
            disabled={!isAdmin}
            className="h-4 w-4 accent-violet-600"
          />
        </label>

        {handoffSettings.autoResumeEnabled && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
              <label className="block text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                Ventana de inactividad humana (horas)
              </label>
              <input
                type="number"
                min={0.5}
                max={72}
                step={0.5}
                value={handoffSettings.inactivityHours}
                onChange={(e) => setHandoffSettings({ ...handoffSettings, inactivityHours: Number(e.target.value) || 0.5 })}
                disabled={!isAdmin}
                className="input w-full rounded-xl font-mono text-sm"
              />
              <div className="flex flex-wrap gap-1.5">
                {[1, 2, 4, 8, 12, 24].map((h) => {
                  const active = handoffSettings.inactivityHours === h;
                  return (
                    <button
                      key={h}
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => setHandoffSettings({ ...handoffSettings, inactivityHours: h })}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                        active
                          ? "border-violet-500 bg-violet-600 text-white"
                          : "border-slate-200 dark:border-slate-700 text-ink-2 hover:border-violet-400"
                      }`}
                    >
                      {h} h
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
              <label className="block text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                Si entra por nueva promo / anuncio (horas)
              </label>
              <input
                type="number"
                min={0}
                max={24}
                step={0.5}
                value={handoffSettings.promoResumeHours}
                onChange={(e) => setHandoffSettings({ ...handoffSettings, promoResumeHours: Number(e.target.value) || 0 })}
                disabled={!isAdmin}
                className="input w-full rounded-xl font-mono text-sm"
              />
              <div className="flex flex-wrap gap-1.5">
                {[0, 1, 2, 4].map((h) => {
                  const active = handoffSettings.promoResumeHours === h;
                  return (
                    <button
                      key={h}
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => setHandoffSettings({ ...handoffSettings, promoResumeHours: h })}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                        active
                          ? "border-violet-500 bg-violet-600 text-white"
                          : "border-slate-200 dark:border-slate-700 text-ink-2 hover:border-violet-400"
                      }`}
                    >
                      {h === 0 ? "Inmediato" : `${h} h`}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
          <p className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--text-secondary)" }}>
            <Clock size={14} /> Tiempo de espera del bot antes de responder (segundos)
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="number"
              min={3}
              max={120}
              step={1}
              value={handoffSettings.botReplyDelaySeconds}
              onChange={(e) => {
                const v = Math.round(Number(e.target.value));
                setHandoffSettings({
                  ...handoffSettings,
                  botReplyDelaySeconds: Number.isFinite(v) ? Math.min(120, Math.max(3, v)) : 30,
                });
              }}
              disabled={!isAdmin}
              className="input w-24 rounded-xl font-mono text-sm"
            />
            <div className="flex flex-wrap gap-1.5">
              {[6, 15, 30, 45, 60, 90].map((sec) => {
                const active = handoffSettings.botReplyDelaySeconds === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    disabled={!isAdmin}
                    onClick={() => setHandoffSettings({ ...handoffSettings, botReplyDelaySeconds: sec })}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                      active
                        ? "border-violet-500 bg-violet-600 text-white"
                        : "border-slate-200 dark:border-slate-700 text-ink-2 hover:border-violet-400"
                    }`}
                  >
                    {sec} s
                  </button>
                );
              })}
            </div>
          </div>
          <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>
            Espera este tiempo agrupando mensajes seguidos del cliente (nombre, ciudad, GPS, dudas) antes de responder, para cargar mejor los datos en las fichas. Se aplica al instante al guardar.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
          <p className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--text-secondary)" }}>
            Datos para transferencia / Alias
          </p>
          <textarea
            rows={3}
            value={handoffSettings.transferPaymentInfo}
            onChange={(e) => setHandoffSettings({ ...handoffSettings, transferPaymentInfo: e.target.value })}
            disabled={!isAdmin}
            placeholder="Ej: Banco Itaú — Alias: ... · Cuenta: ... · Titular: ... · CI: ..."
            className="input w-full rounded-xl text-sm font-mono"
          />
          <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>
            Fuente de verdad #1: al guardar tus cuentas vigentes acá, el bot ignora cualquier banco viejo (como Ueno Bank) que haya quedado en documentos anteriores. En encomiendas al interior los pasa automáticamente al confirmar junto con fotos de respaldo; en delivery solo si el cliente los pide.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
          <p className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--text-secondary)" }}>
            <Clock size={14} /> Horario de atención de vendedoras (lun–sáb, Paraguay)
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] mb-1" style={{ color: "var(--text-tertiary)" }}>Desde</label>
              <select
                value={handoffSettings.humanOpenHour}
                disabled={!isAdmin}
                onChange={(e) => {
                  const open = Number(e.target.value);
                  setHandoffSettings({
                    ...handoffSettings,
                    humanOpenHour: open,
                    humanCloseHour: Math.max(handoffSettings.humanCloseHour, open + 1),
                  });
                }}
                className="input w-full rounded-xl text-sm"
                style={{ color: "var(--text-primary)", background: "var(--bg-card)" }}
              >
                {[6, 7, 8, 9, 10, 11, 12].map((h) => (
                  <option key={h} value={h}>{String(h).padStart(2, "0")}:00 hs</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] mb-1" style={{ color: "var(--text-tertiary)" }}>Hasta</label>
              <select
                value={handoffSettings.humanCloseHour}
                disabled={!isAdmin}
                onChange={(e) => setHandoffSettings({ ...handoffSettings, humanCloseHour: Number(e.target.value) })}
                className="input w-full rounded-xl text-sm"
                style={{ color: "var(--text-primary)", background: "var(--bg-card)" }}
              >
                {[15, 16, 17, 18, 19, 20, 21, 22, 23].map((h) => (
                  <option key={h} value={h} disabled={h <= handoffSettings.humanOpenHour}>
                    {String(h).padStart(2, "0")}:00 hs
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>
            Fuera de este horario (madrugada, noche, domingos o feriados), el bot nunca promete respuesta "enseguida" y avisa cuándo abre la atención.
          </p>
        </div>

        <div className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-3.5 space-y-2.5">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                Modo Cerrado / Vacaciones / Feriado
              </p>
              <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>
                El bot sigue atendiendo y agendando pedidos para el día de vuelta (sin prometer delivery ni MotoBolt en días cerrados). Se apaga solo al llegar la fecha de regreso.
              </p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(handoffSettings.vacationEnabled)}
              disabled={!isAdmin}
              onChange={(e) => {
                const checked = e.target.checked;
                const fmtDate = (offsetDays: number) => {
                  const d = new Date(Date.now() + offsetDays * 86_400_000);
                  return d.toISOString().slice(0, 10);
                };
                setHandoffSettings({
                  ...handoffSettings,
                  vacationEnabled: checked,
                  vacationStartDate: handoffSettings.vacationStartDate || (checked ? fmtDate(1) : ""),
                  vacationReturnDate: handoffSettings.vacationReturnDate || (checked ? fmtDate(3) : ""),
                });
              }}
              className="h-4 w-4 rounded accent-amber-500 flex-shrink-0"
            />
          </label>
          {handoffSettings.vacationEnabled && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              <div>
                <label className="block text-[11px] mb-1" style={{ color: "var(--text-tertiary)" }}>
                  Cerrado desde
                </label>
                <input
                  type="date"
                  value={handoffSettings.vacationStartDate}
                  disabled={!isAdmin}
                  onChange={(e) => setHandoffSettings({ ...handoffSettings, vacationStartDate: e.target.value })}
                  className="input w-full rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] mb-1" style={{ color: "var(--text-tertiary)" }}>
                  Volvemos a trabajar el
                </label>
                <input
                  type="date"
                  value={handoffSettings.vacationReturnDate}
                  disabled={!isAdmin}
                  onChange={(e) => setHandoffSettings({ ...handoffSettings, vacationReturnDate: e.target.value })}
                  className="input w-full rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] mb-1" style={{ color: "var(--text-tertiary)" }}>
                  Motivo (opcional)
                </label>
                <input
                  type="text"
                  value={handoffSettings.vacationReason}
                  disabled={!isAdmin}
                  placeholder="Ej: feriado de Año Nuevo"
                  onChange={(e) => setHandoffSettings({ ...handoffSettings, vacationReason: e.target.value })}
                  className="input w-full rounded-xl text-sm"
                />
              </div>
            </div>
          )}
        </div>

        {handoffNotice && (
          <div
            className={`rounded-xl px-3 py-2 text-xs ${
              handoffNotice.ok
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
            }`}
          >
            {handoffNotice.text}
          </div>
        )}

        {isAdmin && (
          <button
            type="button"
            onClick={handleSaveHandoffSettings}
            disabled={handoffSaving}
            className="btn-primary rounded-xl text-sm disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Save size={15} />
            {handoffSaving ? "Guardando..." : "Guardar ajustes"}
          </button>
        )}
      </div>

      {/* Zonas de Delivery especiales */}
      <div className="card mb-6 space-y-4">
        <div>
          <h3 className="text-lg font-semibold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
            <MapPin size={18} className="text-amber-500" />
            Zonas de Delivery (Ruta Agrupada y Cobertura Especial)
          </h3>
          <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>
            Configurá ciudades alejadas para que el bot nunca prometa hoy ni mañana sin disponibilidad, y se agrupen en la planilla de reparto.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold mb-1" style={{ color: "var(--text-secondary)" }}>
              Zona alejada — ruta agrupada (separadas por coma)
            </label>
            <input
              type="text"
              value={groupedCitiesText}
              onChange={(e) => setGroupedCitiesText(e.target.value)}
              disabled={!isAdmin}
              placeholder="Ypané, Areguá, Itauguá"
              className="input w-full rounded-xl text-sm"
            />
            <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>
              Acepta pedido con GPS y pago al recibir, avisando que sale el día habitual o antes si se juntan pedidos.
            </p>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1" style={{ color: "var(--text-secondary)" }}>
              Día habitual de salida
            </label>
            <input
              type="text"
              value={groupedDefaultDay}
              onChange={(e) => setGroupedDefaultDay(e.target.value)}
              disabled={!isAdmin}
              placeholder="sábados"
              className="input w-full rounded-xl text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1" style={{ color: "var(--text-secondary)" }}>
            Zona sujeta a disponibilidad — consultar antes de prometer (separadas por coma)
          </label>
          <input
            type="text"
            value={confirmCitiesText}
            onChange={(e) => setConfirmCitiesText(e.target.value)}
            disabled={!isAdmin}
            placeholder="Limpio"
            className="input w-full rounded-xl text-sm"
          />
          <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>
            No promete delivery gratis ni fecha; ofrece otra dirección más céntrica o deriva a una vendedora para confirmar ruta.
          </p>
        </div>

        {zonesNotice && (
          <div
            className={`rounded-xl px-3 py-2 text-xs ${
              zonesNotice.ok
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
            }`}
          >
            {zonesNotice.text}
          </div>
        )}

        {isAdmin && (
          <button
            type="button"
            onClick={handleSaveDeliveryZones}
            disabled={zonesSaving}
            className="btn-primary rounded-xl text-sm disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Save size={15} />
            {zonesSaving ? "Guardando..." : "Guardar zonas"}
          </button>
        )}
      </div>

      {/* Horario de cierre de despacho y paso automático a En camino */}
      <div className="card mb-6 space-y-4">
        <div>
          <h3 className="text-lg font-semibold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
            <Clock size={18} className="text-amber-500" />
            Horario de cierre de despacho (Delivery)
          </h3>
          <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>
            Definí manualmente la hora límite diaria para despachar pedidos en el día. Después de esa hora (o cuando toques &ldquo;El delivery ya salió hoy&rdquo; en Pedidos Confirmados), el bot y el CRM agendan automáticamente los nuevos pedidos para el próximo día hábil.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1" style={{ color: "var(--text-secondary)" }}>
              Hora de cierre de despacho (Paraguay)
            </label>
            <input
              type="time"
              value={dispatchCutoffTime}
              onChange={(e) => setDispatchCutoffTime(e.target.value)}
              disabled={!isAdmin}
              className="input w-full rounded-xl text-sm"
            />
            <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>
              Ej.: 13:00 hs. Podés cambiarlo cuando haya cambios de horario del delivery.
            </p>
          </div>
          <div className="rounded-xl border border-border px-3 py-2.5 flex flex-col justify-center" style={{ background: "var(--bg-subtle)" }}>
            <p className="text-xs font-medium" style={{ color: "var(--text-primary)" }}>
              Paso automático a En Camino
            </p>
            <p className="text-[11px] mt-1 leading-relaxed" style={{ color: "var(--text-tertiary)" }}>
              Los pedidos con GPS quedan en <strong>Listo para Despacho</strong> toda la mañana hasta que toques «El delivery ya salió hoy». Si pasa la hora de cierre sin cerrarlo manual, pasan automáticamente a En Camino recién después del corte (nunca antes).
            </p>
          </div>
        </div>

        {dispatchCfgNotice && (
          <div
            className={`rounded-xl px-3 py-2 text-xs ${
              dispatchCfgNotice.ok
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
            }`}
          >
            {dispatchCfgNotice.text}
          </div>
        )}

        {isAdmin && (
          <button
            type="button"
            onClick={handleSaveDispatchCutoff}
            disabled={dispatchCfgSaving}
            className="btn-primary rounded-xl text-sm disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Save size={15} />
            {dispatchCfgSaving ? "Guardando..." : "Guardar horario de despacho"}
          </button>
        )}
      </div>

      {/* Cierre automático de ventas (Meta Purchase) */}
      <div className="card mb-6 space-y-4">
        <div>
          <h3 className="text-lg font-semibold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
            <Clock size={18} className="text-emerald-500" />
            Cierre automático de ventas (Meta Purchase)
          </h3>
          <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>
            Si un pedido confirmado (con GPS o encomienda) no se marca como perdido antes del plazo, pasa solo a Ganada y reporta Purchase a Meta. Los que quedan en Falta GPS no se autocerran.
          </p>
        </div>

        <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: "var(--text-primary)" }}>
          <input
            type="checkbox"
            checked={autoWinConfig.enabled}
            onChange={(e) => setAutoWinConfig({ ...autoWinConfig, enabled: e.target.checked })}
            disabled={!isAdmin}
            className="rounded"
          />
          Activar cierre automático de pedidos confirmados
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1" style={{ color: "var(--text-secondary)" }}>
              Esperar antes de marcar como Ganada
            </label>
            <select
              value={autoWinConfig.delayHours}
              onChange={(e) => setAutoWinConfig({ ...autoWinConfig, delayHours: Number(e.target.value) })}
              disabled={!isAdmin || !autoWinConfig.enabled}
              className="input w-full rounded-xl text-sm"
            >
              <option value={24}>24 horas desde salida a reparto (recomendado)</option>
              <option value={48}>48 horas desde salida a reparto</option>
              <option value={72}>72 horas desde salida a reparto</option>
            </select>
          </div>
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: "var(--text-secondary)" }}>
              <input
                type="checkbox"
                checked={autoWinConfig.skipSundays}
                onChange={(e) => setAutoWinConfig({ ...autoWinConfig, skipSundays: e.target.checked })}
                disabled={!isAdmin || !autoWinConfig.enabled}
                className="rounded"
              />
              Saltar domingos (+24h si el plazo cruza domingo)
            </label>
          </div>
        </div>

        {autoWinNotice && (
          <div
            className={`rounded-xl px-3 py-2 text-xs ${
              autoWinNotice.ok
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
            }`}
          >
            {autoWinNotice.text}
          </div>
        )}

        {isAdmin && (
          <button
            type="button"
            onClick={handleSaveOrderAutoWin}
            disabled={autoWinSaving}
            className="btn-primary rounded-xl text-sm disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Save size={15} />
            {autoWinSaving ? "Guardando..." : "Guardar auto-cierre"}
          </button>
        )}
      </div>

      <div className="card mt-6">
        <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text-primary)" }}>Probar IA</h3>
        {configs.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--text-tertiary)" }}>
            Primero creá una configuración arriba (nombre + API key + modelo). Recién después podés probarla acá.
          </p>
        ) : (
        <div className="space-y-3">
          <div>
            <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Config</label>
            <select value={testConfigId} onChange={(e) => setTestConfigId(e.target.value)}
              className="input" style={{ color: "var(--text-primary)", background: "var(--bg-card)" }}>
              <option value="">Seleccionar...</option>
              {configs.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.provider})</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Mensaje</label>
            <textarea value={testMsg} onChange={(e) => setTestMsg(e.target.value)} rows={3} className="input" placeholder="Escribi un mensaje, ej: Hola, ¿qué horario tienen?" />
          </div>
          <button onClick={handleTest} disabled={testLoading || !testConfigId || !testMsg} className="btn-primary disabled:opacity-50">
            {testLoading ? "Generando..." : "Probar"}
          </button>
          {(!testConfigId || !testMsg) && (
            <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>
              Elegí una config y escribí un mensaje para habilitar el botón Probar.
            </p>
          )}
          {testResult && (
            <div className="p-3 rounded-lg mt-2" style={{ background: "var(--bg-muted)" }}>
              <p className="text-sm whitespace-pre-wrap" style={{ color: "var(--text-primary)" }}>{testResult}</p>
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
}


function BotSettings() {
  const [bots, setBots] = useState<any[]>([]);
  const [expandedBot, setExpandedBot] = useState(null);
  const [form, setForm] = useState({ name: "", systemPrompt: "", exactMatch: false, keywords: "" });
  const [keywordInput, setKeywordInput] = useState<Record<string, string>>({});
  const [testMsg, setTestMsg] = useState<Record<string, string>>({});
  const [testResult, setTestResult] = useState<Record<string, string>>({});
  const [testLoading, setTestLoading] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => { fetchBots(); }, []);

  async function fetchBots() {
    try { const { data }: any = await api.get("/api/bots"); setBots(data.bots || []); } catch {}
  }

  async function handleCreate() {
    setSaving(true);
    try {
      const kwList = form.keywords.split(",").map((k) => k.trim()).filter(Boolean);
      await api.post("/api/bots", { name: form.name, systemPrompt: form.systemPrompt || undefined, exactMatch: form.exactMatch, keywords: kwList });
      setForm({ name: "", systemPrompt: "", exactMatch: false, keywords: "" });
      fetchBots();
    } catch (e: any) { alert(e.response?.data?.error || "Error al crear bot"); }
    finally { setSaving(false); }
  }

  async function handleDelete(id: string) {
    if (!confirm("Eliminar bot?")) return;
    try { await api.delete(`/api/bots/${id}`); fetchBots(); } catch {}
  }

  async function handleSetDefault(id: string) {
    try { await api.put(`/api/bots/${id}/default`); fetchBots(); } catch {}
  }

  async function handleToggleActive(bot: any) {
    try { await api.put(`/api/bots/${bot.id}`, { isActive: !bot.isActive }); fetchBots(); } catch {}
  }

  async function handleAddKeyword(botId: string) {
    const kw = keywordInput[botId]?.trim();
    if (!kw) return;
    try {
      await api.post(`/api/bots/${botId}/keywords`, { keyword: kw });
      setKeywordInput({ ...keywordInput, [botId]: "" });
      fetchBots();
    } catch (e: any) { alert(e.response?.data?.error || "Error al agregar keyword"); }
  }

  async function handleRemoveKeyword(botId: string, keywordId: string) {
    try { await api.delete(`/api/bots/${botId}/keywords/${keywordId}`); fetchBots(); } catch {}
  }

  async function handleTest(botId: string) {
    const msg = testMsg[botId] || "Hola";
    setTestLoading({ ...testLoading, [botId]: true });
    try {
      const { data }: any = await api.post(`/api/bots/${botId}/test`, { message: msg });
      setTestResult({ ...testResult, [botId]: data.response || "Sin respuesta" });
    } catch (e: any) { setTestResult({ ...testResult, [botId]: "Error: " + (e.response?.data?.error || e.message) }); }
    finally { setTestLoading({ ...testLoading, [botId]: false }); }
  }

  return (
    <div className="max-w-2xl">
      <div className="card mb-6">
        <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text-primary)" }}>Nuevo Bot</h3>
        <div className="space-y-3">
          <div>
            <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Nombre</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" placeholder="Bot de ventas" />
          </div>
          <div>
            <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>System Prompt</label>
            <textarea value={form.systemPrompt} onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })} rows={3} className="input" placeholder="Sos un vendedor..." />
          </div>
          <div>
            <label className="block text-sm mb-1" style={{ color: "var(--text-secondary)" }}>Keywords (separadas por coma)</label>
            <input value={form.keywords} onChange={(e) => setForm({ ...form, keywords: e.target.value })} className="input" placeholder="precio, horario, comprar" />
          </div>
          <div className="flex items-center gap-2">
            <input type="checkbox" id="exactMatch" checked={form.exactMatch} onChange={(e) => setForm({ ...form, exactMatch: e.target.checked })} />
            <label htmlFor="exactMatch" className="text-sm" style={{ color: "var(--text-secondary)" }}>Match exacto (default: contiene)</label>
          </div>
          <button onClick={handleCreate} disabled={saving || !form.name} className="btn-primary disabled:opacity-50">
            <Plus size={16} /> Crear Bot
          </button>
        </div>
      </div>

      <div className="card">
        <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text-primary)" }}>Bots</h3>
        {bots.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--text-tertiary)" }}>Sin bots. Crea uno arriba.</p>
        ) : (
          <div className="space-y-3">
            {bots.map((bot) => (
              <div key={bot.id} className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border-default)" }}>
                <div className="p-3 flex items-center justify-between" style={{ background: "var(--bg-muted)" }}>
                  <div className="flex items-center gap-3">
                    <Bot size={20} style={{ color: "var(--accent)" }} />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm" style={{ color: "var(--text-primary)" }}>{bot.name}</span>
                        {bot.isDefault && <span className="text-xs px-1.5 py-0.5 rounded" style={{ background: "var(--accent-muted)", color: "var(--accent)" }}>default</span>}
                      </div>
                      <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>
                        {bot.keywords?.length || 0} keywords | {bot._count?.flowSteps || 0} pasos | {bot._count?.conversations || 0} conversaciones
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <button onClick={() => handleToggleActive(bot)} className="btn-secondary text-xs px-2 py-1"
                      style={{ color: bot.isActive ? "var(--accent)" : "var(--text-tertiary)" }}>
                      {bot.isActive ? "Activo" : "Inactivo"}
                    </button>
                    {!bot.isDefault && <button onClick={() => handleSetDefault(bot.id)} className="btn-secondary text-xs px-2 py-1"><Check size={12} /></button>}
                    <button onClick={() => setExpandedBot(expandedBot === bot.id ? null : bot.id)} className="btn-secondary text-xs px-2 py-1">
                      {expandedBot === bot.id ? "Cerrar" : "Editar"}
                    </button>
                    <button onClick={() => handleDelete(bot.id)} className="btn-secondary text-xs px-2 py-1" style={{ color: "var(--danger)" }}><Trash2 size={12} /></button>
                  </div>
                </div>

                {expandedBot === bot.id && (
                  <div className="p-3 space-y-4" style={{ borderTop: "1px solid var(--border-default)" }}>
                    {/* Keywords */}
                    <div>
                      <p className="text-sm font-medium mb-2" style={{ color: "var(--text-secondary)" }}>Keywords</p>
                      <div className="flex flex-wrap gap-1 mb-2">
                        {bot.keywords?.map((kw: any) => (
                          <span key={kw.id} className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded"
                            style={{ background: "var(--accent-muted)", color: "var(--accent)" }}>
                            {kw.keyword}
                            <button onClick={() => handleRemoveKeyword(bot.id, kw.id)} className="hover:opacity-70">&times;</button>
                          </span>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <input value={keywordInput[bot.id] || ""} onChange={(e) => setKeywordInput({ ...keywordInput, [bot.id]: e.target.value })}
                          className="input flex-1 text-sm" placeholder="Nueva keyword..."
                          onKeyDown={(e) => e.key === "Enter" && handleAddKeyword(bot.id)} />
                        <button onClick={() => handleAddKeyword(bot.id)} className="btn-primary text-xs px-2 py-1"><Plus size={12} /></button>
                      </div>
                    </div>

                    {/* Test */}
                    <div>
                      <p className="text-sm font-medium mb-2" style={{ color: "var(--text-secondary)" }}>Probar Bot</p>
                      <div className="flex gap-2 mb-2">
                        <input value={testMsg[bot.id] || ""} onChange={(e) => setTestMsg({ ...testMsg, [bot.id]: e.target.value })}
                          className="input flex-1 text-sm" placeholder="Mensaje de prueba..." />
                        <button onClick={() => handleTest(bot.id)} disabled={testLoading[bot.id]}
                          className="btn-primary text-xs px-2 py-1 disabled:opacity-50">
                          <Play size={12} /> {testLoading[bot.id] ? "..." : "Probar"}
                        </button>
                      </div>
                      {testResult[bot.id] && (
                        <div className="p-2 rounded text-sm" style={{ background: "var(--bg-muted)" }}>
                          <p className="whitespace-pre-wrap" style={{ color: "var(--text-primary)" }}>{testResult[bot.id]}</p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}


function generateEasyPassword() {
  const words = ["Seiva", "Ventas", "Pedido", "Lista", "Claro"];
  const word = words[Math.floor(Math.random() * words.length)];
  const digits = Math.floor(100 + Math.random() * 900);
  return `${word}${digits}`;
}

function UserSettings() {
  const currentUser = useAuthStore((s) => s.user);
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "AGENT" });
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [readyCreds, setReadyCreds] = useState<{ name: string; email: string; password: string } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState("");

  useEffect(() => {
    fetchUsers();
  }, []);

  async function fetchUsers() {
    setLoading(true);
    try {
      const { data }: any = await api.get("/api/users");
      setUsers(data.users || []);
    } catch (e: any) {
      setNotice({ ok: false, text: e.response?.data?.error || "No se pudo cargar la lista de equipo." });
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    if (!form.name.trim() || !form.email.trim() || form.password.length < 6) return;
    setSaving(true);
    setNotice(null);
    try {
      const payload = {
        name: form.name.trim(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
        role: form.role,
      };
      const { data } = await api.post("/api/users", payload);
      setReadyCreds({ name: data.user?.name || payload.name, email: payload.email, password: payload.password });
      setForm({ name: "", email: "", password: "", role: "AGENT" });
      setCopiedInvite(false);
      setNotice({ ok: true, text: `Acceso creado para ${payload.name}. Ya podés copiar los datos y mandárselos por WhatsApp.` });
      await fetchUsers();
    } catch (e: any) {
      setNotice({ ok: false, text: e.response?.data?.error || "No se pudo crear el usuario." });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(u: any) {
    setNotice(null);
    try {
      await api.put(`/api/users/${u.id}`, { isActive: !u.isActive });
      setNotice({
        ok: true,
        text: u.isActive
          ? `${u.name || u.email} fue bloqueada: su sesión de la app y sus alertas de Telegram se cortaron al instante.`
          : `${u.name || u.email} volvió a estar activa.`,
      });
      await fetchUsers();
    } catch (e: any) {
      setNotice({ ok: false, text: e.response?.data?.error || "No se pudo cambiar el estado." });
    }
  }

  async function handleSaveResetPassword(u: any) {
    if (resetPassword.length < 6) return;
    setNotice(null);
    try {
      await api.put(`/api/users/${u.id}`, { password: resetPassword });
      setReadyCreds({ name: u.name || u.email, email: u.email, password: resetPassword });
      setCopiedInvite(false);
      setResettingId(null);
      setResetPassword("");
      setNotice({ ok: true, text: `Contraseña actualizada para ${u.name || u.email}.` });
    } catch (e: any) {
      setNotice({ ok: false, text: e.response?.data?.error || "No se pudo cambiar la contraseña." });
    }
  }

  async function handleDelete(u: any) {
    if (!confirm(`¿Eliminar definitivamente a ${u.name || u.email}?`)) return;
    setNotice(null);
    try {
      await api.delete(`/api/users/${u.id}`);
      setNotice({ ok: true, text: `${u.name || u.email} eliminada del equipo.` });
      await fetchUsers();
    } catch (e: any) {
      setNotice({ ok: false, text: e.response?.data?.error || "No se pudo eliminar." });
    }
  }

  function buildWhatsAppInvite(creds: { name: string; email: string; password: string }) {
    const appUrl = typeof window !== "undefined" ? window.location.origin : "https://crm.seiva.com.py";
    return [
      `Hola ${creds.name}, acá tenés tu acceso a la app de chats de Seiva:`,
      `🔗 Link: ${appUrl}`,
      `📧 Correo: ${creds.email}`,
      `🔑 Contraseña: ${creds.password}`,
      "",
      "Para instalarla en tu celular:",
      "• Android (Chrome): tocá ⋮ arriba → Instalar aplicación",
      "• iPhone (Safari): tocá Compartir → Agregar a inicio",
      "",
      "Cuando entres, tocá 🔔 Alertas arriba → Abrir Telegram → INICIAR → Confirmar para que te suenen los pedidos.",
    ].join("\n");
  }

  async function copyWhatsAppInvite() {
    if (!readyCreds) return;
    try {
      await navigator.clipboard.writeText(buildWhatsAppInvite(readyCreds));
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2500);
    } catch {}
  }

  return (
    <div className="max-w-2xl space-y-5">
      <div className="card rounded-2xl border-violet-500/30 bg-violet-500/5 space-y-1.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <Users size={16} className="text-violet-500" />
          Cómo funciona el acceso de tus vendedoras
        </div>
        <p className="text-xs text-ink-2 leading-relaxed">
          <b>Vos creás y controlás todas las cuentas desde acá</b> (ellas no se registran solas). Creale un acceso con rol{" "}
          <b>Vendedora</b>, tocá <b>Copiar mensaje para WhatsApp</b> y mandáselo: cuando entre en su celular solo verá{" "}
          <b>Conversaciones</b> y <b>Pipeline</b>. Si algún día querés sacarla, tocás <b>Desactivar</b> y pierde acceso y alertas al instante.
        </p>
      </div>

      {notice && (
        <div
          role="alert"
          className={`rounded-xl border px-3.5 py-2.5 text-xs ${
            notice.ok
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
          }`}
        >
          {notice.text}
        </div>
      )}

      {readyCreds && (
        <div className="card rounded-2xl border-emerald-500/40 bg-emerald-500/5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
              Acceso listo para {readyCreds.name}
            </p>
            <button
              type="button"
              onClick={copyWhatsAppInvite}
              className="btn-primary rounded-xl text-xs !py-1.5 !px-3 inline-flex items-center gap-1.5"
            >
              {copiedInvite ? <Check size={14} /> : <Copy size={14} />}
              {copiedInvite ? "¡Copiado! Pegalo en WhatsApp" : "Copiar mensaje para WhatsApp"}
            </button>
          </div>
          <pre className="text-[11.5px] whitespace-pre-wrap rounded-xl border border-border bg-[var(--bg-surface)] p-3 text-ink-2 leading-relaxed">
            {buildWhatsAppInvite(readyCreds)}
          </pre>
        </div>
      )}

      <div className="card rounded-2xl space-y-3">
        <h3 className="text-base font-semibold text-ink">Agregar vendedora o administrador</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-ink-2 mb-1">Nombre</label>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="input rounded-xl"
              placeholder="Ej: Camila"
            />
          </div>
          <div>
            <label className="block text-xs text-ink-2 mb-1">Correo para iniciar sesión</label>
            <input
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="input rounded-xl"
              placeholder="camila@seiva.com.py"
              type="email"
            />
          </div>
          <div>
            <label className="block text-xs text-ink-2 mb-1">Contraseña (mín. 6 caracteres)</label>
            <div className="flex gap-1.5">
              <div className="relative flex-1">
                <input
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="input rounded-xl pr-9"
                  placeholder="Ej: Seiva123"
                  type={showPass ? "text" : "password"}
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-3"
                  aria-label="Ver contraseña"
                >
                  {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setForm((cur) => ({ ...cur, password: generateEasyPassword() }));
                  setShowPass(true);
                }}
                className="btn-secondary rounded-xl text-xs !px-2.5 whitespace-nowrap"
                title="Generar contraseña fácil"
              >
                Generar
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs text-ink-2 mb-1">Permiso / Rol</label>
            <select
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              className="input rounded-xl"
            >
              <option value="AGENT">Vendedora (solo Conversaciones y Pipeline)</option>
              <option value="ADMIN">Administrador (acceso total)</option>
            </select>
          </div>
        </div>
        <button
          type="button"
          onClick={handleCreate}
          disabled={saving || !form.name.trim() || !form.email.trim() || form.password.length < 6}
          className="btn-primary rounded-xl disabled:opacity-50"
        >
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
          {saving ? "Creando acceso..." : "Crear acceso"}
        </button>
      </div>

      <div className="card rounded-2xl space-y-3">
        <h3 className="text-base font-semibold text-ink">Tu equipo ({users.length})</h3>
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-ink-3 py-4">
            <Loader2 size={15} className="animate-spin" /> Cargando equipo...
          </div>
        ) : users.length === 0 ? (
          <p className="text-sm text-ink-3">Todavía no hay usuarios en esta organización.</p>
        ) : (
          <div className="space-y-2.5">
            {users.map((u) => {
              const isSelf = currentUser?.id === u.id;
              return (
                <div
                  key={u.id}
                  className={`p-3 rounded-xl border space-y-2.5 ${
                    u.isActive ? "border-border bg-[var(--bg-muted)]" : "border-rose-500/30 bg-rose-500/5 opacity-80"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-sm text-ink">{u.name || "Sin nombre"}</span>
                        {isSelf && (
                          <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-600 dark:text-violet-300 font-medium">
                            Vos
                          </span>
                        )}
                        <span className="text-[10.5px] px-2 py-0.5 rounded-full border border-border text-ink-2">
                          {u.role === "ADMIN" ? "Admin" : "Vendedora"}
                        </span>
                        <span
                          className={`text-[10.5px] px-2 py-0.5 rounded-full font-medium ${
                            u.isActive
                              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                              : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {u.isActive ? "Activa" : "Bloqueada"}
                        </span>
                        <span
                          className={`text-[10.5px] px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${
                            u.telegramLinked
                              ? "bg-sky-500/15 text-sky-600 dark:text-sky-300"
                              : "bg-atlas-subtle text-ink-3"
                          }`}
                        >
                          <Bell size={10} />
                          {u.telegramLinked ? "Telegram activo" : "Sin Telegram"}
                        </span>
                      </div>
                      <p className="text-xs text-ink-3 mt-0.5">
                        {u.email} · {u.assignedConversationsCount || 0} chats asignados
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setResettingId(resettingId === u.id ? null : u.id);
                          setResetPassword(generateEasyPassword());
                        }}
                        className="btn-secondary rounded-xl text-xs !py-1 !px-2.5 inline-flex items-center gap-1"
                        title="Cambiar contraseña"
                      >
                        <Key size={12} /> Clave
                      </button>
                      {!isSelf && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(u)}
                            className={`rounded-xl text-xs !py-1 !px-2.5 border transition-colors ${
                              u.isActive
                                ? "border-amber-500/40 text-amber-600 dark:text-amber-300 hover:bg-amber-500/10"
                                : "border-emerald-500/40 text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/10"
                            }`}
                          >
                            {u.isActive ? "Desactivar" : "Reactivar"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(u)}
                            className="btn-icon !w-7 !h-7 hover:!text-danger"
                            title="Eliminar usuario"
                          >
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {resettingId === u.id && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
                      <input
                        value={resetPassword}
                        onChange={(e) => setResetPassword(e.target.value)}
                        placeholder="Nueva contraseña (mín. 6 caracteres)"
                        className="input flex-1 min-w-[180px] rounded-xl text-xs !py-1.5"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveResetPassword(u)}
                        disabled={resetPassword.length < 6}
                        className="btn-primary rounded-xl text-xs !py-1.5 !px-3 disabled:opacity-50"
                      >
                        Guardar clave
                      </button>
                      <button
                        type="button"
                        onClick={() => setResettingId(null)}
                        className="btn-ghost rounded-xl text-xs !py-1.5 !px-2.5"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function CustomFieldsSettings() {
  const [fields, setFields] = useState<any[]>([]);
  const [form, setForm] = useState({ label: "", key: "", type: "text", required: false, active: true });

  useEffect(() => { fetchFields(); }, []);

  async function fetchFields() {
    try { const { data }: any = await api.get("/api/custom-fields"); setFields(data.fields || []); } catch {}
  }

  async function handleCreate() {
    try {
      await api.post("/api/custom-fields", form);
      setForm({ label: "", key: "", type: "text", required: false, active: true });
      fetchFields();
    } catch (e: any) { alert(e.response?.data?.error || "Error"); }
  }

  async function handleDelete(id: string) {
    if (!confirm("Eliminar campo?")) return;
    try { await api.delete(`/api/custom-fields/${id}`); fetchFields(); } catch {}
  }

  return (
    <div className="max-w-2xl">
      <div className="card mb-6">
        <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text-primary)" }}>Nuevo Campo</h3>
        <div className="space-y-3">
          <input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} className="input" placeholder="Label (ej: Numero de documento)" />
          <input value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} className="input" placeholder="Key (ej: documento)" />
          <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}
            className="input" style={{ color: "var(--text-primary)", background: "var(--bg-card)" }}>
            <option value="text">Texto</option>
            <option value="number">Numero</option>
            <option value="date">Fecha</option>
            <option value="select">Select</option>
          </select>
          <div className="flex items-center gap-2">
            <input type="checkbox" id="cfRequired" checked={form.required} onChange={(e) => setForm({ ...form, required: e.target.checked })} />
            <label htmlFor="cfRequired" className="text-sm" style={{ color: "var(--text-secondary)" }}>Requerido</label>
          </div>
          <button onClick={handleCreate} disabled={!form.label || !form.key} className="btn-primary disabled:opacity-50">
            <Plus size={16} /> Crear Campo
          </button>
        </div>
      </div>

      <div className="card">
        <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text-primary)" }}>Campos Personalizados</h3>
        {fields.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--text-tertiary)" }}>Sin campos.</p>
        ) : (
          <div className="space-y-2">
            {fields.map((f) => (
              <div key={f.id} className="p-3 rounded-lg flex items-center justify-between" style={{ background: "var(--bg-muted)" }}>
                <div>
                  <span className="font-medium text-sm" style={{ color: "var(--text-primary)" }}>{f.label}</span>
                  <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>{f.key} ({f.type}){f.required ? " - Requerido" : ""}</p>
                </div>
                <button onClick={() => handleDelete(f.id)} className="btn-secondary text-xs px-2 py-1" style={{ color: "var(--danger)" }}><Trash2 size={12} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function WebhookSettings() {
  const { t, i18n } = useTranslation();
  const [config, setConfig] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [selectedActions, setSelectedActions] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  const baseUrl = window.location.origin;

  const actions = [
    { key: "create_contact", label: t("settings.webhooks.actions.create_contact") },
    { key: "update_contact", label: t("settings.webhooks.actions.update_contact") },
    { key: "create_deal", label: t("settings.webhooks.actions.create_deal") },
    { key: "move_deal", label: t("settings.webhooks.actions.move_deal") },
    { key: "add_score", label: t("settings.webhooks.actions.add_score") },
    { key: "send_template", label: t("settings.webhooks.actions.send_template") },
    { key: "add_note", label: t("settings.webhooks.actions.add_note") },
    { key: "add_tags", label: t("settings.webhooks.actions.add_tags") },
  ];

  useEffect(() => { fetchConfig(); }, []);

  async function fetchConfig() {
    setLoading(true);
    try {
      const { data } = await api.get("/api/webhooks/config");
      setConfig(data);
      if (data.allowedActions) setSelectedActions(data.allowedActions);
    } catch {} finally { setLoading(false); }
  }

  async function handleToggle() {
    setSaving(true);
    try {
      await api.put("/api/webhooks/config", { isEnabled: !config.isEnabled });
      fetchConfig();
    } finally { setSaving(false); }
  }

  async function handleSaveActions() {
    setSaving(true);
    try {
      await api.put("/api/webhooks/config", { allowedActions: selectedActions });
      fetchConfig();
    } finally { setSaving(false); }
  }

  async function handleRegenerate() {
    if (!confirm("Esto invalidara el secret actual. Continuar?")) return;
    setSaving(true);
    try {
      const { data } = await api.post("/api/webhooks/regenerate-secret");
      setNewSecret(data.secret);
      fetchConfig();
    } finally { setSaving(false); }
  }

  function toggleAction(key: string) {
    setSelectedActions((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }

  return (
    <div className="max-w-2xl">
      {loading ? (
        <div className="card"><p className="text-sm" style={{ color: "var(--text-tertiary)" }}>{t("common.loading")}</p></div>
      ) : (
        <>
          <div className="card mb-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Webhook size={24} style={{ color: config?.isEnabled ? "var(--accent)" : "var(--text-tertiary)" }} />
                <div>
                  <p className="font-medium" style={{ color: "var(--text-primary)" }}>
                    {config?.configured ? t("settings.webhooks.configured") : t("settings.webhooks.not_configured")}
                  </p>
                  <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>
                    {config?.isEnabled ? t("settings.webhooks.active") : t("settings.webhooks.disabled")}
                    {config?.lastTriggered && ` · ${t("settings.webhooks.last_trigger")}: ${new Date(config.lastTriggered).toLocaleString(i18n.language === "pt-BR" ? "pt-BR" : "es")}`}
                    {(config?.triggerCount > 0) && ` · ${config.triggerCount} ${t("settings.webhooks.triggers")}`}
                  </p>
                </div>
              </div>
              {config?.configured && (
                <button onClick={handleToggle} disabled={saving}
                  className="btn-secondary text-xs px-3 py-1.5 flex items-center gap-1.5">
                  {config.isEnabled ? <><PowerOff size={14} />{t("settings.webhooks.deactivate")}</> : <><Power size={14} />{t("settings.webhooks.activate")}</>}
                </button>
              )}
            </div>
          </div>

          <div className="card mb-6">
            <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text-primary)" }}>{t("settings.webhooks.secret_key")}</h3>
            {newSecret ? (
              <div className="p-4 rounded-lg mb-4" style={{ border: "2px solid var(--accent)", background: "var(--accent-muted)" }}>
                <p className="text-sm font-semibold mb-1" style={{ color: "var(--accent)" }}>{t("settings.webhooks.new_secret")}</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 p-2 rounded text-[11px] break-all" style={{ background: "var(--bg-card)", color: "var(--text-primary)" }}>{newSecret}</code>
                  <button onClick={() => { navigator.clipboard.writeText(newSecret); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
                    className="btn-secondary px-2 py-1.5">
                    {copied ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                </div>
                <p className="text-xs mt-2" style={{ color: "var(--warning)" }}>{t("settings.webhooks.secret_warning")}</p>
              </div>
            ) : config?.configured ? (
              <div className="flex gap-2 mb-4">
                <button onClick={handleRegenerate} disabled={saving}
                  className="btn-secondary text-xs px-2 py-1.5 flex items-center gap-1.5">
                  <RefreshCw size={14} /> {saving ? t("settings.webhooks.generating") : t("settings.webhooks.regenerate")}
                </button>
              </div>
            ) : (
              <button onClick={handleRegenerate} disabled={saving}
                className="btn-primary text-sm disabled:opacity-50 flex items-center gap-1.5">
                <Plus size={16} /> {t("settings.webhooks.generate")}
              </button>
            )}
          </div>

          {config?.configured && (
            <div className="card mb-6">
              <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text-primary)" }}>{t("settings.webhooks.allowed_actions")}</h3>
              <div className="space-y-2 mb-4">
                {actions.map((a) => (
                  <label key={a.key} className="flex items-center gap-2 p-2 rounded cursor-pointer" style={{ background: "var(--bg-muted)" }}>
                    <input type="checkbox" checked={selectedActions.includes(a.key)} onChange={() => toggleAction(a.key)} />
                    <span className="text-sm" style={{ color: "var(--text-primary)" }}>{a.label}</span>
                    <code className="text-xs ml-auto" style={{ color: "var(--text-tertiary)" }}>{a.key}</code>
                  </label>
                ))}
              </div>
              <button onClick={handleSaveActions} disabled={saving || selectedActions.length === 0}
                className="btn-primary disabled:opacity-50">
                <Save size={16} /> {t("common.save")} {t("common.actions")}
              </button>
            </div>
          )}

          <div className="card">
            <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text-primary)" }}>{t("settings.webhooks.how_to")}</h3>
            <div className="space-y-4">
              <div>
                <p className="text-sm font-medium mb-1" style={{ color: "var(--text-secondary)" }}>{t("settings.webhooks.url_label")}</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 p-2 rounded text-[11px] break-all" style={{ background: "var(--bg-muted)", color: "var(--text-primary)" }}>
                    {baseUrl}/api/webhooks/trigger
                  </code>
                  <button onClick={() => { navigator.clipboard.writeText(`${baseUrl}/api/webhooks/trigger`); }}
                    className="btn-secondary px-2 py-1.5"><Copy size={14} /></button>
                </div>
              </div>
              <div>
                <p className="text-sm font-medium mb-1" style={{ color: "var(--text-secondary)" }}>{t("settings.webhooks.body_format")}</p>
                <pre className="p-3 rounded text-[11px] leading-relaxed overflow-x-auto" style={{ background: "var(--bg-muted)", color: "var(--text-primary)" }}>
{`{
  "orgId": "TU_ORG_ID",
  "secret": "wh_...",
  "action": "create_deal",
  "payload": {
    "contactPhone": "595981234567",
    "title": "Nuevo deal desde formulario",
    "value": 1500,
    "priority": "HIGH"
  }
}`}
                </pre>
              </div>
              <div>
                <p className="text-sm font-medium mb-1" style={{ color: "var(--text-secondary)" }}>{t("settings.webhooks.n8n_step")}</p>
                <ul className="text-xs space-y-1" style={{ color: "var(--text-tertiary)" }}>
                  <li>Method: POST</li>
                  <li>URL: {baseUrl}/api/webhooks/trigger</li>
                  <li>Headers: Content-Type: application/json</li>
                  <li>Body: JSON con orgId, secret, action, payload</li>
                </ul>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function TelegramSettings() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [detectingAlerts, setDetectingAlerts] = useState(false);
  const [detectingOrders, setDetectingOrders] = useState(false);
  const [testingAlerts, setTestingAlerts] = useState(false);
  const [testingOrders, setTestingOrders] = useState(false);
  const [botToken, setBotToken] = useState("");
  const [ordersBotToken, setOrdersBotToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [showOrdersToken, setShowOrdersToken] = useState(false);
  const [chatIdsText, setChatIdsText] = useState("");
  const [ordersChatIdsText, setOrdersChatIdsText] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [notifyEscalations, setNotifyEscalations] = useState(true);
  const [notifyOrders, setNotifyOrders] = useState(true);
  const [notifySla, setNotifySla] = useState(true);
  const [alertCooldownMinutes, setAlertCooldownMinutes] = useState(60);
  const [meta, setMeta] = useState<{
    configured: boolean;
    hasToken: boolean;
    envTokenConfigured: boolean;
    tokenMasked: string;
    botUsername: string;
    ordersConfigured: boolean;
    ordersHasToken: boolean;
    ordersTokenMasked: string;
    ordersBotUsername: string;
  }>({
    configured: false,
    hasToken: false,
    envTokenConfigured: false,
    tokenMasked: "",
    botUsername: "",
    ordersConfigured: false,
    ordersHasToken: false,
    ordersTokenMasked: "",
    ordersBotUsername: "",
  });
  const [detectedAlertsChats, setDetectedAlertsChats] = useState<
    { chatId: string; type: string; title: string; username?: string; lastText?: string }[]
  >([]);
  const [detectedOrdersChats, setDetectedOrdersChats] = useState<
    { chatId: string; type: string; title: string; username?: string; lastText?: string }[]
  >([]);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    loadConfig();
  }, []);

  function applyConfigMeta(data: any) {
    setMeta({
      configured: !!data.configured,
      hasToken: !!data.hasToken,
      envTokenConfigured: !!data.envTokenConfigured,
      tokenMasked: data.tokenMasked || "",
      botUsername: data.botUsername || "",
      ordersConfigured: !!data.ordersConfigured,
      ordersHasToken: !!data.ordersHasToken,
      ordersTokenMasked: data.ordersTokenMasked || "",
      ordersBotUsername: data.ordersBotUsername || "",
    });
    setChatIdsText(Array.isArray(data.chatIds) ? data.chatIds.join(", ") : "");
    setOrdersChatIdsText(Array.isArray(data.ordersChatIds) ? data.ordersChatIds.join(", ") : "");
    setEnabled(data.enabled !== false);
    setNotifyEscalations(data.notifyEscalations !== false);
    setNotifyOrders(data.notifyOrders !== false);
    setNotifySla(data.notifySla !== false);
    setAlertCooldownMinutes(Number(data.alertCooldownMinutes) || 60);
  }

  async function loadConfig() {
    setLoading(true);
    try {
      const { data } = await api.get("/api/telegram/config");
      applyConfigMeta(data);
    } catch {
      setNotice({ ok: false, text: "No se pudo cargar la configuracion de Telegram." });
    } finally {
      setLoading(false);
    }
  }

  function appendChatId(chatId: string, target: "alerts" | "orders") {
    const currentText = target === "orders" ? ordersChatIdsText : chatIdsText;
    const existing = currentText
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!existing.includes(chatId)) {
      const next = [...existing, chatId].join(", ");
      if (target === "orders") setOrdersChatIdsText(next);
      else setChatIdsText(next);
    }
  }

  async function handleSave() {
    setSaving(true);
    setNotice(null);
    try {
      const { data } = await api.put("/api/telegram/config", {
        ...(botToken.trim() ? { botToken: botToken.trim() } : {}),
        ...(ordersBotToken.trim() ? { ordersBotToken: ordersBotToken.trim() } : {}),
        chatIds: chatIdsText,
        ordersChatIds: ordersChatIdsText,
        enabled,
        notifyEscalations,
        notifyOrders,
        notifySla,
        alertCooldownMinutes,
      });
      setBotToken("");
      setOrdersBotToken("");
      applyConfigMeta(data);
      setNotice({ ok: true, text: "Configuracion de Telegram guardada." });
    } catch (err: any) {
      setNotice({ ok: false, text: err.response?.data?.error || "Error al guardar Telegram" });
    } finally {
      setSaving(false);
    }
  }

  async function handleDetectChats(channel: "alerts" | "orders") {
    const setDetect = channel === "orders" ? setDetectingOrders : setDetectingAlerts;
    const tokenInput = channel === "orders" ? ordersBotToken.trim() : botToken.trim();
    const fallbackUsername = channel === "orders" ? meta.ordersBotUsername : meta.botUsername;
    setDetect(true);
    setNotice(null);
    try {
      const { data } = await api.post("/api/telegram/detect-chats", {
        channel,
        ...(tokenInput ? { botToken: tokenInput } : {}),
      });
      if (data.bot?.username) {
        setMeta((prev) =>
          channel === "orders"
            ? { ...prev, ordersBotUsername: data.bot.username, ordersHasToken: true }
            : { ...prev, botUsername: data.bot.username, hasToken: true },
        );
      }
      const list = Array.isArray(data.chats) ? data.chats : [];
      if (channel === "orders") setDetectedOrdersChats(list);
      else setDetectedAlertsChats(list);
      if (!list.length) {
        setNotice({
          ok: false,
          text: `No se detectaron mensajes recientes. Escribele "hola" a @${data.bot?.username || fallbackUsername || "tu_bot"} desde Telegram y vuelve a intentar.`,
        });
      }
    } catch (err: any) {
      setNotice({ ok: false, text: err.response?.data?.error || "No se pudieron detectar chats" });
    } finally {
      setDetect(false);
    }
  }

  async function handleTest(channel: "alerts" | "orders") {
    const setTest = channel === "orders" ? setTestingOrders : setTestingAlerts;
    const tokenInput = channel === "orders" ? ordersBotToken.trim() : botToken.trim();
    const idsText = channel === "orders" ? (ordersChatIdsText.trim() || chatIdsText) : chatIdsText;
    setTest(true);
    setNotice(null);
    try {
      const { data } = await api.post("/api/telegram/test", {
        channel,
        ...(tokenInput ? { botToken: tokenInput } : {}),
        chatIds: idsText,
      });
      setNotice({ ok: true, text: `Prueba (${channel === "orders" ? "Bot de Pedidos" : "Bot de Atencion"}) enviada a ${data.sent} chat(s).` });
    } catch (err: any) {
      setNotice({ ok: false, text: err.response?.data?.error || "No se pudo enviar la prueba" });
    } finally {
      setTest(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 text-sm text-ink-3">
        <Loader2 className="h-4 w-4 animate-spin" /> Cargando Telegram...
      </div>
    );
  }

  return (
    <div className="max-w-2xl space-y-5">
      {/* Card 1: Bot de Pedidos (Prioridad) */}
      <div className="card rounded-2xl p-5 space-y-4 border border-emerald-500/30">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Check className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-ink">Bot de Pedidos (Prioridad)</h3>
              <p className="text-xs text-ink-3">Recibe unicamente pedidos confirmados y la planilla diaria de reparto, separado de las consultas.</p>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-medium ${
              meta.ordersConfigured
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : meta.ordersHasToken
                  ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  : "bg-slate-500/15 text-ink-3"
            }`}
          >
            {meta.ordersConfigured ? "Activo" : meta.ordersHasToken ? "Falta Chat ID (usa el general)" : "Sin configurar"}
          </span>
        </div>

        {meta.ordersBotUsername && (
          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="text-ink-3">Bot de Pedidos: </span>
              <span className="font-mono font-semibold text-ink">@{meta.ordersBotUsername}</span>
              {meta.ordersTokenMasked && <span className="ml-2 font-mono text-ink-3">({meta.ordersTokenMasked})</span>}
            </div>
            <a
              href={`https://t.me/${meta.ordersBotUsername}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
            >
              Abrir @{meta.ordersBotUsername} <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-ink-2 mb-1">
            Token del Bot de Pedidos {meta.ordersHasToken ? "(ya configurado — dejar vacio para conservar)" : ""}
          </label>
          <div className="relative">
            <input
              type={showOrdersToken ? "text" : "password"}
              value={ordersBotToken}
              onChange={(e) => setOrdersBotToken(e.target.value)}
              placeholder={meta.ordersHasToken ? `Token guardado (${meta.ordersTokenMasked})` : "9044568452:AAF..."}
              className="input w-full rounded-xl font-mono text-sm pr-10"
            />
            <button
              type="button"
              onClick={() => setShowOrdersToken((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink"
            >
              {showOrdersToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="block text-xs font-medium text-ink-2">
              Chat IDs de Pedidos (si queda vacio usa los chats generales)
            </label>
            <button
              type="button"
              onClick={() => handleDetectChats("orders")}
              disabled={detectingOrders || (!meta.ordersHasToken && !ordersBotToken.trim())}
              className="btn-secondary rounded-xl text-xs !py-1.5 !px-3 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {detectingOrders ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Detectar chats (1 clic)
            </button>
          </div>
          <input
            value={ordersChatIdsText}
            onChange={(e) => setOrdersChatIdsText(e.target.value)}
            placeholder="Opcional: Chat IDs especificos para pedidos"
            className="input w-full rounded-xl font-mono text-sm"
          />
          <p className="text-[11px] text-ink-3">
            Tip: abri @{meta.ordersBotUsername || "tu_bot_pedidos"} en Telegram y envia "/start" o "hola"; luego toca "Detectar chats" y "+ Agregar".
          </p>
        </div>

        {detectedOrdersChats.length > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
            <p className="text-xs font-semibold text-ink">Chats detectados en Bot de Pedidos</p>
            <div className="space-y-1.5">
              {detectedOrdersChats.map((ch) => (
                <div key={ch.chatId} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-ink truncate">
                      {ch.title} {ch.username ? `(@${ch.username})` : ""}
                    </p>
                    <p className="font-mono text-[11px] text-ink-3">
                      ID: {ch.chatId} · {ch.type}{ch.lastText ? ` · "${ch.lastText}"` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => appendChatId(ch.chatId, "orders")}
                    className="btn-secondary rounded-lg text-xs !py-1 !px-2.5 flex-shrink-0"
                  >
                    + Agregar
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => handleTest("orders")}
            disabled={testingOrders || (!meta.ordersHasToken && !ordersBotToken.trim())}
            className="btn-secondary rounded-xl text-xs disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Send className="h-3.5 w-3.5" />
            {testingOrders ? "Enviando..." : "Probar Bot de Pedidos"}
          </button>
        </div>
      </div>

      {/* Card 2: Bot de Atención y Control Anti-Spam */}
      <div className="card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400 flex items-center justify-center">
              <Bell className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-ink">Bot de Atencion y Anti-Spam</h3>
              <p className="text-xs text-ink-3">Avisa cuando un cliente necesita atencion humana, con enfriamiento anti-repeticion por cliente.</p>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-medium ${
              meta.configured
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : meta.hasToken
                  ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
            }`}
          >
            {meta.configured ? "Activo" : meta.hasToken ? "Falta Chat ID" : "Sin token"}
          </span>
        </div>

        {meta.botUsername && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="text-ink-3">Bot conectado: </span>
              <span className="font-mono font-semibold text-ink">@{meta.botUsername}</span>
              {meta.tokenMasked && <span className="ml-2 font-mono text-ink-3">({meta.tokenMasked})</span>}
            </div>
            <a
              href={`https://t.me/${meta.botUsername}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-violet-600 dark:text-violet-400 hover:underline"
            >
              Abrir @{meta.botUsername} <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-ink-2 mb-1">
            Bot Token {meta.hasToken ? "(ya configurado — dejar vacio para conservar)" : ""}
          </label>
          <div className="relative">
            <input
              type={showToken ? "text" : "password"}
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              placeholder={meta.hasToken ? `Token guardado (${meta.tokenMasked})` : "123456789:AAF..."}
              className="input w-full rounded-xl font-mono text-sm pr-10"
            />
            <button
              type="button"
              onClick={() => setShowToken((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink"
            >
              {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="block text-xs font-medium text-ink-2">
              Chat IDs destino (separados por coma — vendedora, grupo o vos)
            </label>
            <button
              type="button"
              onClick={() => handleDetectChats("alerts")}
              disabled={detectingAlerts || (!meta.hasToken && !botToken.trim())}
              className="btn-secondary rounded-xl text-xs !py-1.5 !px-3 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {detectingAlerts ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Detectar chats (1 clic)
            </button>
          </div>
          <input
            value={chatIdsText}
            onChange={(e) => setChatIdsText(e.target.value)}
            placeholder="Ej: 123456789, -100987654321"
            className="input w-full rounded-xl font-mono text-sm"
          />
          <p className="text-[11px] text-ink-3">
            Tip: tu vendedora abre @{meta.botUsername || "tu_bot"} en Telegram y envia "hola"; luego tocas "Detectar chats" y "+ Agregar".
          </p>
        </div>

        {detectedAlertsChats.length > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
            <p className="text-xs font-semibold text-ink">Chats detectados recientemente</p>
            <div className="space-y-1.5">
              {detectedAlertsChats.map((ch) => (
                <div key={ch.chatId} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-ink truncate">
                      {ch.title} {ch.username ? `(@${ch.username})` : ""}
                    </p>
                    <p className="font-mono text-[11px] text-ink-3">
                      ID: {ch.chatId} · {ch.type}{ch.lastText ? ` · "${ch.lastText}"` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => appendChatId(ch.chatId, "alerts")}
                    className="btn-secondary rounded-lg text-xs !py-1 !px-2.5 flex-shrink-0"
                  >
                    + Agregar
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <label className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs text-ink cursor-pointer">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span>Alertas activas</span>
          </label>
          <label className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs text-ink cursor-pointer">
            <input type="checkbox" checked={notifyEscalations} onChange={(e) => setNotifyEscalations(e.target.checked)} />
            <span>Derivaciones a vendedora</span>
          </label>
          <label className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs text-ink cursor-pointer">
            <input type="checkbox" checked={notifyOrders} onChange={(e) => setNotifyOrders(e.target.checked)} />
            <span>Pedidos confirmados</span>
          </label>
          <label className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs text-ink cursor-pointer">
            <input type="checkbox" checked={notifySla} onChange={(e) => setNotifySla(e.target.checked)} />
            <span>Recordatorio si demoran &gt;30 min</span>
          </label>
        </div>

        {/* Anti-spam por cliente */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
          <label className="block text-xs font-semibold text-ink-2">
            Anti-spam por cliente (minutos entre alertas repetidas)
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="number"
              min={5}
              max={240}
              value={alertCooldownMinutes}
              onChange={(e) => setAlertCooldownMinutes(Math.max(5, Math.min(240, Number(e.target.value) || 60)))}
              className="input w-24 rounded-xl font-mono text-sm"
            />
            {[15, 30, 60, 120].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setAlertCooldownMinutes(m)}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                  alertCooldownMinutes === m
                    ? "border-violet-500 bg-violet-600 text-white"
                    : "border-slate-200 dark:border-slate-700 text-ink-2 hover:border-violet-400"
                }`}
              >
                {m} min
              </button>
            ))}
          </div>
          <p className="text-[11px] text-ink-3">
            Maximo 1 alerta de atencion por cliente dentro de este tiempo, hasta que una vendedora responda.
          </p>
        </div>

        {notice && (
          <div
            className={`rounded-xl px-3 py-2 text-xs ${
              notice.ok
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
            }`}
          >
            {notice.text}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="btn-primary rounded-xl text-sm disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Save className="h-4 w-4" />
            {saving ? "Guardando..." : "Guardar configuracion"}
          </button>
          <button
            type="button"
            onClick={() => handleTest("alerts")}
            disabled={testingAlerts || !chatIdsText.trim()}
            className="btn-secondary rounded-xl text-sm disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Send className="h-4 w-4" />
            {testingAlerts ? "Enviando..." : "Probar bot de atencion"}
          </button>
        </div>
      </div>
    </div>
  );
}

interface EncomiendaProofItemUI {
  id: string;
  imageUrl: string;
  city?: string;
  caption?: string;
  active: boolean;
  createdAt: string;
}

function EncomiendaProofsSettings() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [maxPhotosPerChat, setMaxPhotosPerChat] = useState(4);
  const [items, setItems] = useState<EncomiendaProofItemUI[]>([]);
  const [uploadCity, setUploadCity] = useState("");
  const [uploadCaption, setUploadCaption] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const mediaBase = import.meta.env.VITE_API_URL || "";

  useEffect(() => {
    loadProofs();
  }, []);

  async function loadProofs() {
    setLoading(true);
    try {
      const { data } = await api.get("/api/encomienda-proofs");
      setEnabled(data.enabled !== false);
      setMaxPhotosPerChat(Number(data.maxPhotosPerChat) || 4);
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch {
      setNotice({ ok: false, text: "No se pudieron cargar las fotos de encomiendas." });
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveSettings() {
    setSaving(true);
    setNotice(null);
    try {
      const { data } = await api.put("/api/encomienda-proofs/settings", { enabled, maxPhotosPerChat });
      setEnabled(data.enabled !== false);
      setMaxPhotosPerChat(Number(data.maxPhotosPerChat) || 4);
      setNotice({ ok: true, text: "Configuración guardada. El bot ya usa estas fotos para generar confianza." });
    } catch (err: any) {
      setNotice({ ok: false, text: err.response?.data?.error || "Error guardando ajustes" });
    } finally {
      setSaving(false);
    }
  }

  async function handleFilesUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploading(true);
    setNotice(null);
    let uploaded = 0;
    let lastErr = "";
    for (const file of files) {
      const fd = new FormData();
      fd.append("file", file);
      if (uploadCity.trim()) fd.append("city", uploadCity.trim());
      if (uploadCaption.trim()) fd.append("caption", uploadCaption.trim());
      try {
        await api.post("/api/encomienda-proofs/upload", fd, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        uploaded += 1;
      } catch (err: any) {
        lastErr = err.response?.data?.error || "Error subiendo imagen";
      }
    }
    e.target.value = "";
    setUploadCity("");
    setUploadCaption("");
    await loadProofs();
    if (uploaded > 0) {
      setNotice({
        ok: true,
        text: `${uploaded} ${uploaded === 1 ? "foto agregada" : "fotos agregadas"} correctamente.`,
      });
    } else if (lastErr) {
      setNotice({ ok: false, text: lastErr });
    }
    setUploading(false);
  }

  async function toggleItemActive(item: EncomiendaProofItemUI) {
    try {
      const { data } = await api.put(`/api/encomienda-proofs/${item.id}`, { active: !item.active });
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch {}
  }

  async function deleteItem(itemId: string) {
    if (!confirm("¿Eliminar esta foto de encomienda?")) return;
    try {
      const { data } = await api.delete(`/api/encomienda-proofs/${itemId}`);
      setItems(Array.isArray(data.items) ? data.items : []);
      setNotice({ ok: true, text: "Foto eliminada." });
    } catch {
      setNotice({ ok: false, text: "No se pudo eliminar la foto." });
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 text-sm text-ink-3">
        <Loader2 className="h-4 w-4 animate-spin" /> Cargando pruebas de encomiendas...
      </div>
    );
  }

  return (
    <div className="max-w-4xl space-y-5">
      {/* Card 1: Configuracion automatica */}
      <div className="card rounded-2xl p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-300 flex items-center justify-center flex-shrink-0">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-ink">Pruebas de Encomiendas Pasadas (Confianza Interior)</h3>
            <p className="text-xs text-ink-3 mt-0.5">
              Cuando un cliente del interior dude de transferir antes, pida referencias o desconfíe, el bot le envía automáticamente fotos reales de paquetes y boletas anteriores (máximo 1 vez por chat, priorizando su ciudad).
            </p>
          </div>
        </div>

        <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 cursor-pointer">
          <div>
            <p className="text-sm font-medium text-ink">Enviar fotos automáticamente cuando un cliente del interior duda o pide referencias</p>
            <p className="text-xs text-ink-3">Ayuda a cerrar encomiendas con pago previo sin pasar todo a una vendedora.</p>
          </div>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-4 w-4 accent-violet-600"
          />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-ink-2">Cantidad de fotos por envío de confianza</p>
            <div className="flex flex-wrap gap-1.5">
              {[1, 2, 3, 4].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setMaxPhotosPerChat(n)}
                  className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                    maxPhotosPerChat === n
                      ? "border-violet-500 bg-violet-600 text-white"
                      : "border-slate-200 dark:border-slate-700 text-ink-2 hover:border-violet-400"
                  }`}
                >
                  {n} {n === 1 ? "foto" : "fotos"}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={handleSaveSettings}
            disabled={saving}
            className="btn-primary rounded-xl text-sm disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Save className="h-4 w-4" />
            {saving ? "Guardando..." : "Guardar ajustes"}
          </button>
        </div>
      </div>

      {/* Card 2: Subir fotos */}
      <div className="card rounded-2xl p-5 space-y-4">
        <h3 className="text-base font-semibold text-ink">Subir fotos de encomiendas despachadas</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1">Ciudad destino (opcional)</label>
            <input
              value={uploadCity}
              onChange={(e) => setUploadCity(e.target.value)}
              placeholder="Ej: Concepción, Encarnación, Ciudad del Este"
              className="input w-full rounded-xl text-sm"
            />
            <p className="text-[11px] text-ink-3 mt-1">Si el cliente es de esa ciudad, el bot prioriza esta foto.</p>
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1">Descripción / pie de foto (opcional)</label>
            <input
              value={uploadCaption}
              onChange={(e) => setUploadCaption(e.target.value)}
              placeholder="Ej: Encomienda despachada por NSA"
              className="input w-full rounded-xl text-sm"
            />
          </div>
        </div>

        <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-dashed border-violet-500/50 bg-violet-500/5 hover:bg-violet-500/10 text-sm font-medium text-violet-600 dark:text-violet-300 cursor-pointer transition-colors">
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          <span>{uploading ? "Subiendo fotos..." : "Elegir una o varias fotos (JPG, PNG, WEBP)"}</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            disabled={uploading}
            onChange={handleFilesUpload}
            className="hidden"
          />
        </label>

        <p className="text-[11.5px] text-amber-600 dark:text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
          Consejo de privacidad: recortá o tapá números de teléfono o C.I. de otros clientes en las guías antes de subirlas.
        </p>

        {notice && (
          <div
            className={`rounded-xl px-3 py-2 text-xs ${
              notice.ok
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
            }`}
          >
            {notice.text}
          </div>
        )}
      </div>

      {/* Card 3: Galeria */}
      <div className="card rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-ink">Fotos cargadas ({items.length})</h3>
          <span className="text-xs text-ink-3">
            {items.filter((i) => i.active).length} activas
          </span>
        </div>

        {items.length === 0 ? (
          <p className="text-sm text-ink-3 py-4 text-center">
            Todavía no subiste fotos de encomiendas. Subí 4 o más fotos de paquetes/boletas arriba para que el bot las envíe cuando un cliente del interior dude.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((item) => (
              <div
                key={item.id}
                className={`rounded-2xl border overflow-hidden flex flex-col ${
                  item.active
                    ? "border-slate-200 dark:border-slate-800 bg-[var(--bg-surface)]"
                    : "border-slate-200/60 dark:border-slate-800/60 opacity-60"
                }`}
              >
                <div className="aspect-[4/3] bg-slate-100 dark:bg-slate-900 overflow-hidden relative">
                  <img
                    src={`${mediaBase}${item.imageUrl}`}
                    alt={item.caption || item.city || "Encomienda enviada"}
                    className="w-full h-full object-cover"
                  />
                  {item.city && (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[11px] font-medium bg-black/70 text-white">
                      {item.city}
                    </span>
                  )}
                </div>
                <div className="p-3 space-y-2.5 flex-1 flex flex-col justify-between">
                  <p className="text-xs text-ink-2 line-clamp-2">
                    {item.caption || (item.city ? `Encomienda enviada a ${item.city}` : "Encomienda despachada")}
                  </p>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => toggleItemActive(item)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border ${
                        item.active
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                          : "border-slate-300 dark:border-slate-700 text-ink-3"
                      }`}
                    >
                      {item.active ? "Activa" : "Pausada"}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteItem(item.id)}
                      className="px-2.5 py-1 rounded-lg text-xs border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Eliminar
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
