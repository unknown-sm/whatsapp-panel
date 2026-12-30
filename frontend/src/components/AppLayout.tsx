import { useState, useEffect } from "react";
import { Outlet, Link, useLocation } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import { useTranslation } from "react-i18next";
import { useAgentChatStore } from "../store/agentChatStore";
import api from "../services/api";
import ThemeToggle from "./ThemeToggle";
import AgentChatPanel from "./AgentChatPanel";
import {
  LayoutDashboard, Bot, MessageSquare, Clock, Settings, LogOut,
  KanbanSquare, Target, Megaphone, BarChart3, FileText,
  FlaskConical, Send, Star, ClipboardList, Globe, MessageCircle, Webhook, Tag, Plus,
  Bell, Check, ExternalLink, Loader2, X, Users, Download, Copy,
} from "lucide-react";

const languages: Record<string, { label: string; flag: string }> = {
  es: { label: "ES", flag: "\ud83c\uddea\ud83c\uddf8" },
  "pt-BR": { label: "PT", flag: "\ud83c\udde7\ud83c\uddf7" },
  en: { label: "EN", flag: "\ud83c\uddec\ud83c\udde7" },
};

export default function AppLayout() {
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [headerLangOpen, setHeaderLangOpen] = useState(false);
  const location = useLocation();
  const { user, logout } = useAuthStore();
  const { t, i18n } = useTranslation();
  const { unreadTotal, open: openChat, fetchUnread, connectSocket, disconnectSocket } = useAgentChatStore();
  const [tgStatus, setTgStatus] = useState<{
    available: boolean;
    botUsername: string;
    subscribed: boolean;
    chatTitle: string | null;
    ordersAvailable?: boolean;
    ordersBotUsername?: string | null;
    ordersSubscribed?: boolean;
  } | null>(null);
  const [tgModalOpen, setTgModalOpen] = useState(false);
  const [tgLink, setTgLink] = useState<{
    deepLink: string;
    tgAppLink?: string;
    code: string;
    botUsername: string;
    ordersBotUsername?: string;
    ordersDeepLink?: string;
    ordersTgAppLink?: string;
  } | null>(null);
  const [tgLoading, setTgLoading] = useState(false);
  const [tgConfirming, setTgConfirming] = useState(false);
  const [tgNotice, setTgNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [tgCopiedBot, setTgCopiedBot] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const isMobileDevice =
    typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  useEffect(() => {
    const onBeforeInstall = (e: any) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function handleInstallPwa() {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice?.outcome === "accepted") {
        setInstallPrompt(null);
      }
    } catch {}
  }

  useEffect(() => {
    const token = localStorage.getItem("token");
    if (token) {
      connectSocket(token);
      fetchUnread();
      api.get("/api/telegram/agent-status")
        .then(({ data }) => setTgStatus(data))
        .catch(() => {});
    }
    return () => disconnectSocket();
  }, []);

  useEffect(() => {
    if (!tgModalOpen || !tgLink || tgStatus?.subscribed) return;
    let cancelled = false;

    const refreshStatus = () => {
      api.get("/api/telegram/agent-status")
        .then(({ data }) => {
          if (cancelled || !data?.subscribed) return;
          setTgStatus(data);
          setTgNotice({
            ok: true,
            text: "¡Listo! Tus alertas en Telegram ya quedaron activas automáticamente.",
          });
        })
        .catch(() => {});
    };

    const timer = window.setInterval(refreshStatus, 3000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") refreshStatus();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [tgModalOpen, tgLink, tgStatus?.subscribed]);

  async function openTelegramModal() {
    setTgModalOpen(true);
    setTgNotice(null);
    setTgLink(null);
    setTgLoading(true);
    try {
      const { data } = await api.post("/api/telegram/agent-link");
      setTgLink(data);
    } catch (err: any) {
      setTgNotice({
        ok: false,
        text: err.response?.data?.error || "El administrador todavía no conectó el bot de Telegram.",
      });
    } finally {
      setTgLoading(false);
    }
  }

  async function confirmTelegramAlerts() {
    if (!tgLink?.code || tgConfirming) return;
    setTgConfirming(true);
    setTgNotice(null);
    try {
      const { data } = await api.post("/api/telegram/agent-confirm", { code: tgLink.code });
      if (data?.ok) {
        setTgStatus((curr) => ({
          available: true,
          botUsername: tgLink.botUsername || curr?.botUsername || "",
          subscribed: true,
          chatTitle: data.chatTitle || null,
        }));
        setTgNotice({
          ok: true,
          text: "¡Listo! Tus alertas en Telegram ya quedaron activas.",
        });
      } else {
        setTgNotice({
          ok: false,
          text: data?.message || "Tocá primero Abrir Telegram, apretá INICIAR y después Verificar ahora.",
        });
      }
    } catch (err: any) {
      setTgNotice({
        ok: false,
        text: err.response?.data?.error || "No se pudo confirmar la suscripción en Telegram.",
      });
    } finally {
      setTgConfirming(false);
    }
  }

  const isAgent = user?.role === "AGENT";
  const brandName =
    user?.org?.name && user.org.name !== "Default Organization" ? user.org.name : "Seiva CRM";

  useEffect(() => {
    if (isAgent && i18n.language !== "es") {
      i18n.changeLanguage("es");
    }
  }, [isAgent, i18n]);

  const navGroups = isAgent
    ? [
        {
          title: "Atencion",
          items: [
            { to: "/conversations", icon: MessageSquare, label: t("sidebar.conversations") },
            { to: "/pipeline", icon: KanbanSquare, label: t("sidebar.pipeline") },
          ],
        },
      ]
    : [
        {
          title: "Atencion",
          items: [
            { to: "/", icon: LayoutDashboard, label: t("sidebar.dashboard") },
            { to: "/conversations", icon: MessageSquare, label: t("sidebar.conversations") },
            { to: "/pipeline", icon: KanbanSquare, label: t("sidebar.pipeline") },
            { to: "/settings?tab=users", icon: Users, label: "Equipo" },
          ],
        },
        {
          title: "Automatizacion",
          items: [
            { to: "/bots", icon: Bot, label: t("sidebar.bots") },
            { to: "/promos", icon: Tag, label: "Promos" },
            { to: "/followup", icon: Clock, label: t("sidebar.followup") },
            { to: "/broadcasts", icon: Megaphone, label: t("sidebar.broadcasts") },
            { to: "/templates", icon: Send, label: t("sidebar.templates") },
          ],
        },
        {
          title: "Metricas",
          items: [
            { to: "/analytics", icon: BarChart3, label: t("sidebar.analytics") },
            { to: "/leadscoring", icon: Target, label: t("sidebar.leadscoring") },
            { to: "/reports", icon: ClipboardList, label: t("sidebar.reports") },
            { to: "/nps", icon: Star, label: t("sidebar.nps") },
            { to: "/lab", icon: FlaskConical, label: t("sidebar.lab") },
          ],
        },
        {
          title: "Sistema",
          items: [
            { to: "/logs", icon: FileText, label: t("sidebar.logs") },
            { to: "/webhook-events", icon: Webhook, label: t("sidebar.webhookEvents") },
            { to: "/settings", icon: Settings, label: t("sidebar.settings") },
          ],
        },
      ];
  const navItems = navGroups.flatMap((g) => g.items);

  const changeLanguage = (lng: string) => {
    i18n.changeLanguage(lng);
    setLangMenuOpen(false);
  };

  const isNavItemActive = (to: string) => {
    if (to === "/settings?tab=users") {
      return location.pathname === "/settings" && location.search.includes("tab=users");
    }
    if (to === "/settings") {
      return location.pathname === "/settings" && !location.search.includes("tab=users");
    }
    return location.pathname === to || (to !== "/" && location.pathname.startsWith(to));
  };

  const currentPageLabel =
    navItems.find((i) => isNavItemActive(i.to))?.label || "Inicio";

  return (
    <div className="flex flex-col lg:flex-row h-[100dvh]" style={{ background: "var(--bg-canvas)" }}>
      {/* ── Desktop Fixed Left Sidebar (256px / lg:w-64) ─── */}
      <aside
        className="hidden lg:flex lg:w-64 flex-col flex-shrink-0"
        style={{ background: "var(--bg-surface)", borderRight: "1px solid var(--border)" }}
      >
        {/* Logo + Brand */}
        <div className="px-4 pt-4 pb-3 flex-shrink-0">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 shadow-sm bg-[#7C3AED]">
              <MessageSquare className="h-4 w-4 text-white" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold truncate tracking-tight text-ink">
                {brandName}
              </p>
              <p className="text-[11px] font-medium truncate text-ink-3">
                {isAgent ? "Atención al cliente" : user?.org ? t("app.plan", { plan: user.org.plan }) : "Seiva CRM"}
              </p>
            </div>
          </div>

          {/* Primary CTA */}
          {!isAgent && (
            <Link to="/promos" className="btn-primary w-full justify-center !py-2 !text-xs">
              <Plus className="h-4 w-4" />
              <span>Nueva promo</span>
            </Link>
          )}
        </div>

        {/* Vertical Navigation */}
        <nav className="flex-1 px-3 py-2 space-y-4 overflow-y-auto">
          {navGroups.map((group) => (
            <div key={group.title} className="space-y-0.5">
              <p className="px-3 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-4)]">
                {group.title}
              </p>
              {group.items.map((item) => {
                const isActive = isNavItemActive(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-xl transition-colors text-[13px] font-medium whitespace-nowrap ${
                      isActive ? "nav-item-active" : "text-ink-2 hover:bg-[var(--bg-hover)] hover:text-ink"
                    }`}
                  >
                    <item.icon className="h-4 w-4 flex-shrink-0" strokeWidth={isActive ? 2.2 : 1.75} />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Footer: User + Theme Toggle + Language + Logout */}
        <div className="p-3 border-t border-border space-y-1.5 flex-shrink-0">
          {user && (
            <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[var(--bg-muted)]">
              <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold flex-shrink-0 bg-[var(--accent-soft)] text-[var(--accent-text)]">
                {(user.name || user.email || "?").charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium truncate text-ink">{user.name || user.email}</p>
                <p className="text-[10.5px] truncate text-ink-3">
                  {user.role === "ADMIN" ? t("roles.admin") : t("roles.agent")}
                </p>
              </div>
            </div>
          )}

          <ThemeToggle fullWidth />

          <div className="flex items-center gap-1">
            {!isAgent && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setLangMenuOpen(!langMenuOpen)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-ink-2 hover:bg-[var(--bg-hover)] hover:text-ink transition-colors"
                  title="Cambiar idioma"
                >
                  <Globe className="h-4 w-4" />
                  <span>{languages[i18n.language]?.label || "ES"}</span>
                </button>
                {langMenuOpen && (
                  <div className="absolute bottom-full left-0 mb-1 w-28 rounded-2xl border border-border bg-[var(--bg-surface)] shadow-lg z-50 overflow-hidden">
                    {Object.entries(languages).map(([code, info]) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => changeLanguage(code)}
                        className={`w-full text-left px-3 py-2 text-xs flex items-center gap-2 transition-colors ${
                          i18n.language === code
                            ? "bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold"
                            : "text-ink-2 hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <span>{info.flag}</span> {info.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={logout}
              className="flex-1 flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-ink-2 hover:bg-[var(--danger-muted)] hover:text-[var(--danger-text)] transition-colors"
              title={t("sidebar.logout")}
            >
              <LogOut className="h-4 w-4" />
              <span>{t("sidebar.logout")}</span>
            </button>
          </div>
        </div>
      </aside>

      {/* ── Mobile Top Bar + Horizontal Scroll Nav (< lg) ─── */}
      <div className="lg:hidden flex-shrink-0 border-b border-border bg-[var(--bg-surface)]">
        <div className="h-12 flex items-center justify-between gap-2 px-3 sm:px-4">
          <div className="flex items-center gap-2 min-w-0 flex-shrink-0">
            <div className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 bg-[#7C3AED] shadow-sm">
              <MessageSquare className="h-4 w-4 text-white" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate text-ink">{brandName}</p>
            </div>
          </div>

          <nav className="hidden sm:flex items-center gap-1 overflow-x-auto flex-1 min-w-0 mx-1">
            {navItems.map((item) => {
              const isActive = isNavItemActive(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12.5px] font-medium whitespace-nowrap transition-colors flex-shrink-0 ${
                    isActive
                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "text-ink-2 hover:bg-[var(--bg-hover)] hover:text-ink"
                  }`}
                >
                  <item.icon className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={isActive ? 2.2 : 1.75} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            {installPrompt && (
              <button
                type="button"
                onClick={handleInstallPwa}
                className="h-9 px-2.5 rounded-xl bg-violet-600 text-white hover:bg-violet-700 flex items-center gap-1 text-xs font-medium shadow-sm transition-colors"
                title="Instalar app en el celular"
              >
                <Download className="h-3.5 w-3.5 flex-shrink-0" />
                <span>Instalar app</span>
              </button>
            )}

            <button
              type="button"
              onClick={openTelegramModal}
              className={`h-9 px-2.5 rounded-xl border flex items-center gap-1.5 text-xs font-medium transition-colors relative ${
                tgStatus?.subscribed
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : "border-violet-500/40 bg-violet-500/10 text-violet-600 dark:text-violet-300"
              }`}
              title="Activar alertas en Telegram"
              aria-label="Alertas Telegram"
            >
              <Bell className="h-3.5 w-3.5 flex-shrink-0" />
              <span>Alertas</span>
              <span
                className={`w-2 h-2 rounded-full flex-shrink-0 ${
                  tgStatus?.subscribed ? "bg-emerald-500" : "bg-amber-500 animate-pulse"
                }`}
              />
            </button>

            <button
              type="button"
              onClick={openChat}
              className="w-9 h-9 rounded-xl border border-border bg-[var(--bg-surface)] flex items-center justify-center text-ink-2 hover:bg-[var(--bg-hover)] relative"
              aria-label="Chat interno"
            >
              <MessageCircle className="h-4 w-4" />
              {unreadTotal > 0 && (
                <span className="absolute -top-1 -right-1 text-[9px] font-bold px-1 rounded-full bg-danger text-white min-w-[16px] text-center leading-4">
                  {unreadTotal > 9 ? "9+" : unreadTotal}
                </span>
              )}
            </button>

            {!isAgent && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setHeaderLangOpen(!headerLangOpen)}
                  className="h-9 px-2.5 rounded-xl border border-border bg-[var(--bg-surface)] flex items-center gap-1 text-ink-2 text-xs font-medium"
                  aria-label="Cambiar idioma"
                >
                  <Globe className="h-4 w-4" />
                  <span>{languages[i18n.language]?.label || "ES"}</span>
                </button>
                {headerLangOpen && (
                  <div className="absolute top-full right-0 mt-1 w-28 rounded-2xl border border-border bg-[var(--bg-surface)] shadow-lg z-50 overflow-hidden">
                    {Object.entries(languages).map(([code, info]) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => { i18n.changeLanguage(code); setHeaderLangOpen(false); }}
                        className={`w-full text-left px-3 py-2 text-xs flex items-center gap-2 ${
                          i18n.language === code
                            ? "bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold"
                            : "text-ink-2 hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <span>{info.flag}</span> {info.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <ThemeToggle />

            <button
              type="button"
              onClick={logout}
              className="w-9 h-9 rounded-xl border border-border bg-[var(--bg-surface)] flex items-center justify-center text-ink-2 hover:text-[var(--danger-text)]"
              title={t("sidebar.logout")}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Horizontal scrollable nav bar (narrow phones only; tablets show it inline next to logo) */}
        <nav className="flex sm:hidden items-center gap-2 px-3 pb-2 overflow-x-auto">
          {navItems.map((item) => {
            const isActive = isNavItemActive(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[13px] font-medium whitespace-nowrap transition-colors flex-shrink-0 ${
                  isActive
                    ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                    : "text-ink-2 hover:bg-[var(--bg-hover)] hover:text-ink"
                }`}
              >
                <item.icon className="h-4 w-4 flex-shrink-0" strokeWidth={isActive ? 2.2 : 1.75} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* ── Main Content Area ─────────────────────────────── */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0">
        <header
          className="hidden lg:flex h-14 items-center justify-between px-6 border-b border-border flex-shrink-0"
          style={{ background: "var(--bg-surface)" }}
        >
          <span className="text-sm font-medium text-ink-2">{currentPageLabel}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openTelegramModal}
              className={`h-9 px-3 rounded-xl border flex items-center gap-1.5 text-xs font-medium transition-colors ${
                tgStatus?.subscribed
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : "border-violet-500/40 bg-violet-500/10 text-violet-600 dark:text-violet-300 hover:bg-violet-500/15"
              }`}
              title="Recibir alertas de pedidos y clientes por atender en Telegram"
            >
              <Bell className="h-3.5 w-3.5" />
              <span>{tgStatus?.subscribed ? "Telegram activo" : "Activar alertas Telegram"}</span>
            </button>

            <button
              type="button"
              onClick={openChat}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-ink-2 hover:bg-[var(--bg-hover)] hover:text-ink transition-colors relative"
              aria-label="Chat interno"
            >
              <MessageCircle className="h-4 w-4" />
              {unreadTotal > 0 && (
                <span className="absolute top-0.5 right-0.5 text-[9px] font-bold px-1 rounded-full bg-danger text-white min-w-[15px] text-center leading-[15px]">
                  {unreadTotal > 9 ? "9+" : unreadTotal}
                </span>
              )}
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-auto p-2.5 sm:p-3 lg:p-6" style={{ overflowX: "hidden" }}>
          <Outlet />
        </div>
      </main>

      <AgentChatPanel />

      {tgModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setTgModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-border bg-[var(--bg-surface)] shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-300 flex items-center justify-center flex-shrink-0">
                  <Bell size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-ink">Alertas en Telegram</h3>
                  <p className="text-xs text-ink-3">
                    Recibí un aviso al instante por cada pedido confirmado o cliente que necesite atención.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTgModalOpen(false)}
                className="btn-icon !w-8 !h-8"
                aria-label="Cerrar"
              >
                <X size={15} />
              </button>
            </div>

            {tgStatus?.subscribed && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <Check size={14} className="flex-shrink-0" />
                <span>
                  Ya estás recibiendo alertas en Telegram
                  {tgStatus.chatTitle ? ` (${tgStatus.chatTitle})` : ""}. Podés vincular otro celular abajo si cambiás de teléfono.
                </span>
              </div>
            )}

            {tgLoading ? (
              <div className="flex items-center justify-center py-6 text-xs text-ink-3 gap-2">
                <Loader2 size={16} className="animate-spin" />
                Generando tu enlace personal de Telegram...
              </div>
            ) : tgLink ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-border bg-[var(--bg-muted)] p-3 space-y-2">
                  <p className="text-xs font-medium text-ink">Paso 1 — Activá los chats que quieras recibir en Telegram</p>
                  <p className="text-[11.5px] text-ink-3">
                    {tgLink.ordersBotUsername && tgLink.ordersDeepLink
                      ? "Son dos chats separados en Telegram para no mezclar pedidos ya vendidos con consultas. Tocá cada botón y apretá INICIAR."
                      : `Se va a abrir directo el chat de @${tgLink.botUsername}. Apretá INICIAR y el bot confirmará tus alertas automáticamente.`}
                  </p>
                  {tgLink.ordersBotUsername && tgLink.ordersDeepLink && (
                    <a
                      href={isMobileDevice ? (tgLink.ordersTgAppLink || tgLink.ordersDeepLink) : tgLink.ordersDeepLink}
                      target={isMobileDevice ? undefined : "_blank"}
                      rel={isMobileDevice ? undefined : "noopener noreferrer"}
                      className="w-full justify-center !py-2.5 text-xs font-semibold rounded-xl border border-emerald-500/40 bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center gap-2 transition-colors"
                    >
                      <ExternalLink size={14} />
                      Bot de Pedidos (@{tgLink.ordersBotUsername}) · Solo pedidos y planilla
                    </a>
                  )}
                  <a
                    href={isMobileDevice ? (tgLink.tgAppLink || tgLink.deepLink) : tgLink.deepLink}
                    target={isMobileDevice ? undefined : "_blank"}
                    rel={isMobileDevice ? undefined : "noopener noreferrer"}
                    className="btn-primary w-full justify-center !py-2.5 text-xs rounded-xl inline-flex items-center gap-2"
                  >
                    <ExternalLink size={14} />
                    {tgLink.ordersBotUsername
                      ? `Bot de Atención (@${tgLink.botUsername}) · Solo clientes por atender`
                      : `Abrir Bot (@${tgLink.botUsername})`}
                  </a>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <a
                      href={tgLink.deepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] text-brand-text hover:underline"
                    >
                      Abrir por enlace web (t.me/{tgLink.botUsername})
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(`@${tgLink.botUsername}`).then(() => {
                          setTgCopiedBot(true);
                          setTimeout(() => setTgCopiedBot(false), 2000);
                        }).catch(() => {});
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-ink-2 hover:text-ink"
                    >
                      {tgCopiedBot ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                      {tgCopiedBot ? "Copiado" : `Copiar @${tgLink.botUsername}`}
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-[var(--bg-muted)] p-3 space-y-2">
                  <p className="text-xs font-medium text-ink">Paso 2 — ¿Ya apretaste INICIAR y todavía no aparece activo?</p>
                  <button
                    type="button"
                    onClick={confirmTelegramAlerts}
                    disabled={tgConfirming}
                    className="w-full justify-center !py-2.5 text-xs font-medium rounded-xl border border-emerald-500/40 bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-2 transition-colors"
                  >
                    {tgConfirming ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                    {tgConfirming ? "Verificando en Telegram..." : "Verificar ahora"}
                  </button>
                </div>
              </div>
            ) : null}

            {tgNotice && (
              <div
                role="alert"
                className={`rounded-xl px-3 py-2 text-xs ${
                  tgNotice.ok
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                }`}
              >
                {tgNotice.text}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
