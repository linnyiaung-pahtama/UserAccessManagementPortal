import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { REQUESTS_CHANGED } from "../pages/admin/AccessRequestsPage";
import { afterSignIn } from "../routeTiming";
import { PahtamaMark } from "./BrandLogo";
import Icon, { type IconName } from "./Icon";
import { ThemePicker, ThemeToggle } from "./ThemeToggle";
import { Avatar } from "./ui";

function NavItem({ to, icon, label, end, count }: { to: string; icon: IconName; label: string; end?: boolean; count?: number }) {
  return (
    <NavLink to={to} end={end} className="nav-item">
      <Icon name={icon} size={18} />
      <span>{label}</span>
      {!!count && <span className="nav-count">{count}</span>}
    </NavLink>
  );
}

const TITLES: [RegExp, string][] = [
  [/^\/admin\/users\/\d+/, "User details"],
  [/^\/admin\/users/, "User Access Management"],
  [/^\/admin\/applications\/\d+/, "Application details"],
  [/^\/admin\/applications/, "Applications"],
  [/^\/admin\/access-requests/, "Access Requests"],
  [/^\/admin\/audit/, "Sign-in & Audit Logs"],
  [/^\/admin/, "Overview"],
  [/^\/profile/, "My Profile"],
  [/^\//, "My Applications"],
];

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setMenuOpen(false); setProfileOpen(false); }, [location.pathname]);

  // Right after signing in, the first page appears at once and complete: no fade, blur or slide-in, and the sidebar
  // logo already whole (no loading screen after sign-in). Page changes after that look as usual.
  const [instantPath, setInstantPath] = useState(() => (afterSignIn.instantPage ? location.pathname : null));
  useEffect(() => { afterSignIn.instantPage = false; }, []);
  useEffect(() => { if (instantPath && location.pathname !== instantPath) setInstantPath(null); }, [location.pathname]);

  // The highlighted pill slides between menu items instead of jumping.
  const navRef = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState<{ top: number; height: number; animate: boolean } | null>(null);
  useLayoutEffect(() => {
    const active = navRef.current?.querySelector<HTMLElement>(".nav-item.active");
    // Placed instantly the first time; slides on later page changes.
    setIndicator((prev) => (active ? { top: active.offsetTop, height: active.offsetHeight, animate: prev !== null } : null));
  }, [location.pathname, user?.is_admin]);

  // Ctrl+K / "/" focuses the search box, like most admin consoles.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest("input, textarea, select");
      if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!profileOpen) return;
    const onDown = (e: MouseEvent) => { if (!profileRef.current?.contains(e.target as Node)) setProfileOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [profileOpen]);

  // Open access requests, shown next to the menu item; refreshed on every page change and after one is handled.
  const [openRequests, setOpenRequests] = useState(0);
  useEffect(() => {
    if (!user?.is_admin) return;
    const load = () => {
      api.get<{ open: number }>("/api/admin/access-requests/count").then((r) => setOpenRequests(r.open)).catch(() => {});
    };
    load();
    window.addEventListener(REQUESTS_CHANGED, load);
    return () => window.removeEventListener(REQUESTS_CHANGED, load);
  }, [user?.is_admin, location.pathname]);

  async function handleLogout() {
    await logout();
    navigate("/login", { replace: true });
  }

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    const q = search.trim();
    if (user?.is_admin) navigate(`/admin/users${q ? `?q=${encodeURIComponent(q)}` : ""}`);
    else navigate(`/${q ? `?q=${encodeURIComponent(q)}` : ""}`);
    searchRef.current?.blur();
  }

  const displayName = user?.full_name || user?.username || "";
  const title = TITLES.find(([re]) => re.test(location.pathname))?.[1] ?? "";

  return (
    <div className={`app-shell${menuOpen ? " menu-open" : ""}`}>
      <div className="aurora" aria-hidden="true"><span /><span /><span /></div>
      <aside className="sidebar">
        <div className="sidebar-head">
          <Link to="/" className="brand" style={{ textDecoration: "none" }}>
            <span className="brand-tile" title="Pahtama Group"><PahtamaMark size={30} still={instantPath !== null} /></span>
            <span>Access Portal<small>Pahtama Group</small></span>
          </Link>
        </div>

        <nav className="nav" ref={navRef}>
          <span
            className="nav-indicator"
            style={indicator
              ? { transform: `translateY(${indicator.top}px)`, height: indicator.height, opacity: 1, ...(indicator.animate ? {} : { transition: "none" }) }
              : { opacity: 0, transition: "none" }}
          />
          <div className="nav-section">Workspace</div>
          <NavItem to="/" end icon="grid" label="My applications" />
          <NavItem to="/profile" icon="user" label="My profile" />
          {user?.is_admin && (
            <>
              <div className="nav-section">Access admin</div>
              <NavItem to="/admin" end icon="home" label="Overview" />
              <NavItem to="/admin/users" icon="users" label="Users" />
              <NavItem to="/admin/applications" icon="layers" label="Applications & Roles" />
              <NavItem to="/admin/access-requests" icon="fileText" label="Access Requests" count={openRequests} />
              <NavItem to="/admin/audit" icon="clock" label="Sign-in & Audit Logs" />
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          <NavLink to="/profile" className="user-card" title="My profile">
            <span className="avatar-wrap"><Avatar name={displayName} size={36} /><span className="online-dot" /></span>
            <span className="user-card-text">
              <span className="user-card-name">{displayName}</span>
              <span className="user-card-sub">{user?.is_admin ? "Administrator" : user?.email ?? user?.employee_no ?? user?.username}</span>
            </span>
          </NavLink>
          <button className="signout-btn" onClick={handleLogout} title="Sign out" aria-label="Sign out">
            <Icon name="logout" size={17} />
          </button>
        </div>
      </aside>

      <div className="sidebar-scrim" onClick={() => setMenuOpen(false)} />

      <div className="main">
        <header className="topbar">
          <button className="icon-circle menu-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu">
            <Icon name="menu" size={18} />
          </button>
          <div className="topbar-title">{title}</div>
          <span className="topbar-divider" />
          <form className="topbar-search" onSubmit={handleSearch} role="search">
            <Icon name="search" size={16} />
            <input
              ref={searchRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={user?.is_admin ? "Search users…" : "Search applications…"}
              aria-label="Search"
            />
            <span className="kbd">Ctrl K</span>
          </form>
          <span className="topbar-spacer" />
          <div className="sso-pill" tabIndex={0}>
            <span className="sso-dot" />
            <Icon name="shieldCheck" size={15} />
            <span>Protected by SSO</span>
            <div className="sso-pop" role="tooltip">
              <strong><Icon name="shieldCheck" size={16} /> Single sign-on is active</strong>
              <p>One sign-in for every authorized system. All access changes are audited.</p>
              <ul>
                <li><Icon name="check" size={13} /> OpenID Connect · PKCE</li>
                <li><Icon name="check" size={13} /> Signed tokens (RS256)</li>
                <li><Icon name="check" size={13} /> Audit trail on every change</li>
              </ul>
            </div>
          </div>
          <ThemeToggle />
          {user?.is_admin && (
            <Link to="/admin/access-requests" className={`icon-circle${openRequests > 0 ? " ringing" : ""}`} title={`${openRequests} pending access request${openRequests === 1 ? "" : "s"}`} aria-label="Access requests">
              <Icon name="bell" size={18} />
              {openRequests > 0 && <span className="dot-badge">{openRequests}</span>}
            </Link>
          )}
          <div className={`profile-menu${profileOpen ? " open" : ""}`} ref={profileRef}>
            <button className="profile-trigger" onClick={() => setProfileOpen((o) => !o)} aria-haspopup="menu" aria-expanded={profileOpen}>
              <Avatar name={displayName} size={32} />
              <span className="who"><strong>{displayName}</strong><span>{user?.is_admin ? "Administrator" : "Member"}</span></span>
              <Icon name="chevronRight" size={14} className="chev" />
            </button>
            {profileOpen && (
              <div className="dropdown" role="menu">
                <div className="dropdown-head">
                  <strong>{displayName}</strong>
                  <span className="muted small">{user?.email}</span>
                </div>
                <Link to="/profile" className="dropdown-item" role="menuitem"><Icon name="user" /> My profile</Link>
                <Link to="/" className="dropdown-item" role="menuitem"><Icon name="grid" /> My applications</Link>
                <div className="dropdown-label">Appearance</div>
                <ThemePicker />
                <button className="dropdown-item danger" role="menuitem" onClick={handleLogout}><Icon name="logout" /> Sign out</button>
              </div>
            )}
          </div>
        </header>
        <main className={`content${location.pathname === instantPath ? " instant" : ""}`} key={location.pathname}>
          <div className="page-enter">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
