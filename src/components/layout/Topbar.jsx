import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import useAuth from "../../hooks/useAuth.js";
import api from "../../services/api.js";

function getInitials(name, fallback = "U") {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return fallback;
}

function formatNotificationTime(isoStr) {
  if (!isoStr) return "";
  try {
    return new Date(isoStr).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

const ADMIN_MENU_ITEMS = [
  { title: "Dashboard", section: "Main", route: "/admin/dashboard", permission: "dashboard", keywords: "overview stats home" },
  { title: "Live Inbound Calls", section: "Calls", route: "/admin/live-calls", permission: ["live_calls", "calls"], keywords: "live calls inbound monitor" },
  { title: "SIP Dialer", section: "Calls", route: "/admin/dialer", permission: "calls", keywords: "dialer outbound phone sip" },
  { title: "Outbound Campaigns", section: "Calls", route: "/admin/campaigns", permission: "calls", keywords: "campaigns bulk outbound" },
  { title: "Call Recordings", section: "Calls", route: "/admin/call-recordings", permission: "recordings", keywords: "audio recordings playback wav" },
  { title: "Voice History", section: "Calls", route: "/admin/voice-history", permission: "calls", keywords: "voice history logs" },
  { title: "Leads Management", section: "AI Receptionist", route: "/admin/leads", permission: ["leads", "appointments", "calls"], keywords: "leads contacts crm" },
  { title: "Appointments", section: "AI Receptionist", route: "/admin/appointments", permission: "appointments", keywords: "bookings schedule appointments" },
  { title: "Calendar Sync", section: "AI Receptionist", route: "/admin/calendar", permission: "calendar", keywords: "calendar events schedule" },
  { title: "Staff Directory", section: "AI Receptionist", route: "/admin/staff", permission: "staff", keywords: "doctors employees staff" },
  { title: "Departments", section: "AI Receptionist", route: "/admin/departments", permission: "staff", keywords: "departments specialties" },
  { title: "Voice Assistant", section: "AI Receptionist", route: "/admin/voice", permission: "ai_config", keywords: "ai voice test assistant" },
  { title: "Knowledge Base (RAG)", section: "AI Receptionist", route: "/admin/knowledge", permission: "knowledge_base", keywords: "rag scripts pdf documents knowledge" },
  { title: "Overall Reports", section: "Reports", route: "/admin/overall-reports", permission: "reports", keywords: "analytics reports metrics" },
  { title: "Google Calendar", section: "Integrations", route: "/admin/calendar-integration", permission: "calendar", keywords: "google calendar oauth integration" },
  { title: "SIP Trunk Configuration", section: "Integrations", route: "/admin/telephony", permission: "telephony", keywords: "sip trunk asterisk pjsip registration" },
  { title: "WhatsApp", section: "Integrations", route: "/admin/whatsapp", permission: "whatsapp", keywords: "whatsapp messaging integration" },
  { title: "Email Notifications", section: "Integrations", route: "/admin/email", permission: "email", keywords: "smtp email notifications" },
  { title: "Auto Message Logs", section: "Integrations", route: "/admin/notification-logs", permission: "email", keywords: "notification logs messages" },
  { title: "CRM Sync", section: "Integrations", route: "/admin/crm-integration", permission: "crm", keywords: "crm sync integration" },
  { title: "Webhooks", section: "Integrations", route: "/admin/webhooks", permission: null, keywords: "webhooks events api" },
  { title: "User Management", section: "Administration", route: "/admin/user-management", permission: "user_management", keywords: "users roles permissions accounts" },
  { title: "Workflow Automation", section: "Administration", route: "/admin/workflows", permission: "settings", keywords: "workflows automation rules" },
  { title: "Settings", section: "Administration", route: "/admin/settings", permission: "settings", keywords: "settings configuration" },
];

const SUPER_ADMIN_MENU_ITEMS = [
  { title: "Platform Overview", section: "Super Admin", route: "/super-admin/dashboard", keywords: "dashboard overview platform" },
  { title: "Organizations", section: "Super Admin", route: "/super-admin/organizations", keywords: "organizations tenants companies" },
  { title: "Admins & Users", section: "Super Admin", route: "/super-admin/admins", keywords: "admins users accounts" },
  { title: "Permissions Matrix", section: "Super Admin", route: "/super-admin/permissions", keywords: "permissions rbac access" },
  { title: "Subscriptions", section: "Super Admin", route: "/super-admin/subscriptions", keywords: "subscriptions plans billing" },
  { title: "Call Monitoring", section: "Super Admin", route: "/super-admin/calls", keywords: "calls live monitoring" },
  { title: "Platform Reports", section: "Super Admin", route: "/super-admin/reports", keywords: "reports analytics" },
  { title: "Audit Logs", section: "Super Admin", route: "/super-admin/audit-logs", keywords: "audit logs activity" },
  { title: "Platform RAG Upload", section: "Super Admin", route: "/super-admin/rag-upload", keywords: "rag knowledge upload" },
  { title: "System Settings", section: "Super Admin", route: "/super-admin/settings", keywords: "settings system" },
];

export default function Topbar({ onToggleSidebar = () => {} }) {
  const { user, hasPermission } = useAuth();
  const navigate = useNavigate();

  const userName = user?.name || "Loading...";
  const userOrg = user?.organization_name || "";
  const userInitial = getInitials(user?.name, user?.role === "super_admin" ? "SA" : "OA");

  const [theme, setTheme] = useState(() => localStorage.getItem("app_theme") || "light");

  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState({ calls: [], appointments: [], users: [], total: 0 });
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState(null);
  const searchRef = useRef(null);

  // Notification state
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState(null);
  const notifRef = useRef(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("app_theme", theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  };

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (searchRef.current && !searchRef.current.contains(e.target)) {
        setSearchOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Reset search & notifications when user/organisation changes
  useEffect(() => {
    setSearchQuery("");
    setSearchResults({ calls: [], appointments: [], users: [], total: 0 });
    setSearchOpen(false);
    setNotifications([]);
    setUnreadCount(0);
    setNotifOpen(false);
  }, [user?.id, user?.organization_id]);

  // Debounced search query
  const runSearch = useCallback(async (q) => {
    const trimmed = String(q || "").trim();
    if (!trimmed) {
      setSearchResults({ calls: [], appointments: [], users: [], total: 0 });
      setSearchLoading(false);
      setSearchError(null);
      return;
    }
    try {
      setSearchLoading(true);
      setSearchError(null);
      const res = await api.get("/dashboard/search", { params: { q: trimmed, limit: 5 } });
      setSearchResults(res.data || { calls: [], appointments: [], users: [], total: 0 });
    } catch (err) {
      setSearchError(err?.message || "Search failed");
      setSearchResults({ calls: [], appointments: [], users: [], total: 0 });
    } finally {
      setSearchLoading(false);
    }
  }, []);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults({ calls: [], appointments: [], users: [], total: 0 });
      setSearchLoading(false);
      setSearchError(null);
      return;
    }
    setSearchLoading(true);
    const timer = setTimeout(() => {
      runSearch(trimmed);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, runSearch]);

  const handleSelectSearchResult = (item) => {
    setSearchOpen(false);
    setSearchQuery("");
    setSearchResults({ calls: [], appointments: [], users: [], total: 0 });
    if (item?.route) {
      navigate(item.route);
    }
  };

  const matchedMenus = (() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const source = user?.role === "super_admin" ? SUPER_ADMIN_MENU_ITEMS : ADMIN_MENU_ITEMS;
    return source
      .filter((item) => !item.permission || hasPermission(item.permission))
      .filter((item) => {
        const hay = `${item.title} ${item.section} ${item.keywords}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 6);
  })();

  const handleSearchKeyDown = (e) => {
    if (e.key === "Escape") {
      setSearchOpen(false);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const first =
        matchedMenus[0] ||
        searchResults.calls?.[0] ||
        searchResults.appointments?.[0] ||
        searchResults.users?.[0];
      if (first) {
        handleSelectSearchResult(first);
      } else if (searchQuery.trim()) {
        setSearchOpen(true);
        runSearch(searchQuery);
      }
    }
  };

  // Notifications fetch
  const fetchNotifications = useCallback(async (silent = false) => {
    if (!user) return;
    try {
      if (!silent) setNotifLoading(true);
      setNotifError(null);
      const res = await api.get("/notification-logs", { params: { limit: 15 } });
      const data = res.data || {};
      const logs = Array.isArray(data.logs) ? data.logs : [];
      setNotifications(logs);
      const count =
        typeof data.unread_count === "number"
          ? data.unread_count
          : logs.filter((n) => !n.is_read).length;
      setUnreadCount(count);
    } catch (err) {
      if (!silent) setNotifError(err?.message || "Failed to load notifications");
    } finally {
      if (!silent) setNotifLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    fetchNotifications(true);
    const interval = setInterval(() => fetchNotifications(true), 30000);
    return () => clearInterval(interval);
  }, [user, fetchNotifications]);

  const handleToggleNotifications = () => {
    const next = !notifOpen;
    setNotifOpen(next);
    if (next) {
      fetchNotifications(false);
    }
  };

  const handleNotificationClick = async (item) => {
    if (!item) return;
    if (!item.is_read) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
      try {
        await api.post(`/notification-logs/${item.id}/read`);
      } catch {
        // Keep UI responsive; next refresh reconciles
      }
    }
    setNotifOpen(false);
    if (user?.role === "super_admin") {
      navigate("/super-admin/audit-logs");
    } else if (item.appointment_id) {
      navigate("/admin/appointments");
    } else {
      navigate("/admin/notification-logs");
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.post("/notification-logs/read-all");
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  const hasAnySearchResult =
    matchedMenus.length +
      (searchResults.calls?.length || 0) +
      (searchResults.appointments?.length || 0) +
      (searchResults.users?.length || 0) >
    0;

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="mobile-menu-btn"
          onClick={onToggleSidebar}
          aria-label="Toggle navigation menu"
        >
          ☰
        </button>
        <div className="search-wrapper" ref={searchRef}>
          <span className="search-icon">🔍</span>
          <input
            type="text"
            className="search"
            placeholder="Search calls, appointments, users..."
            autoComplete="off"
            spellCheck="false"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchOpen(true);
            }}
            onFocus={() => {
              if (searchQuery.trim()) setSearchOpen(true);
            }}
            onKeyDown={handleSearchKeyDown}
          />
          {searchQuery && (
            <button
              type="button"
              className="search-clear-btn"
              aria-label="Clear search"
              onClick={() => {
                setSearchQuery("");
                setSearchResults({ calls: [], appointments: [], users: [], total: 0 });
                setSearchOpen(false);
              }}
            >
              ×
            </button>
          )}

          {searchOpen && searchQuery.trim() && (
            <div className="topbar-dropdown search-dropdown" role="listbox">
              {matchedMenus.length > 0 && (
                <div className="topbar-dropdown-section">
                  <div className="topbar-dropdown-heading">Navigation & Pages</div>
                  {matchedMenus.map((item) => (
                    <button
                      key={`menu-${item.route}`}
                      type="button"
                      className="topbar-dropdown-item"
                      onClick={() => handleSelectSearchResult(item)}
                    >
                      <strong>{item.title}</strong>
                      <small>{item.section} • Page</small>
                    </button>
                  ))}
                </div>
              )}

              {searchLoading ? (
                <div className="topbar-dropdown-empty">Searching records...</div>
              ) : searchError ? (
                <div className="topbar-dropdown-empty topbar-dropdown-error">{searchError}</div>
              ) : !hasAnySearchResult ? (
                <div className="topbar-dropdown-empty">
                  No matching pages, calls, appointments, or users found.
                </div>
              ) : (
                <>
                  {searchResults.calls?.length > 0 && (
                    <div className="topbar-dropdown-section">
                      <div className="topbar-dropdown-heading">Calls</div>
                      {searchResults.calls.map((item) => (
                        <button
                          key={`call-${item.id}`}
                          type="button"
                          className="topbar-dropdown-item"
                          onClick={() => handleSelectSearchResult(item)}
                        >
                          <strong>{item.title}</strong>
                          <small>{item.subtitle}</small>
                        </button>
                      ))}
                    </div>
                  )}
                  {searchResults.appointments?.length > 0 && (
                    <div className="topbar-dropdown-section">
                      <div className="topbar-dropdown-heading">Appointments</div>
                      {searchResults.appointments.map((item) => (
                        <button
                          key={`appt-${item.id}`}
                          type="button"
                          className="topbar-dropdown-item"
                          onClick={() => handleSelectSearchResult(item)}
                        >
                          <strong>{item.title}</strong>
                          <small>{item.subtitle}</small>
                        </button>
                      ))}
                    </div>
                  )}
                  {searchResults.users?.length > 0 && (
                    <div className="topbar-dropdown-section">
                      <div className="topbar-dropdown-heading">Users</div>
                      {searchResults.users.map((item) => (
                        <button
                          key={`user-${item.id}`}
                          type="button"
                          className="topbar-dropdown-item"
                          onClick={() => handleSelectSearchResult(item)}
                        >
                          <strong>{item.title}</strong>
                          <small>{item.subtitle}</small>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="topbar-right">
        <button
          type="button"
          className="theme-toggle-btn"
          onClick={toggleTheme}
          title={`Switch to ${theme === "light" ? "Dark" : "Light"} Theme`}
        >
          {theme === "light" ? "🌙 Dark" : "☀️ Light"}
        </button>

        <div className="notification-wrapper" ref={notifRef} style={{ position: "relative" }}>
          <button
            type="button"
            className="notification-bell"
            title="Notifications"
            aria-label="Notifications"
            aria-expanded={notifOpen}
            onClick={handleToggleNotifications}
          >
            🔔
            {unreadCount > 0 && (
              <span className="notification-badge" aria-label={`${unreadCount} unread notifications`}>
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="topbar-dropdown notification-dropdown" role="dialog" aria-label="Notifications">
              <div className="topbar-dropdown-header">
                <span>Notifications {unreadCount > 0 ? `(${unreadCount})` : ""}</span>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    className="topbar-mark-read-btn"
                    onClick={handleMarkAllRead}
                  >
                    Mark all read
                  </button>
                )}
              </div>

              {notifLoading ? (
                <div className="topbar-dropdown-empty">Loading notifications...</div>
              ) : notifError ? (
                <div className="topbar-dropdown-empty topbar-dropdown-error">{notifError}</div>
              ) : notifications.length === 0 ? (
                <div className="topbar-dropdown-empty">No notifications yet.</div>
              ) : (
                <div className="notification-list">
                  {notifications.map((item) => {
                    const title =
                      item.subject ||
                      `${String(item.channel || "notification").toUpperCase()} • ${String(item.action || "update")}`;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`topbar-dropdown-item notification-item ${item.is_read ? "is-read" : "is-unread"}`}
                        onClick={() => handleNotificationClick(item)}
                      >
                        <div className="notification-item-top">
                          <strong>{title}</strong>
                          {!item.is_read && <span className="notification-unread-pill" />}
                        </div>
                        <small className="notification-item-msg">{item.message_body}</small>
                        <small className="notification-item-time">
                          {item.recipient_name ? `${item.recipient_name} • ` : ""}
                          {formatNotificationTime(item.created_at)}
                        </small>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="profile">
          <div className="avatar">{userInitial}</div>
          <div className="profile-info">
            <strong className="profile-name">{userName}</strong>
            {userOrg ? <small className="profile-org">{userOrg}</small> : null}
          </div>
        </div>

        <button
          type="button"
          className="btn primary topbar-action-btn"
          onClick={() => navigate("/admin/live-calls")}
          title="View Live Calls"
        >
          <span>📞</span>
          <span className="topbar-action-text">View Live Calls →</span>
        </button>
      </div>
    </header>
  );
}
