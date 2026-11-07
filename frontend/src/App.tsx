import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { io } from 'socket.io-client';
import {
  ArrowRight, ArrowUpRight, Bell, CalendarDays, Camera, Check, CheckCircle2,
  ChevronDown, CircleHelp, Clock3, Command, CreditCard, FileText, LayoutDashboard,
  LogOut, Menu, Moon, MoreHorizontal, Pencil, Plus, RefreshCw, Settings2, ShieldCheck, Sun,
  Sparkles, Ticket, Trash2, Users, WalletCards, X
} from 'lucide-react';

const API = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? '' : 'http://localhost:4000');
const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');
const appPath = (path = '') => `${BASE_PATH}${path}`;

type User = {
  id: number;
  displayName: string;
  role: 'student' | 'cashier' | 'admin';
  email?: string | null;
  schoolId?: string;
  username?: string;
  profilePhoto?: string | null;
};
type TicketRow = {
  id: number; ticket_number: string; scheduled_date: string; status: string; created_at: string;
  served_at?: string | null; completed_at?: string | null; counter_id?: number | null;
  counter_name?: string | null; transaction_name: string; student_name?: string; school_id?: string;
};
type ServiceType = { id: number; name: string; description?: string };
type Counter = { id: number; name: string };
type Dashboard = {
  analytics: { total: number; completed: number; waiting: number; average_wait_minutes: number | null };
  capacities: { weekday: number; max_students: number; booked: number; is_open: boolean }[];
  counters: (Counter & { is_active: boolean })[];
  transactionTypes: (ServiceType & { is_active: boolean })[];
  staff: { id: number; username: string; display_name: string; email?: string | null; role: string; is_active: boolean }[];
};
type TicketNotice = { id: number; ticketNumber: string; scheduledDate: string; status: string };

function datePart(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function prettyDate(date: string) {
  return new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
  });
}

function shortDate(date: string) {
  return new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function dateTime(value?: string | null) {
  return value ? new Date(value.replace(' ', 'T') + (value.includes('Z') ? '' : 'Z')).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—';
}

function initials(name: string) {
  return name.split(' ').filter(Boolean).slice(0, 2).map((piece) => piece[0]).join('').toUpperCase();
}

async function prepareProfilePhoto(file: File): Promise<Blob> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPEG, PNG, or WebP image.');
  }
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 512 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This image could not be processed on your device.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const compressed = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('This image could not be processed on your device.'));
      }, 'image/jpeg', 0.82);
    });
    if (compressed.size > 1024 * 1024) throw new Error('The processed picture is too large. Choose a smaller image.');
    return compressed;
  } finally {
    image.close();
  }
}

function elapsed(created: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(created.replace(' ', 'T') + 'Z').getTime()) / 60000));
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function useApi(token: string | null) {
  return useCallback(async <T,>(path: string, options: RequestInit = {}): Promise<T> => {
    const response = await fetch(`${API}/api${path}`, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error ?? 'The request could not be completed.');
    return data as T;
  }, [token]);
}

function App() {
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('campus-queue-theme') === 'dark');
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('campus-queue-token'));
  const [user, setUser] = useState<User | null>(() => {
    try { return JSON.parse(localStorage.getItem('campus-queue-user') ?? 'null') as User | null; }
    catch { return null; }
  });
  const api = useApi(token);
  const [services, setServices] = useState<ServiceType[]>([]);
  const [notice, setNotice] = useState('');
  const isDisplay = location.pathname === appPath('/display');
  const isFullHistory = location.pathname === appPath('/history');

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light';
    localStorage.setItem('campus-queue-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const toggleTheme = () => setDarkMode((current) => !current);

  const signIn = async (identifier: string, password: string) => {
    const data = await api<{ token: string; user: User }>('/auth/login', {
      method: 'POST', body: JSON.stringify({ identifier, password })
    });
    localStorage.setItem('campus-queue-token', data.token);
    localStorage.setItem('campus-queue-user', JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
  };

  const registerStudent = async (
    schoolId: string,
    fullName: string,
    email: string,
    password: string
  ) => {
    const data = await api<{ token: string; user: User }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ schoolId, fullName, email, password })
    });
    localStorage.setItem('campus-queue-token', data.token);
    localStorage.setItem('campus-queue-user', JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
  };

  const signOut = () => {
    localStorage.removeItem('campus-queue-token');
    localStorage.removeItem('campus-queue-user');
    setToken(null);
    setUser(null);
  };

  useEffect(() => {
    api<{ transactionTypes: ServiceType[] }>('/transaction-types')
      .then((data) => setServices(data.transactionTypes))
      .catch((error: Error) => setNotice(error.message));
  }, [api]);

  if (isDisplay) return <DisplayScreen darkMode={darkMode} onToggleTheme={toggleTheme} />;
  if (!token || !user) {
    return <LoginScreen onLogin={signIn} onRegister={registerStudent} darkMode={darkMode} onToggleTheme={toggleTheme} />;
  }

  const shellProps = { user, onSignOut: signOut, darkMode, onToggleTheme: toggleTheme };
  if (isFullHistory && user.role !== 'student') {
    return <FullHistoryPage {...shellProps} api={api} />;
  }
  if (user.role === 'student') {
    return <StudentApp {...shellProps} api={api} services={services} notice={notice} clearNotice={() => setNotice('')} />;
  }
  if (user.role === 'admin') {
    return <AdminApp {...shellProps} api={api} notice={notice} clearNotice={() => setNotice('')} />;
  }
  return <OperatorApp {...shellProps} api={api} notice={notice} clearNotice={() => setNotice('')} />;
}

function LoginScreen({
  onLogin,
  onRegister,
  darkMode,
  onToggleTheme
}: {
  onLogin: (identifier: string, password: string) => Promise<void>;
  onRegister: (schoolId: string, fullName: string, email: string, password: string) => Promise<void>;
  darkMode: boolean;
  onToggleTheme: () => void;
}) {
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      if (creatingAccount) {
        if (password !== confirmPassword) {
          setError('Passwords do not match.');
          return;
        }
        await onRegister(identifier, fullName, email, password);
      } else {
        await onLogin(identifier, password);
      }
    }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Sign in failed.'); }
    finally { setLoading(false); }
  }

  function toggleAccountMode() {
    setCreatingAccount(!creatingAccount);
    setError('');
    setPassword('');
    setConfirmPassword('');
  }

  return (
    <main className="login-page">
      <section className="login-panel">
        <div className="login-topline">
          <a className="brand brand-dark" href={appPath()}><span className="brand-icon"><Command size={18} /></span><span>Campus<span className="brand-light">Queue</span></span></a>
          <ThemeToggle darkMode={darkMode} onToggle={onToggleTheme} />
        </div>
        <div className="login-content">
          <div className="eyebrow"><span className="eyebrow-dot" /> FINANCE OFFICE PORTAL</div>
          <h1>A little less<br />waiting. <span>A lot more<br />getting things done.</span></h1>
          <p>{creatingAccount
            ? 'Create your student account to join the finance queue online.'
            : 'Take care of campus finance, on your time. Get your place in line from wherever you are.'}</p>
          <form className="login-form" onSubmit={submit}>
            <label htmlFor="login-id">{creatingAccount ? 'Student ID' : 'School ID or staff username'}</label>
            <input id="login-id" autoComplete="username" maxLength={40} required value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="e.g. 202400183" />
            {creatingAccount && <>
              <label htmlFor="register-name">Full name</label>
              <input id="register-name" autoComplete="name" maxLength={160} required value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="Enter your full name" />
              <label htmlFor="register-email">Email address</label>
              <input id="register-email" type="email" autoComplete="email" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.edu" />
            </>}
            <label htmlFor="login-password">{creatingAccount ? 'Create password' : 'Password'}{!creatingAccount && <a href="mailto:finance-office@example.edu?subject=Queue%20portal%20account">Need help?</a>}</label>
            <input id="login-password" type="password" autoComplete={creatingAccount ? 'new-password' : 'current-password'} minLength={creatingAccount ? 12 : undefined} maxLength={200} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder={creatingAccount ? 'At least 12 characters' : 'Enter your password'} />
            {creatingAccount && <>
              <label htmlFor="register-confirm-password">Confirm password</label>
              <input id="register-confirm-password" type="password" autoComplete="new-password" maxLength={200} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Enter your password again" />
            </>}
            {error && <div className="form-error" role="alert">{error}</div>}
            <button className="button button-primary button-wide" disabled={loading}>{loading
              ? (creatingAccount ? 'Creating account…' : 'Signing in…')
              : <>{creatingAccount ? 'Create student account' : 'Sign in to your account'} <ArrowRight size={17} /></>}</button>
          </form>
          <button type="button" className="login-mode-toggle" disabled={loading} onClick={toggleAccountMode}>
            {creatingAccount ? 'Already have an account? Sign in' : 'New student? Create an account'}
          </button>
          <div className="login-support"><ShieldCheck size={15} /> Your information is secure and only used for finance services.</div>
        </div>
        <div className="login-footer"><span>© 2025 Campus Finance</span><a href={appPath('/display')}>View queue display <ArrowUpRight size={13} /></a></div>
      </section>
      <aside className="login-aside">
        <img src="https://images.unsplash.com/photo-1523050854058-8df90110c9f1?auto=format&fit=crop&w=1200&q=85" alt="University campus with students" />
        <div className="aside-tint" />
        <div className="aside-top"><span className="live-pill"><i /> CAMPUS FINANCE DESK</span><span className="aside-meta">A BETTER WAY TO GET IT DONE</span></div>
        <div className="aside-copy"><div className="aside-kicker"><Sparkles size={15} /> YOUR TIME, BACK</div><h2>Good things happen<br />when you skip<br />the waiting room.</h2><p>Join the line from anywhere. We'll let you know when it's your turn.</p></div>
        <div className="aside-bottom"><div className="student-faces"><span>JD</span><span>MK</span><span>AL</span><span>+</span></div><p>Made for students.<br /><strong>Ready when you are.</strong></p><div className="aside-progress"><i /></div><span className="aside-count">01 — 03</span></div>
      </aside>
    </main>
  );
}

function Sidebar({ user, onSignOut, onOpenAccount, activeSection }: {
  user: User; onSignOut: () => void; onOpenAccount: () => void; activeSection: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <aside className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
      <div className="sidebar-brand-row">
        <a href={appPath()} className="brand"><span className="brand-icon"><Command size={17} /></span><span>Campus<span className="brand-light">Queue</span></span></a>
        <button className="mobile-menu-button" type="button" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>
      <div className="sidebar-caption">WORKSPACE</div>
      <nav className="side-nav">
        <a className={`side-link ${activeSection === 'overview' ? 'active' : ''}`} href="#overview" aria-current={activeSection === 'overview' ? 'location' : undefined} onClick={() => setMenuOpen(false)}><LayoutDashboard size={17} /> Overview</a>
        {user.role === 'student' ? <a className={`side-link ${activeSection === 'tickets' ? 'active' : ''}`} href="#tickets" aria-current={activeSection === 'tickets' ? 'location' : undefined} onClick={() => setMenuOpen(false)}><Ticket size={17} /> My tickets</a> : <>
          <a className={`side-link ${activeSection === 'queue' ? 'active' : ''}`} href="#queue" aria-current={activeSection === 'queue' ? 'location' : undefined} onClick={() => setMenuOpen(false)}><Users size={17} /> Queue <span className="nav-count">Live</span></a>
          {user.role === 'admin' && <a className={`side-link ${activeSection === 'settings' ? 'active' : ''}`} href="#settings" aria-current={activeSection === 'settings' ? 'location' : undefined} onClick={() => setMenuOpen(false)}><Settings2 size={17} /> Settings</a>}
          <a className={`side-link ${activeSection === 'history' ? 'active' : ''}`} href="#history" aria-current={activeSection === 'history' ? 'location' : undefined} onClick={() => setMenuOpen(false)}><CalendarDays size={17} /> History</a>
        </>}
        <a className="side-link" href={appPath('/display')} target="_blank" onClick={() => setMenuOpen(false)}><ArrowUpRight size={17} /> Public display</a>
      </nav>
      <div className="sidebar-spacer" />
      <div className="help-card"><div className="help-orb"><CircleHelp size={17} /></div><strong>Here to help</strong><span>Questions about your ticket?</span><a href="mailto:finance-office@example.edu">Contact finance <ArrowRight size={13} /></a></div>
      <button className="profile-button" type="button" aria-label="Open profile" onClick={() => { setMenuOpen(false); onOpenAccount(); }}><div className="avatar avatar-small">{user.profilePhoto ? <img src={user.profilePhoto} alt="" /> : initials(user.displayName)}</div><span className="profile-label"><strong>{user.displayName}</strong><small>{user.role === 'student' ? 'Student account' : `${user.role === 'admin' ? 'Administrator' : 'Finance staff'}`}</small></span><ChevronDown size={15} className="profile-chevron" /></button>
      <button className="sign-out-button" onClick={onSignOut}><LogOut size={15} /> Sign out</button>
    </aside>
  );
}

function Topbar({
  title,
  user,
  breadcrumbs,
  darkMode,
  onToggleTheme,
  onOpenAccount
}: {
  title: string;
  user: User;
  breadcrumbs?: string;
  darkMode: boolean;
  onToggleTheme: () => void;
  onOpenAccount: () => void;
}) {
  return (
    <header className="topbar">
      <div className="topbar-title"><div className="breadcrumb">{breadcrumbs ?? (user.role === 'student' ? 'STUDENT PORTAL' : 'FINANCE OFFICE')}</div><h1>{title}</h1></div>
      <div className="topbar-actions"><span className="status-chip"><i /> System operational</span><ThemeToggle darkMode={darkMode} onToggle={onToggleTheme} /><button className="icon-button" aria-label="Notifications"><Bell size={17} /><i className="notification-dot" /></button><button className="topbar-account-button" type="button" onClick={onOpenAccount} aria-label="Open profile"><div className="avatar">{user.profilePhoto ? <img src={user.profilePhoto} alt="" /> : initials(user.displayName)}</div></button></div>
    </header>
  );
}

function ThemeToggle({ darkMode, onToggle }: { darkMode: boolean; onToggle: () => void }) {
  return (
    <button
      className="theme-toggle"
      type="button"
      onClick={onToggle}
      aria-label={`Switch to ${darkMode ? 'light' : 'dark'} mode`}
      title={`Switch to ${darkMode ? 'light' : 'dark'} mode`}
      aria-pressed={darkMode}
    >
      {darkMode ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  );
}

function Notice({ message, clear }: { message: string; clear: () => void }) {
  if (!message) return null;
  return <div className="notice"><span>{message}</span><button onClick={clear} aria-label="Dismiss">×</button></div>;
}

function Layout({ user, onSignOut, api, title, breadcrumbs, children, darkMode, onToggleTheme }: {
  user: User; onSignOut: () => void; title: string; breadcrumbs?: string; children: ReactNode;
  api: ReturnType<typeof useApi>; darkMode: boolean; onToggleTheme: () => void;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState('overview');
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountDetails, setAccountDetails] = useState<User | null>(null);
  const [profileUser, setProfileUser] = useState(user);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [photoUploading, setPhotoUploading] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!accountOpen) return;
    let active = true;
    setAccountDetails(null);
    setAccountError('');
    setAccountLoading(true);
    api<{ user: User }>('/me')
      .then(({ user: profile }) => {
        if (active) {
          setAccountDetails(profile);
          setProfileUser(profile);
        }
      })
      .catch((error: unknown) => {
        if (active) setAccountError(error instanceof Error ? error.message : 'Account details could not be loaded.');
      })
      .finally(() => { if (active) setAccountLoading(false); });
    return () => { active = false; };
  }, [accountOpen, api]);

  const uploadProfilePhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setPhotoError('');
    setPhotoUploading(true);
    try {
      const photo = await prepareProfilePhoto(file);
      const result = await api<{ profilePhoto: string }>('/me/photo', {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: photo
      });
      setAccountDetails((current) => current ? { ...current, profilePhoto: result.profilePhoto } : current);
      setProfileUser((current) => ({ ...current, profilePhoto: result.profilePhoto }));
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : 'Your profile picture could not be uploaded.');
    } finally {
      setPhotoUploading(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  useEffect(() => {
    if (!accountOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAccountOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [accountOpen]);

  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;

    const updateActiveSection = () => {
      const sections = Array.from(content.querySelectorAll<HTMLElement>('[id]'))
        .filter((section) => ['tickets', 'queue', 'history', 'settings'].includes(section.id));
      const activationLine = window.innerHeight * 0.35;
      const currentSection = sections
        .filter((section) => section.getBoundingClientRect().top <= activationLine)
        .at(-1);
      setActiveSection(currentSection?.id ?? 'overview');
    };
    let scrollFrame = 0;
    const onScroll = () => {
      if (scrollFrame) return;
      scrollFrame = window.requestAnimationFrame(() => {
        updateActiveSection();
        scrollFrame = 0;
      });
    };
    updateActiveSection();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);

    const targets = content.querySelectorAll<HTMLElement>(
      '.stats-grid > .stat-card, .section-block, .operator-toolbar, .student-hero'
    );
    targets.forEach((target) => target.classList.add('scroll-reveal'));
    const showAll = () => targets.forEach((target) => target.classList.add('is-visible'));
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
      showAll();
      return () => {
        window.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onScroll);
        if (scrollFrame) window.cancelAnimationFrame(scrollFrame);
      };
    }

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const target = entry.target as HTMLElement;
        if (entry.isIntersecting) {
          target.classList.add('is-visible', 'is-in-view');
        } else {
          target.classList.remove('is-in-view');
        }
      });
    }, { threshold: 0.15, rootMargin: '0px 0px -8% 0px' });

    targets.forEach((target) => observer.observe(target));
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (scrollFrame) window.cancelAnimationFrame(scrollFrame);
    };
  }, []);

  return (
    <div className="app-shell">
      <Sidebar user={profileUser} onSignOut={onSignOut} onOpenAccount={() => setAccountOpen(true)} activeSection={activeSection} />
      <main className="main-area">
        <Topbar title={title} user={profileUser} breadcrumbs={breadcrumbs} darkMode={darkMode} onToggleTheme={onToggleTheme} onOpenAccount={() => setAccountOpen(true)} />
        <div className="page-content" ref={contentRef}>{children}</div>
      </main>
      {accountOpen && (
        <div className="account-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setAccountOpen(false);
        }}>
          <section className="account-dialog" role="dialog" aria-modal="true" aria-label="Profile details">
            <header className="account-dialog-header">
              <span className="account-eyebrow">YOUR PROFILE</span>
              <button className="account-close" type="button" aria-label="Close account details" onClick={() => setAccountOpen(false)}><X size={19} /></button>
            </header>
            <div className="account-identity">
              <div className="profile-photo-wrap">
                <div className="avatar avatar-large">{accountDetails?.profilePhoto ? <img src={accountDetails.profilePhoto} alt="" /> : initials(accountDetails?.displayName ?? user.displayName)}</div>
                <input ref={photoInputRef} className="profile-photo-input" id="profile-photo-input" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void uploadProfilePhoto(event)} disabled={photoUploading} />
                <label className={`profile-photo-button ${photoUploading ? 'is-uploading' : ''}`} htmlFor="profile-photo-input">
                  <Camera size={13} /> {photoUploading ? 'Uploading…' : accountDetails?.profilePhoto ? 'Change photo' : 'Add photo'}
                </label>
              </div>
              <div><strong>{accountDetails?.displayName ?? user.displayName}</strong><span>{accountDetails?.role ?? user.role}</span></div>
            </div>
            {accountLoading && <p className="account-loading" role="status">Loading your account details…</p>}
            {accountError && <p className="account-error" role="alert">{accountError}</p>}
            {photoError && <p className="account-error" role="alert">{photoError}</p>}
            {accountDetails && (
              <dl className="account-details">
                <div><dt>Account type</dt><dd>{accountDetails.role === 'admin' ? 'Administrator' : accountDetails.role === 'cashier' ? 'Finance staff' : 'Student'}</dd></div>
                {accountDetails.schoolId && <div><dt>Student ID</dt><dd>{accountDetails.schoolId}</dd></div>}
                {accountDetails.username && <div><dt>Username</dt><dd>{accountDetails.username}</dd></div>}
                <div><dt>Email</dt><dd>{accountDetails.email || 'Not provided'}</dd></div>
              </dl>
            )}
            <button className="account-sign-out" type="button" onClick={onSignOut}><LogOut size={17} /> Sign out</button>
          </section>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, detail, icon, accent }: { label: string; value: string | number; detail: string; icon: ReactNode; accent?: boolean }) {
  return <article className={`stat-card ${accent ? 'stat-accent' : ''}`}><div className="stat-top"><span>{label}</span><span className="stat-icon">{icon}</span></div><div className="stat-value">{value}</div><div className="stat-detail">{detail}</div></article>;
}

function Status({ value }: { value: string }) {
  const label = value === 'serving' ? 'Now serving' : value;
  return <span className={`status status-${value}`}>{value === 'completed' ? <Check size={12} /> : value === 'serving' ? <i /> : null}{label}</span>;
}

function ActionMenu({ label, onEdit, onDelete, editDisabled = false, deleteDisabled = false }: {
  label: string; onEdit: () => void; onDelete: () => void;
  editDisabled?: boolean; deleteDisabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node) && !buttonRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const closeOnScroll = () => setOpen(false);
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('scroll', closeOnScroll, true);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('scroll', closeOnScroll, true);
    };
  }, [open]);

  const toggleMenu = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuWidth = 148;
    const menuHeight = 86;
    const top = rect.bottom + menuHeight > window.innerHeight
      ? Math.max(8, rect.top - menuHeight - 4)
      : rect.bottom + 4;
    setPosition({ top, left: Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)) });
    setOpen(true);
  };

  return <>
    <button ref={buttonRef} className="more-button action-menu-trigger" type="button" aria-label={`${label} actions`} aria-haspopup="menu" aria-expanded={open} onClick={toggleMenu}>
      <MoreHorizontal size={18} />
    </button>
    {open && createPortal(
      <div ref={menuRef} className="action-menu-popover" role="menu" style={{ top: position.top, left: position.left }}>
        <button type="button" role="menuitem" disabled={editDisabled} onClick={() => { setOpen(false); onEdit(); }}><Pencil size={14} /> Edit</button>
        <button type="button" role="menuitem" className="action-menu-delete" disabled={deleteDisabled} onClick={() => { setOpen(false); onDelete(); }}><Trash2 size={14} /> Delete</button>
      </div>,
      document.body
    )}
  </>;
}

function TicketTable({ rows, staff = false, onAction, onEditTicket, onDeleteTicket }: {
  rows: TicketRow[]; staff?: boolean;
  onAction?: (action: 'next' | 'recall' | 'complete' | 'transfer', row: TicketRow) => void;
  onEditTicket?: (row: TicketRow) => void;
  onDeleteTicket?: (row: TicketRow) => void;
}) {
  if (!rows.length) return <div className="empty-state"><div className="empty-icon"><Ticket size={22} /></div><strong>No tickets yet</strong><span>When tickets are created, they'll appear here.</span></div>;
  return (
    <div className="table-wrap"><table><thead><tr>{staff && <th>STUDENT</th>}<th>TICKET</th><th>SERVICE</th>{staff && <th>WAIT TIME</th>}<th>DATE</th><th>STATUS</th>{staff && <th>ACTION</th>}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>{staff && <td><div className="student-cell"><div className="avatar avatar-table">{initials(row.student_name ?? '?')}</div><span><strong>{row.student_name}</strong><small>{row.school_id}</small></span></div></td>}
        <td><span className="ticket-code">{row.ticket_number}</span></td><td>{row.transaction_name}</td>{staff && <td className="wait-cell">{row.status === 'waiting' ? <><Clock3 size={14} /> {elapsed(row.created_at)}</> : row.status === 'serving' ? 'In service' : dateTime(row.served_at)}</td>}
        <td>{shortDate(row.scheduled_date)}</td><td><Status value={row.status} /></td>
        {staff && <td>{onEditTicket && onDeleteTicket
          ? <ActionMenu label={`Ticket ${row.ticket_number}`} editDisabled={row.status !== 'waiting'} onEdit={() => onEditTicket(row)} onDelete={() => onDeleteTicket(row)} />
          : row.status === 'waiting' || row.status === 'serving' ? <div className="row-actions">
          {row.status === 'waiting' ? <button className="tiny-button tiny-primary" onClick={() => onAction?.('next', row)}>Call next <ArrowRight size={13} /></button> : <>
            <button className="tiny-button" onClick={() => onAction?.('recall', row)}>Recall</button>
            <button className="tiny-button tiny-primary" onClick={() => onAction?.('complete', row)}><Check size={13} /> Complete</button>
            <button className="tiny-button" title="Transfer" onClick={() => onAction?.('transfer', row)}><ArrowRight size={13} /></button>
          </>}
        </div> : <button className="more-button" aria-label="More actions"><MoreHorizontal size={18} /></button>}</td>}</tr>)}</tbody>
    </table></div>
  );
}

function StudentApp({ user, onSignOut, api, services, notice, clearNotice, darkMode, onToggleTheme }: {
  user: User; onSignOut: () => void; api: ReturnType<typeof useApi>; services: ServiceType[];
  notice: string; clearNotice: () => void; darkMode: boolean; onToggleTheme: () => void;
}) {
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [selection, setSelection] = useState('');
  const [ticketNotice, setTicketNotice] = useState<TicketNotice | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const load = useCallback(() => api<{ tickets: TicketRow[] }>('/student/tickets').then((data) => setTickets(data.tickets)), [api]);
  useEffect(() => { load().catch((caught: Error) => setError(caught.message)); }, [load]);

  async function submitTicket(event: FormEvent) {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await api<{ ticket: { id: number; ticketNumber: string; scheduledDate: string; status: string } }>('/student/tickets', {
        method: 'POST', body: JSON.stringify({ transactionTypeId: Number(selection) })
      });
      setTicketNotice(data.ticket);
      setSelection('');
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Ticket request failed.'); }
    finally { setLoading(false); }
  }

  return (
    <Layout user={user} onSignOut={onSignOut} api={api} title="Your queue, your time." darkMode={darkMode} onToggleTheme={onToggleTheme}>
      <Notice message={notice} clear={clearNotice} />
      <div className="welcome-row" id="overview"><div><div className="eyebrow"><span className="eyebrow-dot" /> GOOD DAY, {user.displayName.split(' ')[0].toUpperCase()}</div><p className="welcome-sub">What can we help you with today?</p></div><span className="date-stamp"><CalendarDays size={15} /> {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}</span></div>
      <section className="student-hero">
        <div className="hero-copy"><div className="hero-label"><span /> SKIP THE LINE, NOT YOUR PLANS</div><h2>Sort your finances.<br /><span>Stay in your flow.</span></h2><p>Get your place in line before you head over. We'll send you an email when it's time.</p>
          <form className="ticket-form" onSubmit={submitTicket}><label htmlFor="service">What do you need help with?</label><div className="ticket-form-row"><select id="service" value={selection} onChange={(event) => setSelection(event.target.value)} required><option value="">Choose a service</option>{services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select><button className="button button-primary" disabled={loading || !selection}>{loading ? 'Getting your ticket…' : <>Get a queue number <ArrowRight size={16} /></>}</button></div></form>
          {error && <div className="inline-error">{error}</div>}
        </div>
        <div className="hero-art"><div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" /><div className="art-sun" /><div className="art-card"><div className="art-ticket-head"><span className="art-mini-brand"><Command size={12} /> CAMPUS QUEUE</span><span className="art-live"><i /> LIVE</span></div><div className="art-ticket-number">{ticketNotice?.ticketNumber ?? 'MON-0001'}</div><div className="art-ticket-service">{services.find((service) => String(service.id) === selection)?.name ?? 'TUITION FEE'}</div><div className="art-ticket-divider"><i /><i /></div><div className="art-ticket-foot"><span>YOUR PLACE IN LINE</span><span>01 <small>/ 12</small></span></div></div><div className="art-float float-top"><span className="float-check"><Check size={14} /></span> You're all set!</div><div className="art-float float-bottom"><Clock3 size={15} /> About 8 min wait</div></div>
      </section>
      {ticketNotice && <section className="confirmation-banner"><div className="confirmation-check"><CheckCircle2 size={19} /></div><div><strong>Your ticket is ready: <span className="ticket-code">{ticketNotice.ticketNumber}</span></strong><p>Scheduled for {prettyDate(ticketNotice.scheduledDate)}. We'll email you when your status changes.</p></div><button className="icon-button" onClick={() => setTicketNotice(null)}>×</button></section>}
      <section className="section-block" id="tickets"><div className="section-heading"><div><div className="section-kicker">YOUR ACTIVITY</div><h2>Your tickets <span className="count-pill">{tickets.length}</span></h2></div><button className="text-button" onClick={() => load()}><RefreshCw size={14} /> Refresh</button></div>
        <div className="card table-card"><TicketTable rows={tickets} /></div></section>
      <div className="student-footnote"><ShieldCheck size={15} /> Your place is saved. You can close the page and check back any time. <a href={appPath('/display')}>See today's queue <ArrowUpRight size={13} /></a></div>
    </Layout>
  );
}

function OperatorApp({ user, onSignOut, api, notice, clearNotice, darkMode, onToggleTheme }: {
  user: User; onSignOut: () => void; api: ReturnType<typeof useApi>; notice: string; clearNotice: () => void;
  darkMode: boolean; onToggleTheme: () => void;
}) {
  const [date, setDate] = useState(datePart());
  const [rows, setRows] = useState<TicketRow[]>([]);
  const [counters, setCounters] = useState<Counter[]>([]);
  const [counter, setCounter] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => api<{ queues: TicketRow[]; counters: Counter[] }>(`/operator/queue?date=${date}`)
    .then((data) => { setRows(data.queues); setCounters(data.counters); if (!counter && data.counters.length) setCounter(String(data.counters[0].id)); })
    .catch((caught: Error) => setError(caught.message)), [api, counter, date]);
  useEffect(() => { load(); const socket = io(API || window.location.origin); socket.on('queue:updated', load); return () => { socket.disconnect(); }; }, [load]);

  async function action(type: 'next' | 'recall' | 'complete' | 'transfer', row?: TicketRow) {
    setError('');
    try {
      await api('/operator/action', {
        method: 'POST',
        body: JSON.stringify({ action: type, ...(row ? { queueId: row.id } : {}), ...(counter ? { counterId: Number(counter) } : {}), scheduledDate: date })
      });
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Queue action failed.'); }
  }

  const waiting = rows.filter((row) => row.status === 'waiting');
  const serving = rows.find((row) => row.status === 'serving');
  return (
    <Layout user={user} onSignOut={onSignOut} api={api} title="Queue overview" darkMode={darkMode} onToggleTheme={onToggleTheme}>
      <Notice message={notice} clear={clearNotice} />
      <div className="welcome-row" id="overview"><div><div className="eyebrow"><span className="eyebrow-dot" /> OPERATOR WORKSPACE</div><p className="welcome-sub">The front desk, at a glance.</p></div><label className="date-input"><CalendarDays size={15} /><input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label></div>
      {error && <div className="inline-error">{error}</div>}
      <div className="stats-grid">
        <StatCard label="WAITING IN LINE" value={waiting.length.toString().padStart(2, '0')} detail="Ready to be called" icon={<Users size={17} />} accent />
        <StatCard label="NOW SERVING" value={serving?.ticket_number ?? '—'} detail={serving ? serving.counter_name ?? 'In progress' : 'No active ticket'} icon={<Ticket size={17} />} />
        <StatCard label="TOTAL TODAY" value={rows.length} detail="Tickets for this date" icon={<CreditCard size={17} />} />
        <StatCard label="NEXT IN LINE" value={waiting[0]?.ticket_number ?? '—'} detail={waiting[0]?.student_name ?? 'Queue is clear'} icon={<ArrowRight size={17} />} />
      </div>
      <div className="operator-toolbar"><div><div className="section-kicker">COUNTER CONTROLS</div><p className="toolbar-helper">Choose your counter, then call the next student.</p></div><div className="toolbar-controls"><select className="counter-select" value={counter} onChange={(event) => setCounter(event.target.value)}><option value="">Select counter</option>{counters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button className="button button-primary" disabled={!counter || waiting.length === 0} onClick={() => action('next')}><ArrowRight size={16} /> Call next student</button></div></div>
      <section className="section-block" id="queue"><div className="section-heading"><div><div className="section-kicker">LIVE QUEUE</div><h2>Students in line <span className="count-pill">{rows.length}</span></h2></div><button className="text-button" onClick={() => load()}><RefreshCw size={14} /> Refresh</button></div><div className="card table-card"><TicketTable rows={rows} staff onAction={(type, row) => action(type, row)} /></div></section>
      <HistorySection api={api} date={date} staff />
    </Layout>
  );
}

function HistorySection({ api, date, fromDate, staff = false, fullPage = false }: {
  api: ReturnType<typeof useApi>; date: string; fromDate?: string; staff?: boolean; fullPage?: boolean;
}) {
  const [history, setHistory] = useState<TicketRow[]>([]);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const from = fromDate ?? `${date.slice(0, 8)}01`;
  const load = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      const data = await api<{ history: TicketRow[] }>(`/operator/history?from=${from}&to=${date}`);
      setHistory(data.history);
      setError('');
      setLastUpdated(new Date());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'History could not be refreshed.');
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [api, date, from]);
  const editTicket = async (row: TicketRow) => {
    const scheduledDate = window.prompt('New service date (YYYY-MM-DD):', row.scheduled_date.slice(0, 10));
    if (!scheduledDate) return;
    try {
      await api(`/operator/tickets/${row.id}/schedule`, { method: 'PATCH', body: JSON.stringify({ scheduledDate }) });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Ticket could not be updated.');
    }
  };
  const deleteTicket = async (row: TicketRow) => {
    if (!window.confirm(`Permanently delete ticket ${row.ticket_number} and its audit entries?`)) return;
    try {
      await api(`/operator/tickets/${row.id}`, { method: 'DELETE' });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Ticket could not be deleted.');
    }
  };
  useEffect(() => {
    void load();
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const interval = window.setInterval(refreshIfVisible, 10000);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [load]);
  const visibleHistory = fullPage ? history : history.slice(0, 7);
  return <section className="section-block" id="history"><div className="section-heading"><div><div className="section-kicker">TRANSACTION HISTORY</div><h2>{fullPage ? 'All recent tickets' : 'Recent activity'} <span className="count-pill">{history.length}</span></h2><span className="history-refresh"><i /> Auto-refreshes every 10 seconds{lastUpdated ? ` · Updated ${lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : ''}</span></div><div className="history-actions">{!fullPage && <a className="text-button history-view-all" href={appPath('/history')}>View all <ArrowRight size={14} /></a>}{fullPage && <a className="text-button" href={appPath()}>Back to overview</a>}<button className={`text-button history-refresh-button ${refreshing ? 'is-refreshing' : ''}`} onClick={() => void load()} disabled={refreshing} aria-busy={refreshing}><RefreshCw size={14} /> {refreshing ? 'Refreshing…' : 'Refresh'}</button></div></div>{error && <div className="inline-error">{error}</div>}<div className="card table-card"><TicketTable rows={visibleHistory} staff={staff} onEditTicket={editTicket} onDeleteTicket={deleteTicket} /></div></section>;
}

function FullHistoryPage({ user, onSignOut, api, darkMode, onToggleTheme }: {
  user: User; onSignOut: () => void; api: ReturnType<typeof useApi>; darkMode: boolean; onToggleTheme: () => void;
}) {
  const today = datePart();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);

  return (
    <Layout user={user} onSignOut={onSignOut} api={api} title="Ticket history" darkMode={darkMode} onToggleTheme={onToggleTheme}>
      <div className="welcome-row" id="overview">
        <div><div className="eyebrow"><span className="eyebrow-dot" /> FINANCE OFFICE</div><p className="welcome-sub">Browse recent student tickets by date.</p></div>
        <div className="history-date-range">
          <label className="date-input">From <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} /></label>
          <label className="date-input">To <input type="date" value={to} min={from} max={today} onChange={(event) => setTo(event.target.value)} /></label>
        </div>
      </div>
      <HistorySection api={api} fromDate={from} date={to} staff fullPage />
    </Layout>
  );
}

function AdminApp({ user, onSignOut, api, notice, clearNotice, darkMode, onToggleTheme }: {
  user: User; onSignOut: () => void; api: ReturnType<typeof useApi>; notice: string; clearNotice: () => void;
  darkMode: boolean; onToggleTheme: () => void;
}) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => api<Dashboard>('/admin/overview')
    .then((result) => { setData(result); setError(''); })
    .catch((caught: Error) => setError(caught.message)), [api]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let refreshing = false;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const result = await api<Dashboard>('/admin/overview');
        setData((current) => current ? {
          ...result,
          capacities: result.capacities.map((capacity) => ({
            ...capacity,
            max_students: current.capacities.find((item) => Number(item.weekday) === Number(capacity.weekday))?.max_students ?? capacity.max_students
          }))
        } : result);
        setError('');
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Overview could not be refreshed.');
      } finally {
        refreshing = false;
      }
    };
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const interval = window.setInterval(refreshIfVisible, 30000);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [api]);

  async function submit(event: FormEvent<HTMLFormElement>, path: string, transform?: (form: FormData) => object) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      const body = transform ? transform(form) : Object.fromEntries(form.entries());
      await api(path, { method: 'POST', body: JSON.stringify(body) });
      setSuccess('Your changes have been saved.');
      target.reset();
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The update failed.'); }
    finally { setSaving(false); }
  }

  async function updateCapacity(weekday: number, maxStudents: number, isOpen: boolean) {
    try {
      await api(`/admin/capacity/${weekday}`, { method: 'PUT', body: JSON.stringify({ maxStudents, isOpen }) });
      setSuccess('Capacity rules updated.');
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Capacity update failed.'); }
  }

  async function updateResource(kind: string, id: number, isActive: boolean) {
    try {
      await api(`/admin/${kind}/${id}/status`, { method: 'PATCH', body: JSON.stringify({ isActive }) });
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Update failed.'); }
  }

  async function editStaff(member: Dashboard['staff'][number]) {
    const displayName = window.prompt('Staff display name:', member.display_name);
    if (displayName === null) return;
    const username = window.prompt('Username:', member.username);
    if (username === null) return;
    const email = window.prompt('Email (optional):', member.email ?? '');
    if (email === null) return;
    const role = window.prompt('Role (cashier or admin):', member.role);
    if (role === null) return;
    const password = window.prompt('New password (leave blank to keep current password):', '');
    if (password === null) return;
    try {
      await api(`/admin/staff/${member.id}`, {
        method: 'PUT',
        body: JSON.stringify({ displayName, username, email, role, ...(password ? { password } : {}) })
      });
      setSuccess('Staff account updated.');
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Staff account could not be updated.'); }
  }

  async function deleteStaff(member: Dashboard['staff'][number]) {
    if (!window.confirm(`Permanently delete staff account “${member.display_name}”?`)) return;
    try {
      await api(`/admin/staff/${member.id}`, { method: 'DELETE' });
      setSuccess('Staff account deleted.');
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Staff account could not be deleted.'); }
  }

  async function editResource(kind: 'counters' | 'transaction-types', row: { id: number; name: string; description?: string | null }) {
    const name = window.prompt(kind === 'counters' ? 'Counter name:' : 'Service name:', row.name);
    if (name === null) return;
    let body: object = { name };
    if (kind === 'transaction-types') {
      const description = window.prompt('Service description:', row.description ?? '');
      if (description === null) return;
      body = { name, description };
    }
    try {
      await api(`/admin/${kind}/${row.id}`, { method: 'PUT', body: JSON.stringify(body) });
      setSuccess(`${kind === 'counters' ? 'Counter' : 'Service'} updated.`);
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Item could not be updated.'); }
  }

  async function deleteResource(kind: 'counters' | 'transaction-types', row: { id: number; name: string }) {
    if (!window.confirm(`Permanently delete ${kind === 'counters' ? 'counter' : 'service'} “${row.name}”?`)) return;
    try {
      await api(`/admin/${kind}/${row.id}`, { method: 'DELETE' });
      setSuccess(`${kind === 'counters' ? 'Counter' : 'Service'} deleted.`);
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Item could not be deleted.'); }
  }

  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return (
    <Layout user={user} onSignOut={onSignOut} api={api} title="Admin overview" darkMode={darkMode} onToggleTheme={onToggleTheme}>
      <Notice message={notice} clear={clearNotice} />
      <div className="welcome-row" id="overview"><div><div className="eyebrow"><span className="eyebrow-dot" /> ADMINISTRATION</div><p className="welcome-sub">Your finance office, at a glance.</p></div><span className="date-stamp"><CalendarDays size={15} /> {new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span></div>
      {error && <div className="inline-error">{error}</div>}{success && <div className="inline-success"><CheckCircle2 size={15} /> {success}</div>}
      <div className="stats-grid">
        <StatCard label="TOTAL TICKETS TODAY" value={data?.analytics.total ?? '—'} detail="Across all services" icon={<Ticket size={17} />} />
        <StatCard label="COMPLETED" value={data?.analytics.completed ?? '—'} detail="Transactions processed" icon={<CheckCircle2 size={17} />} accent />
        <StatCard label="STILL WAITING" value={data?.analytics.waiting ?? '—'} detail="In the current queue" icon={<Users size={17} />} />
        <StatCard label="AVERAGE WAIT" value={data?.analytics.average_wait_minutes == null ? '—' : `${data.analytics.average_wait_minutes}m`} detail="Before being called" icon={<Clock3 size={17} />} />
      </div>
      <AdminQueueSection api={api} />
      <section className="section-block" id="settings"><div className="section-heading"><div><div className="section-kicker">SERVICE CALENDAR</div><h2>Weekly capacity</h2></div><span className="date-stamp"><Settings2 size={15} /> Live settings</span></div>
        <div className="card capacity-card"><div className="capacity-head"><span>DAY</span><span>BOOKED / LIMIT</span><span>CAPACITY</span></div>
          {names.map((name, index) => {
            const rule = data?.capacities.find((item) => Number(item.weekday) === index);
            const capacity = rule?.max_students ?? 0;
            const booked = Number(rule?.booked ?? 0);
            const percentage = capacity ? Math.min(100, (booked / capacity) * 100) : 0;
            return <div className="capacity-row" key={name}><span className="capacity-day"><span className={`day-dot ${rule?.is_open ? '' : 'day-closed'}`} />{name}</span>
              <div className="capacity-progress"><span>{booked} <small>/ {capacity}</small></span><div className="progress-track"><i style={{ width: `${percentage}%` }} /></div></div>
              <div className="capacity-edit"><input aria-label={`${name} maximum students`} type="number" min="0" value={capacity} onChange={(event) => setData((current) => current ? { ...current, capacities: current.capacities.map((item) => Number(item.weekday) === index ? { ...item, max_students: Number(event.target.value) } : item) } : current)} /><button className={`toggle ${rule?.is_open ? 'toggle-on' : ''}`} title={`${rule?.is_open ? 'Close' : 'Open'} ${name}`} onClick={() => updateCapacity(index, capacity, !rule?.is_open)}><i /></button><button className="text-button capacity-save" onClick={() => updateCapacity(index, capacity, Boolean(rule?.is_open))}>Save</button></div>
            </div>;
          })}
        </div>
      </section>
      <section className="section-block"><div className="section-heading"><div><div className="section-kicker">OFFICE SETUP</div><h2>Manage your desk</h2></div></div>
        <div className="management-grid">
          <form className="card form-card" onSubmit={(event) => submit(event, '/admin/staff', (form) => ({ ...Object.fromEntries(form.entries()), email: form.get('email') || undefined }))}><div className="form-card-icon"><Users size={17} /></div><h3>Add a staff account</h3><p>Give an operator or administrator secure access.</p><label>Full name<input name="displayName" required placeholder="Jordan Lee" /></label><label>Username<input name="username" required placeholder="jlee" /></label><label>Email (optional)<input name="email" type="email" placeholder="jordan@campus.edu" /></label><label>Password <small>12+ characters</small><input name="password" type="password" minLength={12} required placeholder="Create a secure password" /></label><label>Access level<select name="role"><option value="cashier">Cashier / operator</option><option value="admin">Administrator</option></select></label><button className="button button-dark button-wide" disabled={saving}><Plus size={15} /> Add staff member</button></form>
          <form className="card form-card" onSubmit={(event) => submit(event, '/admin/students')}><div className="form-card-icon icon-sage"><CreditCard size={17} /></div><h3>Register a student</h3><p>Create the portal sign-in for a student.</p><label>Student name<input name="fullName" required placeholder="Alex Morgan" /></label><label>School ID<input name="schoolId" required placeholder="202400183" /></label><label>Student email<input name="email" type="email" required placeholder="alex@campus.edu" /></label><label>Temporary password <small>12+ characters</small><input name="password" type="password" minLength={12} required placeholder="Create a secure password" /></label><button className="button button-dark button-wide" disabled={saving}><Plus size={15} /> Register student</button></form>
          <form className="card form-card" onSubmit={(event) => submit(event, '/admin/counters')}><div className="form-card-icon icon-blue"><WalletCards size={17} /></div><h3>Add a counter</h3><p>Set up a new finance office service window.</p><label>Counter name<input name="name" required placeholder="Counter 04" /></label><button className="button button-dark button-wide" disabled={saving}><Plus size={15} /> Add counter</button></form>
          <form className="card form-card" onSubmit={(event) => submit(event, '/admin/transaction-types')}><div className="form-card-icon icon-rose"><FileText size={17} /></div><h3>Add a service</h3><p>Make another transaction available to students.</p><label>Service name<input name="name" required placeholder="Payment verification" /></label><label>Description<input name="description" placeholder="What this service is for" /></label><button className="button button-dark button-wide" disabled={saving}><Plus size={15} /> Add service</button></form>
        </div>
      </section>
      <section className="section-block"><div className="section-heading"><div><div className="section-kicker">YOUR TEAM</div><h2>Staff accounts <span className="count-pill">{data?.staff.length ?? 0}</span></h2></div></div><div className="card table-card"><div className="team-list">{data?.staff.map((member) => <div className="team-row" key={member.id}><div className="avatar">{initials(member.display_name)}</div><div className="team-member"><strong>{member.display_name}</strong><small>@{member.username}</small></div><span className="team-role">{member.role}</span><Status value={member.is_active ? 'active' : 'inactive'} /><button className={`toggle ${member.is_active ? 'toggle-on' : ''}`} disabled={member.id === user.id} title={member.id === user.id ? 'You cannot deactivate your own account' : `${member.is_active ? 'Deactivate' : 'Activate'} ${member.display_name}`} onClick={() => updateResource('staff', member.id, !member.is_active)}><i /></button><ActionMenu label={`${member.display_name} staff account`} deleteDisabled={member.id === user.id} onEdit={() => void editStaff(member)} onDelete={() => void deleteStaff(member)} /></div>)}</div></div></section>
      <section className="section-block"><div className="section-heading"><div><div className="section-kicker">ACTIVE SERVICES</div><h2>Manage counters &amp; services</h2></div></div>
        <div className="management-grid resource-grid">
          <ResourceList title="Counters" rows={data?.counters ?? []} kind="counters" onUpdate={updateResource} onEdit={editResource} onDelete={deleteResource} />
          <ResourceList title="Transaction types" rows={data?.transactionTypes ?? []} kind="transaction-types" onUpdate={updateResource} onEdit={editResource} onDelete={deleteResource} />
        </div>
      </section>
      <HistorySection api={api} date={datePart()} staff />
    </Layout>
  );
}

function AdminQueueSection({ api }: { api: ReturnType<typeof useApi> }) {
  const [date, setDate] = useState(datePart());
  const [rows, setRows] = useState<TicketRow[]>([]);
  const [counters, setCounters] = useState<Counter[]>([]);
  const [counter, setCounter] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => api<{ queues: TicketRow[]; counters: Counter[] }>(`/operator/queue?date=${date}`)
    .then((data) => {
      setRows(data.queues);
      setCounters(data.counters);
      setCounter((current) => current && data.counters.some((item) => String(item.id) === current)
        ? current
        : String(data.counters[0]?.id ?? ''));
      setError('');
    })
    .catch((caught: Error) => setError(caught.message)), [api, date]);
  useEffect(() => {
    load();
    const socket = io(API || window.location.origin);
    socket.on('queue:updated', load);
    const timer = window.setInterval(load, 30000);
    return () => { socket.disconnect(); window.clearInterval(timer); };
  }, [load]);

  async function action(type: 'next' | 'recall' | 'complete' | 'transfer', row?: TicketRow) {
    setError('');
    try {
      await api('/operator/action', {
        method: 'POST',
        body: JSON.stringify({
          action: type,
          ...(row ? { queueId: row.id } : {}),
          ...(counter ? { counterId: Number(counter) } : {}),
          scheduledDate: date
        })
      });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Queue action failed.');
    }
  }

  return (
    <section className="section-block" id="queue">
      <div className="section-heading">
        <div><div className="section-kicker">LIVE QUEUE</div><h2>Students in line <span className="count-pill">{rows.length}</span></h2></div>
        <label className="date-input"><CalendarDays size={15} /><input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
      </div>
      {error && <div className="inline-error">{error}</div>}
      <div className="operator-toolbar">
        <div><div className="section-kicker">COUNTER CONTROLS</div><p className="toolbar-helper">Choose your counter, then call the next student.</p></div>
        <div className="toolbar-controls">
          <select className="counter-select" value={counter} onChange={(event) => setCounter(event.target.value)}>
            <option value="">Select counter</option>
            {counters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <button className="button button-primary" disabled={!counter || !rows.some((row) => row.status === 'waiting')} onClick={() => action('next')}>
            <ArrowRight size={16} /> Call next student
          </button>
        </div>
      </div>
      <div className="card table-card"><TicketTable rows={rows} staff onAction={(type, row) => action(type, row)} /></div>
    </section>
  );
}

function ResourceList({ title, rows, kind, onUpdate, onEdit, onDelete }: {
  title: string;
  rows: { id: number; name: string; is_active: boolean; description?: string | null }[];
  kind: 'counters' | 'transaction-types';
  onUpdate: (kind: string, id: number, isActive: boolean) => Promise<void>;
  onEdit: (kind: 'counters' | 'transaction-types', row: { id: number; name: string; description?: string | null }) => Promise<void>;
  onDelete: (kind: 'counters' | 'transaction-types', row: { id: number; name: string }) => Promise<void>;
}) {
  return <article className="card resource-card"><div className="resource-title"><strong>{title}</strong><span className="count-pill">{rows.length}</span></div>
    {rows.map((row) => <div className="resource-row" key={row.id}><span><strong>{row.name}</strong>{row.description && <small>{row.description}</small>}</span><Status value={row.is_active ? 'active' : 'inactive'} /><button className={`toggle ${row.is_active ? 'toggle-on' : ''}`} title={`${row.is_active ? 'Deactivate' : 'Activate'} ${row.name}`} onClick={() => onUpdate(kind, row.id, !row.is_active)}><i /></button><ActionMenu label={row.name} onEdit={() => void onEdit(kind, row)} onDelete={() => void onDelete(kind, row)} /></div>)}
  </article>;
}

function DisplayScreen({ darkMode, onToggleTheme }: { darkMode: boolean; onToggleTheme: () => void }) {
  const [queues, setQueues] = useState<TicketRow[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const response = await fetch(`${API}/api/display`);
      if (!response.ok) throw new Error('Could not load the queue display.');
      const data = await response.json() as { queues: TicketRow[] };
      setQueues(data.queues);
      setError('');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Queue display unavailable.'); }
  }, []);
  useEffect(() => {
    load();
    const socket = io(API || window.location.origin);
    socket.on('queue:updated', (data: { queues: TicketRow[] }) => setQueues(data.queues));
    const timer = window.setInterval(load, 30000);
    return () => { socket.disconnect(); window.clearInterval(timer); };
  }, [load]);
  const serving = queues.filter((item) => item.status === 'serving');
  const waiting = queues.filter((item) => item.status === 'waiting').slice(0, 8);
  return (
    <main className="display-page"><header className="display-header"><a className="brand brand-dark" href={appPath()}><span className="brand-icon"><Command size={18} /></span><span>Campus<span className="brand-light">Queue</span></span></a><div className="display-center"><span className="display-live"><i /> LIVE QUEUE</span><span>FINANCE OFFICE</span></div><div className="display-header-actions"><ThemeToggle darkMode={darkMode} onToggle={onToggleTheme} /><div className="display-clock"><strong>{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</strong><span>{new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</span></div></div></header>
      {error && <div className="display-error">{error}</div>}
      <section className="display-serving"><div className="display-intro"><div className="eyebrow"><span className="eyebrow-dot" /> THANK YOU FOR YOUR PATIENCE</div><h1>Now<br /><span>serving.</span></h1><p>Please have your student ID ready when you reach the counter.</p><div className="display-chime"><span className="sound-bars"><i /><i /><i /><i /></span> Tickets refresh automatically</div></div>
        <div className="serving-board">{serving.length ? serving.map((item, index) => <div className="serving-card" key={item.id}><div className="serving-card-top"><span><i /> NOW CALLING</span><span>COUNTER {item.counter_name ?? index + 1}</span></div><div className="serving-ticket">{item.ticket_number}</div><div className="serving-service">{item.transaction_name}</div><div className="serving-bottom"><span><Users size={15} /> Please come forward</span><ArrowUpRight size={18} /></div></div>) : <div className="serving-empty"><div className="empty-icon"><Clock3 size={24} /></div><strong>No tickets being served</strong><span>We'll call the next student shortly.</span></div>}</div>
      </section>
      <section className="display-next"><div className="display-next-title"><div className="next-icon"><Users size={18} /></div><div><div className="section-kicker">UP NEXT</div><h2>Waiting in line <span className="count-pill">{queues.filter((row) => row.status === 'waiting').length}</span></h2></div></div><div className="next-list">{waiting.length ? waiting.map((item, index) => <div className="next-item" key={item.id}><span className={`next-position ${index === 0 ? 'next-first' : ''}`}>{String(index + 1).padStart(2, '0')}</span><span className="next-ticket">{item.ticket_number}</span><span className="next-service">{item.transaction_name}</span><span className="next-wait"><Clock3 size={13} /> {index === 0 ? 'Almost there' : `~${index * 5} min`}</span></div>) : <div className="next-clear"><CheckCircle2 size={16} /> The waiting line is clear. Thank you!</div>}</div></section>
      <footer className="display-footer"><span><Command size={14} /> CAMPUS FINANCE QUEUE</span><span>Questions? Please ask a member of our team.</span><span>REFRESHES AUTOMATICALLY <i /></span></footer>
    </main>
  );
}

export default App;
