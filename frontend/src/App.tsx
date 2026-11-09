import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { io } from "socket.io-client";
import servingNotificationSound from "./assets/serving-notification.wav";
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  Download,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  CreditCard,
  FileText,
  GraduationCap,
  House,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  PanelsTopLeft,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sun,
  Ticket,
  TicketCheck,
  Trash2,
  Users,
  WalletCards,
  X,
} from "lucide-react";

const API =
  import.meta.env.VITE_API_URL ??
  (import.meta.env.DEV ? "" : "http://localhost:4000");
const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, "");
const appPath = (path = "") => `${BASE_PATH}${path || "/"}`;

type User = {
  id: number;
  displayName: string;
  role: "student" | "cashier" | "admin";
  email?: string | null;
  schoolId?: string;
  username?: string;
  profilePhoto?: string | null;
};
type PhotoCropSelection = {
  file: File;
  url: string;
  width: number;
  height: number;
};
type TicketRow = {
  id: number;
  ticket_number: string;
  scheduled_date: string;
  status: string;
  created_at: string;
  transaction_type_id?: number;
  served_at?: string | null;
  completed_at?: string | null;
  counter_id?: number | null;
  counter_name?: string | null;
  transaction_name: string;
  student_name?: string;
  school_id?: string;
};
type ServiceType = { id: number; name: string; description?: string };
type Counter = {
  id: number;
  name: string;
  transaction_type_ids?: number[];
};
type StudentAccount = {
  id: number;
  school_id: string;
  full_name: string;
  email: string;
  is_active: boolean;
  created_at: string;
};
type Dashboard = {
  analytics: {
    total: number;
    completed: number;
    waiting: number;
    average_wait_minutes: number | null;
  };
  capacities: {
    weekday: number;
    max_students: number;
    booked: number;
    is_open: boolean;
  }[];
  counters: (Counter & {
    is_active: boolean;
    transaction_type_ids: number[];
  })[];
  transactionTypes: (ServiceType & { is_active: boolean })[];
  staff: {
    id: number;
    username: string;
    display_name: string;
    email?: string | null;
    role: string;
    is_active: boolean;
  }[];
};
type AdminEdit =
  | {
      kind: "staff";
      id: number;
      displayName: string;
      username: string;
      email: string;
      role: "cashier" | "admin";
    }
  | { kind: "counters"; id: number; name: string }
  | {
      kind: "transaction-types";
      id: number;
      name: string;
      description: string;
    };
type AdminDeletion =
  | { kind: "staff"; member: Dashboard["staff"][number] }
  | {
      kind: "resource";
      resourceKind: "counters" | "transaction-types";
      row: { id: number; name: string };
    };
type TicketNotice = {
  id: number;
  ticketNumber: string;
  scheduledDate: string;
  status: string;
};
type StudentQueuePreview = {
  ticketNumber: string | null;
  scheduledDate: string | null;
  status: string | null;
  transactionName: string | null;
  counterName: string | null;
  isIssued: boolean;
  position: number | null;
  total: number | null;
};

function datePart(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatWaitMinutes(minutes: number | string) {
  const totalMinutes = Math.round(Number(minutes));
  if (totalMinutes < 60) return `${minutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const remainingMinutes = totalMinutes % 60;
  return remainingMinutes ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

function prettyDate(date: string) {
  return new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function shortDate(date: string) {
  return new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function serviceWeekRange(date: Date) {
  const start = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() - date.getDay(),
  );
  const end = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate() + 6,
  );
  return { start, end, from: datePart(start), to: datePart(end) };
}

function dateTime(value?: string | null) {
  return value
    ? new Date(
        value.replace(" ", "T") + (value.includes("Z") ? "" : "Z"),
      ).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "—";
}

function dateTimeFull(value: string) {
  return new Date(
    value.replace(" ", "T") + (value.includes("Z") ? "" : "Z"),
  ).toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((piece) => piece[0])
    .join("")
    .toUpperCase();
}

function CampusMark() {
  return (
    <span className="brand-icon" aria-hidden="true">
      <TicketCheck className="brand-mark-ticket" size={18} />
      <GraduationCap className="brand-mark-cap" size={12} />
    </span>
  );
}

const PROFILE_CROP_SIZE = 240;

async function prepareProfilePhoto(
  file: File,
  width: number,
  height: number,
  zoom: number,
  offset: { x: number; y: number },
): Promise<Blob> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Choose a JPEG, PNG, or WebP image.");
  }
  const image = await createImageBitmap(file);
  try {
    const scale =
      Math.max(PROFILE_CROP_SIZE / width, PROFILE_CROP_SIZE / height) * zoom;
    const cropSize = PROFILE_CROP_SIZE / scale;
    const cropX = (width - cropSize) / 2 - offset.x / scale;
    const cropY = (height - cropSize) / 2 - offset.y / scale;
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error("This image could not be processed on your device.");
    context.drawImage(
      image,
      cropX,
      cropY,
      cropSize,
      cropSize,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    const compressed = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else
            reject(
              new Error("This image could not be processed on your device."),
            );
        },
        "image/jpeg",
        0.82,
      );
    });
    if (compressed.size > 1024 * 1024)
      throw new Error(
        "The processed picture is too large. Choose a smaller image.",
      );
    return compressed;
  } finally {
    image.close();
  }
}

function elapsed(created: string) {
  const minutes = Math.max(
    0,
    Math.floor(
      (Date.now() - new Date(created.replace(" ", "T") + "Z").getTime()) /
        60000,
    ),
  );
  return minutes < 60
    ? `${minutes}m`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function useApi(token: string | null) {
  return useCallback(
    async <T,>(path: string, options: RequestInit = {}): Promise<T> => {
      const response = await fetch(`${API}/api${path}`, {
        ...options,
        headers: {
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...options.headers,
        },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(data.error ?? "The request could not be completed.");
      return data as T;
    },
    [token],
  );
}

function App() {
  const [darkMode, setDarkMode] = useState(
    () => localStorage.getItem("campus-queue-theme") === "dark",
  );
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem("campus-queue-token"),
  );
  const [user, setUser] = useState<User | null>(() => {
    try {
      return JSON.parse(
        localStorage.getItem("campus-queue-user") ?? "null",
      ) as User | null;
    } catch {
      return null;
    }
  });
  const notificationPermissionRequestedRef = useRef(false);
  const api = useApi(token);
  const [services, setServices] = useState<ServiceType[]>([]);
  const [notice, setNotice] = useState("");
  const [liveHighlights, setLiveHighlights] = useState(false);
  const isDisplay = location.pathname === appPath("/display");
  const isFullHistory = location.pathname === appPath("/history");
  const isStudentList = location.pathname === appPath("/students");
  const isSettingsPage = location.pathname === appPath("/settings");

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? "dark" : "light";
    localStorage.setItem("campus-queue-theme", darkMode ? "dark" : "light");
  }, [darkMode]);

  useEffect(() => {
    if (
      user?.role !== "student" ||
      notificationPermissionRequestedRef.current
    ) {
      return;
    }
    notificationPermissionRequestedRef.current = true;
    void requestStudentNotificationPermission().then(setNotice);
  }, [user?.role]);

  const toggleTheme = () => setDarkMode((current) => !current);

  const loadLiveHighlights = useCallback(async () => {
    try {
      const result = await api<{ enabled: boolean }>("/live-highlights");
      setLiveHighlights(result.enabled);
    } catch (caught) {
      setNotice(
        caught instanceof Error
          ? caught.message
          : "Live highlights could not be loaded.",
      );
    }
  }, [api]);

  useEffect(() => {
    void loadLiveHighlights();
    const socket = io(API || window.location.origin);
    socket.on("live-highlights:updated", (result: { enabled: boolean }) => {
      setLiveHighlights(result.enabled);
    });
    const interval = window.setInterval(() => void loadLiveHighlights(), 30000);
    return () => {
      socket.disconnect();
      window.clearInterval(interval);
    };
  }, [loadLiveHighlights]);

  const toggleLiveHighlights = async () => {
    try {
      const result = await api<{ enabled: boolean }>("/live-highlights", {
        method: "PUT",
        body: JSON.stringify({ enabled: !liveHighlights }),
      });
      setLiveHighlights(result.enabled);
    } catch (caught) {
      setNotice(
        caught instanceof Error
          ? caught.message
          : "Live highlights could not be updated.",
      );
    }
  };

  const signIn = async (identifier: string, password: string) => {
    const data = await api<{ token: string; user: User }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier, password }),
    });
    setNotice("");
    localStorage.setItem("campus-queue-token", data.token);
    localStorage.setItem("campus-queue-user", JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
  };

  const registerStudent = async (
    schoolId: string,
    fullName: string,
    email: string,
    password: string,
  ) => {
    const data = await api<{ token: string; user: User }>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ schoolId, fullName, email, password }),
    });
    localStorage.setItem("campus-queue-token", data.token);
    localStorage.setItem("campus-queue-user", JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
  };

  const signOut = () => {
    localStorage.removeItem("campus-queue-token");
    localStorage.removeItem("campus-queue-user");
    setToken(null);
    setUser(null);
  };

  useEffect(() => {
    api<{ transactionTypes: ServiceType[] }>("/transaction-types")
      .then((data) => setServices(data.transactionTypes))
      .catch((error: Error) => setNotice(error.message));
  }, [api]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    api<{ user: User }>("/me")
      .then(({ user: profile }) => {
        if (!active) return;
        setUser(profile);
      })
      .catch((error: Error) => {
        if (active) setNotice(error.message);
      });
    return () => {
      active = false;
    };
  }, [api, token]);

  if (isDisplay)
    return (
      <DisplayScreen
        darkMode={darkMode}
        onToggleTheme={toggleTheme}
        liveHighlights={liveHighlights}
      />
    );
  if (!token || !user) {
    return (
      <LoginScreen
        onLogin={signIn}
        onRegister={registerStudent}
        darkMode={darkMode}
        onToggleTheme={toggleTheme}
      />
    );
  }

  const shellProps = {
    user,
    onSignOut: signOut,
    darkMode,
    onToggleTheme: toggleTheme,
    liveHighlights,
    onToggleLiveHighlights: toggleLiveHighlights,
  };
  if (isFullHistory && user.role !== "student") {
    return <FullHistoryPage {...shellProps} api={api} />;
  }
  if (user.role === "student") {
    return (
      <StudentApp
        {...shellProps}
        api={api}
        services={services}
        notice={notice}
        clearNotice={() => setNotice("")}
      />
    );
  }
  if (user.role === "admin") {
    if (isStudentList) {
      return <StudentListPage {...shellProps} api={api} />;
    }
    if (isSettingsPage) {
      return <SettingsPage {...shellProps} api={api} />;
    }
    return (
      <AdminApp
        {...shellProps}
        api={api}
        notice={notice}
        clearNotice={() => setNotice("")}
      />
    );
  }
  return (
    <OperatorApp
      {...shellProps}
      api={api}
      notice={notice}
      clearNotice={() => setNotice("")}
    />
  );
}

function LoginScreen({
  onLogin,
  onRegister,
  darkMode,
  onToggleTheme,
}: {
  onLogin: (identifier: string, password: string) => Promise<void>;
  onRegister: (
    schoolId: string,
    fullName: string,
    email: string,
    password: string,
  ) => Promise<void>;
  darkMode: boolean;
  onToggleTheme: () => void;
}) {
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      if (creatingAccount) {
        if (password !== confirmPassword) {
          setError("Passwords do not match.");
          return;
        }
        await onRegister(identifier, fullName, email, password);
      } else {
        await onLogin(identifier, password);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Sign in failed.");
    } finally {
      setLoading(false);
    }
  }

  function toggleAccountMode() {
    setCreatingAccount(!creatingAccount);
    setError("");
    setPassword("");
    setConfirmPassword("");
  }

  return (
    <main className="login-page">
      <section className="login-panel">
        <div className="login-topline">
          <a className="brand brand-dark" href={appPath()}>
            <CampusMark />
            <span>
              Campus<span className="brand-light">Queue</span>
            </span>
          </a>
          <ThemeToggle darkMode={darkMode} onToggle={onToggleTheme} />
        </div>
        <div className="login-content">
          <h1>{creatingAccount ? "Create your account" : "Welcome back"}</h1>
          <p>
            {creatingAccount
              ? "Register to join the campus finance queue."
              : "Sign in to manage your queue and finance services."}
          </p>
          <form className="login-form" onSubmit={submit}>
            <label htmlFor="login-id">
              {creatingAccount ? "Student ID" : "School ID or staff username"}
            </label>
            <input
              id="login-id"
              autoComplete="username"
              maxLength={40}
              required
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder="Enter school ID"
            />
            {creatingAccount && (
              <>
                <label htmlFor="register-name">Full name</label>
                <input
                  id="register-name"
                  autoComplete="name"
                  maxLength={160}
                  required
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  placeholder="Enter your full name"
                />
                <label htmlFor="register-email">Email address</label>
                <input
                  id="register-email"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="Enter email address"
                />
              </>
            )}
            <label htmlFor="login-password">
              {creatingAccount ? "Create password" : "Password"}
              {!creatingAccount && (
                <a href="mailto:finance-office@example.edu?subject=Queue%20portal%20account">
                  Need help?
                </a>
              )}
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete={
                creatingAccount ? "new-password" : "current-password"
              }
              minLength={creatingAccount ? 12 : undefined}
              maxLength={200}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={
                creatingAccount
                  ? "At least 12 characters"
                  : "Enter your password"
              }
            />
            {creatingAccount && (
              <>
                <label htmlFor="register-confirm-password">
                  Confirm password
                </label>
                <input
                  id="register-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  maxLength={200}
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  placeholder="Enter your password again"
                />
              </>
            )}
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            <button
              className="button button-primary button-wide"
              disabled={loading}
            >
              {loading ? (
                creatingAccount ? (
                  "Creating account…"
                ) : (
                  "Signing in…"
                )
              ) : (
                <>
                  {creatingAccount
                    ? "Create student account"
                    : "Sign in to your account"}{" "}
                  <ArrowRight size={17} />
                </>
              )}
            </button>
          </form>
          <button
            type="button"
            className="login-mode-toggle"
            disabled={loading}
            onClick={toggleAccountMode}
          >
            {creatingAccount
              ? "Already have an account? Sign in"
              : "New student? Create an account"}
          </button>
          <div className="login-support">
            <ShieldCheck size={15} /> Your information is secure and only used
            for finance services.
          </div>
        </div>
        <div className="login-footer">
          <span>© 2026 Campus Finance</span>
          <a href={appPath("/display")}>
            View queue display <ArrowUpRight size={13} />
          </a>
        </div>
      </section>
    </main>
  );
}

function Sidebar({
  user,
  onSignOut,
  onOpenAccount,
  activeSection,
  liveHighlights,
}: {
  user: User;
  onSignOut: () => void;
  onOpenAccount: () => void;
  activeSection: string;
  liveHighlights: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(true);
  const isStudentListPage =
    user.role === "admin" && location.pathname === appPath("/students");
  const isHistoryPage =
    user.role !== "student" && location.pathname === appPath("/history");
  const isSettingsPage =
    user.role === "admin" && location.pathname === appPath("/settings");
  const isSeparatePage = isStudentListPage || isHistoryPage || isSettingsPage;
  const isDashboardPage = !isSeparatePage;
  const sectionHref = (section: string) =>
    isSeparatePage ? `${appPath("/")}#${section}` : `#${section}`;
  return (
    <aside className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}>
      <div className="sidebar-brand-row">
        <a href={appPath("/")} className="brand">
          <CampusMark />
          <span>
            Campus<span className="brand-light">Queue</span>
          </span>
        </a>
        <button
          className="mobile-menu-button"
          type="button"
          aria-label={menuOpen ? "Close navigation" : "Open navigation"}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>
      <div className="sidebar-caption">WORKSPACE</div>
      <nav className="side-nav">
        {user.role === "student" ? (
          <>
            <a
              className={`side-link ${activeSection === "overview" && isDashboardPage ? "active" : ""}`}
              href={sectionHref("overview")}
              aria-current={
                activeSection === "overview" && isDashboardPage
                  ? "location"
                  : undefined
              }
              onClick={() => setMenuOpen(false)}
            >
              <LayoutDashboard size={17} /> Overview
            </a>
            <a
              className={`side-link ${activeSection === "tickets" ? "active" : ""}`}
              href="#tickets"
              aria-current={
                activeSection === "tickets" ? "location" : undefined
              }
              onClick={() => setMenuOpen(false)}
            >
              <Ticket size={17} /> My tickets
            </a>
          </>
        ) : (
          <>
            <div className="side-nav-group">
              <button
                className="side-link side-nav-toggle"
                type="button"
                aria-expanded={overviewOpen}
                aria-controls="overview-subnav"
                onClick={() => setOverviewOpen(!overviewOpen)}
              >
                <House size={17} /> Home{" "}
                <ChevronDown
                  size={14}
                  className={overviewOpen ? "is-open" : ""}
                />
              </button>
              {overviewOpen && (
                <div className="side-nav-submenu" id="overview-subnav">
                  <a
                    className={`side-link side-link-sub ${activeSection === "overview" && isDashboardPage ? "active" : ""}`}
                    href={sectionHref("overview")}
                    aria-current={
                      activeSection === "overview" && isDashboardPage
                        ? "location"
                        : undefined
                    }
                    onClick={() => setMenuOpen(false)}
                  >
                    <LayoutDashboard size={15} /> Overview
                  </a>
                  <a
                    className={`side-link side-link-sub ${activeSection === "queue" && isDashboardPage ? "active" : ""}`}
                    href={sectionHref("queue")}
                    aria-current={
                      activeSection === "queue" && isDashboardPage
                        ? "location"
                        : undefined
                    }
                    onClick={() => setMenuOpen(false)}
                  >
                    <Users size={15} /> Queue{" "}
                    <span
                      className={`nav-count ${liveHighlights ? "is-highlighted" : ""}`}
                    >
                      Live
                    </span>
                  </a>
                </div>
              )}
            </div>
            {user.role === "admin" && (
              <a
                className={`side-link ${isStudentListPage ? "active" : ""}`}
                href={appPath("/students")}
                aria-current={isStudentListPage ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
              >
                <Users size={17} /> Students
              </a>
            )}
            {user.role === "admin" && (
              <a
                className={`side-link ${isSettingsPage ? "active" : ""}`}
                href={appPath("/settings")}
                aria-current={isSettingsPage ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
              >
                <Settings2 size={17} /> Settings
              </a>
            )}
            <a
              className={`side-link ${isHistoryPage ? "active" : ""}`}
              href={appPath("/history")}
              aria-current={isHistoryPage ? "page" : undefined}
              onClick={() => setMenuOpen(false)}
            >
              <CalendarDays size={17} /> History
            </a>
          </>
        )}
        <a
          className="side-link"
          href={appPath("/display")}
          target="_blank"
          onClick={() => setMenuOpen(false)}
        >
          <ArrowUpRight size={17} /> Public display
        </a>
      </nav>
      <div className="sidebar-spacer" />
      {user.role === "student" && (
        <div className="help-card">
          <div className="help-orb">
            <CircleHelp size={17} />
          </div>
          <strong>Here to help</strong>
          <span>Questions about your ticket?</span>
          <a href="mailto:finance-office@example.edu">
            Contact finance <ArrowRight size={13} />
          </a>
        </div>
      )}
      <button
        className="profile-button"
        type="button"
        aria-label="Open profile"
        onClick={() => {
          setMenuOpen(false);
          onOpenAccount();
        }}
      >
        <div className="avatar avatar-small">
          {user.profilePhoto ? (
            <img src={user.profilePhoto} alt="" />
          ) : (
            initials(user.displayName)
          )}
        </div>
        <span className="profile-label">
          <strong>{user.displayName}</strong>
          <small>
            {user.role === "student"
              ? "Student account"
              : `${user.role === "admin" ? "Administrator" : "Finance staff"}`}
          </small>
        </span>
        <ChevronDown size={15} className="profile-chevron" />
      </button>
      <button className="sign-out-button" onClick={onSignOut}>
        <LogOut size={15} /> Sign out
      </button>
    </aside>
  );
}

function Topbar({
  title,
  user,
  breadcrumbs,
  darkMode,
  onToggleTheme,
  onOpenAccount,
  liveHighlights,
  onToggleLiveHighlights,
}: {
  title: string;
  user: User;
  breadcrumbs?: string;
  darkMode: boolean;
  onToggleTheme: () => void;
  onOpenAccount: () => void;
  liveHighlights: boolean;
  onToggleLiveHighlights: () => void;
}) {
  return (
    <header className="topbar">
      <div className="topbar-title">
        {user.role === "student" ? (
          <h1>STUDENT PORTAL</h1>
        ) : (
          <>
            <div className="breadcrumb">{breadcrumbs ?? "FINANCE OFFICE"}</div>
            <h1>{title}</h1>
          </>
        )}
      </div>
      <div className="topbar-actions">
        {user.role !== "student" && (
          <button
            className={`status-chip live-highlights-toggle ${liveHighlights ? "is-on" : "is-off"}`}
            type="button"
            aria-label={`System operational. Live highlights ${liveHighlights ? "on" : "off"}`}
            aria-pressed={liveHighlights}
            onClick={onToggleLiveHighlights}
            title="Toggle live icon highlights"
          >
            <i /> System operational
          </button>
        )}
        <ThemeToggle darkMode={darkMode} onToggle={onToggleTheme} />
        <button className="icon-button" aria-label="Notifications">
          <Bell size={17} />
          <i className="notification-dot" />
        </button>
        <button
          className="topbar-account-button"
          type="button"
          onClick={onOpenAccount}
          aria-label="Open profile"
        >
          <div className="avatar">
            {user.profilePhoto ? (
              <img src={user.profilePhoto} alt="" />
            ) : (
              initials(user.displayName)
            )}
          </div>
        </button>
      </div>
    </header>
  );
}

function ThemeToggle({
  darkMode,
  onToggle,
}: {
  darkMode: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      className="theme-toggle"
      type="button"
      onClick={onToggle}
      aria-label={`Switch to ${darkMode ? "light" : "dark"} mode`}
      title={`Switch to ${darkMode ? "light" : "dark"} mode`}
      aria-pressed={darkMode}
    >
      {darkMode ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  );
}

function Notice({ message, clear }: { message: string; clear: () => void }) {
  if (!message) return null;
  return (
    <div className="notice">
      <span>{message}</span>
      <button onClick={clear} aria-label="Dismiss">
        ×
      </button>
    </div>
  );
}

async function requestStudentNotificationPermission() {
  if (!("Notification" in window) || Notification.permission === "granted") {
    return "";
  }
  if (Notification.permission === "denied") {
    return "Browser notifications are blocked. Enable them in this site's browser settings to receive alerts.";
  }
  try {
    const permission = await Notification.requestPermission();
    return permission === "denied"
      ? "Browser notifications are blocked. Enable them in this site's browser settings to receive alerts."
      : "";
  } catch {
    return "The browser could not request notification permission. Check this site's browser settings.";
  }
}

function ConfirmationDialog({
  title,
  description,
  confirmLabel,
  error,
  busy,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  error?: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return createPortal(
    <div
      className="signout-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <section
        className="signout-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-confirm-title"
        aria-describedby="delete-confirm-description"
      >
        <div className="signout-icon">
          <Trash2 size={19} />
        </div>
        <h2 id="delete-confirm-title">{title}</h2>
        <p id="delete-confirm-description">{description}</p>
        {error && (
          <div className="inline-error" role="alert">
            {error}
          </div>
        )}
        <div className="signout-actions">
          <button
            className="signout-cancel"
            type="button"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            className="signout-confirm"
            type="button"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "Deleting…" : confirmLabel}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

function Layout({
  user,
  onSignOut,
  api,
  title,
  breadcrumbs,
  children,
  darkMode,
  onToggleTheme,
  liveHighlights,
  onToggleLiveHighlights,
}: {
  user: User;
  onSignOut: () => void;
  title: string;
  breadcrumbs?: string;
  children: ReactNode;
  api: ReturnType<typeof useApi>;
  darkMode: boolean;
  onToggleTheme: () => void;
  liveHighlights: boolean;
  onToggleLiveHighlights: () => void;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState("overview");
  const [accountOpen, setAccountOpen] = useState(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [photoRemoveConfirmOpen, setPhotoRemoveConfirmOpen] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [accountDetails, setAccountDetails] = useState<User | null>(null);
  const [profileUser, setProfileUser] = useState(user);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoRemoving, setPhotoRemoving] = useState(false);
  const [cropSelection, setCropSelection] = useState<PhotoCropSelection | null>(
    null,
  );
  const [cropZoom, setCropZoom] = useState(1);
  const [cropOffset, setCropOffset] = useState({ x: 0, y: 0 });
  const cropDragRef = useRef<{
    pointerX: number;
    pointerY: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setProfileUser(user);
  }, [user]);
  useEffect(
    () => () => {
      if (cropSelection) URL.revokeObjectURL(cropSelection.url);
    },
    [cropSelection],
  );

  useEffect(() => {
    if (!accountOpen) return;
    let active = true;
    setAccountDetails(null);
    setAccountError("");
    setAccountLoading(true);
    api<{ user: User }>("/me")
      .then(({ user: profile }) => {
        if (active) {
          setAccountDetails(profile);
          setProfileUser(profile);
        }
      })
      .catch((error: unknown) => {
        if (active)
          setAccountError(
            error instanceof Error
              ? error.message
              : "Account details could not be loaded.",
          );
      })
      .finally(() => {
        if (active) setAccountLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountOpen, api]);

  const selectProfilePhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setPhotoError("");
    try {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        throw new Error("Choose a JPEG, PNG, or WebP image.");
      }
      const image = await createImageBitmap(file);
      const url = URL.createObjectURL(file);
      setCropSelection({ file, url, width: image.width, height: image.height });
      setCropZoom(1);
      setCropOffset({ x: 0, y: 0 });
      image.close();
    } catch (error) {
      setPhotoError(
        error instanceof Error
          ? error.message
          : "This image could not be opened.",
      );
    } finally {
      if (photoInputRef.current) photoInputRef.current.value = "";
    }
  };

  const uploadProfilePhoto = async () => {
    if (!cropSelection) return;
    setPhotoError("");
    setPhotoUploading(true);
    try {
      const photo = await prepareProfilePhoto(
        cropSelection.file,
        cropSelection.width,
        cropSelection.height,
        cropZoom,
        cropOffset,
      );
      const result = await api<{ profilePhoto: string }>("/me/photo", {
        method: "PUT",
        headers: { "Content-Type": "image/jpeg" },
        body: photo,
      });
      setAccountDetails((current) =>
        current ? { ...current, profilePhoto: result.profilePhoto } : current,
      );
      setProfileUser((current) => ({
        ...current,
        profilePhoto: result.profilePhoto,
      }));
      setCropSelection(null);
    } catch (error) {
      setPhotoError(
        error instanceof Error
          ? error.message
          : "Your profile picture could not be uploaded.",
      );
    } finally {
      setPhotoUploading(false);
    }
  };

  const removeProfilePhoto = async () => {
    setPhotoError("");
    setPhotoRemoving(true);
    try {
      await api("/me/photo", { method: "DELETE" });
      setAccountDetails((current) =>
        current ? { ...current, profilePhoto: null } : current,
      );
      setProfileUser((current) => ({ ...current, profilePhoto: null }));
      setPhotoRemoveConfirmOpen(false);
    } catch (error) {
      setPhotoError(
        error instanceof Error
          ? error.message
          : "Your profile picture could not be removed.",
      );
    } finally {
      setPhotoRemoving(false);
    }
  };

  const cropScale = cropSelection
    ? Math.max(
        PROFILE_CROP_SIZE / cropSelection.width,
        PROFILE_CROP_SIZE / cropSelection.height,
      ) * cropZoom
    : 1;
  const updateCropOffset = (x: number, y: number) => {
    if (!cropSelection) return;
    const maxX = Math.max(
      0,
      (cropSelection.width * cropScale - PROFILE_CROP_SIZE) / 2,
    );
    const maxY = Math.max(
      0,
      (cropSelection.height * cropScale - PROFILE_CROP_SIZE) / 2,
    );
    setCropOffset({
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    });
  };

  useEffect(() => {
    if (!accountOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || signOutConfirmOpen) return;
      if (photoRemoveConfirmOpen) {
        setPhotoRemoveConfirmOpen(false);
        return;
      }
      if (photoPreview) {
        setPhotoPreview(null);
        return;
      }
      if (cropSelection) setCropSelection(null);
      else setAccountOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [
    accountOpen,
    cropSelection,
    photoPreview,
    photoRemoveConfirmOpen,
    signOutConfirmOpen,
  ]);

  useEffect(() => {
    if (!signOutConfirmOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSignOutConfirmOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [signOutConfirmOpen]);

  const requestSignOut = () => setSignOutConfirmOpen(true);
  const confirmSignOut = () => {
    setSignOutConfirmOpen(false);
    onSignOut();
  };

  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;

    const updateActiveSection = () => {
      const sections = Array.from(
        content.querySelectorAll<HTMLElement>("[id]"),
      ).filter((section) =>
        ["tickets", "queue", "history", "settings"].includes(section.id),
      );
      const activationLine = window.innerHeight * 0.35;
      const currentSection = sections
        .filter(
          (section) => section.getBoundingClientRect().top <= activationLine,
        )
        .at(-1);
      setActiveSection(currentSection?.id ?? "overview");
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
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);

    const targets = content.querySelectorAll<HTMLElement>(
      ".stats-grid > .stat-card, .section-block, .operator-toolbar, .student-hero",
    );
    targets.forEach((target) => target.classList.add("scroll-reveal"));
    const showAll = () =>
      targets.forEach((target) => target.classList.add("is-visible"));
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !("IntersectionObserver" in window)
    ) {
      showAll();
      return () => {
        window.removeEventListener("scroll", onScroll);
        window.removeEventListener("resize", onScroll);
        if (scrollFrame) window.cancelAnimationFrame(scrollFrame);
      };
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const target = entry.target as HTMLElement;
          if (entry.isIntersecting) {
            target.classList.add("is-visible", "is-in-view");
          } else {
            target.classList.remove("is-in-view");
          }
        });
      },
      { threshold: 0.15, rootMargin: "0px 0px -8% 0px" },
    );

    targets.forEach((target) => observer.observe(target));
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (scrollFrame) window.cancelAnimationFrame(scrollFrame);
    };
  }, []);

  return (
    <div className="app-shell">
      <Sidebar
        user={profileUser}
        onSignOut={requestSignOut}
        onOpenAccount={() => setAccountOpen(true)}
        activeSection={activeSection}
        liveHighlights={liveHighlights}
      />
      <main className="main-area">
        <Topbar
          title={title}
          user={profileUser}
          breadcrumbs={breadcrumbs}
          darkMode={darkMode}
          onToggleTheme={onToggleTheme}
          onOpenAccount={() => setAccountOpen(true)}
          liveHighlights={liveHighlights}
          onToggleLiveHighlights={onToggleLiveHighlights}
        />
        <div className="page-content" ref={contentRef}>
          {children}
        </div>
      </main>
      {accountOpen && (
        <div
          className="account-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setAccountOpen(false);
          }}
        >
          <section
            className="account-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Profile details"
          >
            <header className="account-dialog-header">
              <span className="account-eyebrow">YOUR PROFILE</span>
              <button
                className="account-close"
                type="button"
                aria-label="Close account details"
                onClick={() => setAccountOpen(false)}
              >
                <X size={19} />
              </button>
            </header>
            <div className="account-identity">
              <div className="profile-photo-wrap">
                {accountDetails?.profilePhoto ? (
                  <button
                    className="avatar avatar-large avatar-preview-trigger"
                    type="button"
                    aria-label="View full profile photo"
                    onClick={() =>
                      setPhotoPreview(accountDetails.profilePhoto ?? null)
                    }
                  >
                    <img src={accountDetails.profilePhoto} alt="" />
                  </button>
                ) : (
                  <div className="avatar avatar-large">
                    {initials(accountDetails?.displayName ?? user.displayName)}
                  </div>
                )}
                {accountDetails?.profilePhoto && (
                  <button
                    className="profile-photo-remove"
                    type="button"
                    aria-label="Remove profile picture"
                    title="Remove profile picture"
                    onClick={() => {
                      setPhotoError("");
                      setPhotoRemoveConfirmOpen(true);
                    }}
                    disabled={photoUploading || photoRemoving}
                  >
                    <X size={13} />
                  </button>
                )}
                <input
                  ref={photoInputRef}
                  className="profile-photo-input"
                  id="profile-photo-input"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(event) => void selectProfilePhoto(event)}
                  disabled={photoUploading || photoRemoving}
                />
                <div className="profile-photo-actions">
                  <label
                    className={`profile-photo-button ${photoUploading || photoRemoving ? "is-uploading" : ""}`}
                    htmlFor="profile-photo-input"
                  >
                    <Camera size={13} />{" "}
                    {accountDetails?.profilePhoto
                      ? "Change photo"
                      : "Add photo"}
                  </label>
                </div>
              </div>
              <div>
                <strong>
                  {accountDetails?.displayName ?? user.displayName}
                </strong>
                <span>{accountDetails?.role ?? user.role}</span>
              </div>
            </div>
            {accountLoading && (
              <p className="account-loading" role="status">
                Loading your account details…
              </p>
            )}
            {accountError && (
              <p className="account-error" role="alert">
                {accountError}
              </p>
            )}
            {photoError && (
              <p className="account-error" role="alert">
                {photoError}
              </p>
            )}
            {accountDetails && (
              <dl className="account-details">
                <div>
                  <dt>Account type</dt>
                  <dd>
                    {accountDetails.role === "admin"
                      ? "Administrator"
                      : accountDetails.role === "cashier"
                        ? "Finance staff"
                        : "Student"}
                  </dd>
                </div>
                {accountDetails.schoolId && (
                  <div>
                    <dt>Student ID</dt>
                    <dd>{accountDetails.schoolId}</dd>
                  </div>
                )}
                {accountDetails.username && (
                  <div>
                    <dt>Username</dt>
                    <dd>{accountDetails.username}</dd>
                  </div>
                )}
                <div>
                  <dt>Email</dt>
                  <dd>{accountDetails.email || "Not provided"}</dd>
                </div>
              </dl>
            )}
            <button
              className="account-sign-out"
              type="button"
              onClick={requestSignOut}
            >
              <LogOut size={17} /> Sign out
            </button>
          </section>
        </div>
      )}
      {cropSelection && (
        <div
          className="crop-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !photoUploading)
              setCropSelection(null);
          }}
        >
          <section
            className="crop-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="photo-crop-title"
          >
            <header className="account-dialog-header">
              <div>
                <span className="account-eyebrow">PROFILE PHOTO</span>
                <h2 id="photo-crop-title">Crop your photo</h2>
              </div>
              <button
                className="account-close"
                type="button"
                aria-label="Cancel photo crop"
                disabled={photoUploading}
                onClick={() => setCropSelection(null)}
              >
                <X size={19} />
              </button>
            </header>
            <p className="crop-help">
              Drag to reposition, then adjust the zoom.
            </p>
            {photoError && (
              <p className="account-error" role="alert">
                {photoError}
              </p>
            )}
            <div
              className="photo-crop-viewport"
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                cropDragRef.current = {
                  pointerX: event.clientX,
                  pointerY: event.clientY,
                  offsetX: cropOffset.x,
                  offsetY: cropOffset.y,
                };
              }}
              onPointerMove={(event) => {
                const drag = cropDragRef.current;
                if (
                  drag &&
                  event.currentTarget.hasPointerCapture(event.pointerId)
                ) {
                  updateCropOffset(
                    drag.offsetX + event.clientX - drag.pointerX,
                    drag.offsetY + event.clientY - drag.pointerY,
                  );
                }
              }}
              onPointerUp={() => {
                cropDragRef.current = null;
              }}
              onPointerCancel={() => {
                cropDragRef.current = null;
              }}
            >
              <img
                src={cropSelection.url}
                alt="Selected photo crop preview"
                draggable={false}
                style={{
                  width: cropSelection.width * cropScale,
                  height: cropSelection.height * cropScale,
                  left: "50%",
                  top: "50%",
                  transform: `translate(calc(-50% + ${cropOffset.x}px), calc(-50% + ${cropOffset.y}px))`,
                }}
              />
            </div>
            <label className="crop-zoom-label" htmlFor="photo-crop-zoom">
              Zoom
            </label>
            <input
              id="photo-crop-zoom"
              className="crop-zoom"
              type="range"
              min="1"
              max="3"
              step="0.01"
              value={cropZoom}
              onChange={(event) => {
                const zoom = Number(event.target.value);
                setCropZoom(zoom);
                const scale =
                  Math.max(
                    PROFILE_CROP_SIZE / cropSelection.width,
                    PROFILE_CROP_SIZE / cropSelection.height,
                  ) * zoom;
                const maxX = Math.max(
                  0,
                  (cropSelection.width * scale - PROFILE_CROP_SIZE) / 2,
                );
                const maxY = Math.max(
                  0,
                  (cropSelection.height * scale - PROFILE_CROP_SIZE) / 2,
                );
                setCropOffset((current) => ({
                  x: Math.max(-maxX, Math.min(maxX, current.x)),
                  y: Math.max(-maxY, Math.min(maxY, current.y)),
                }));
              }}
              disabled={photoUploading}
            />
            <div className="crop-actions">
              <button
                className="signout-cancel"
                type="button"
                disabled={photoUploading}
                onClick={() => setCropSelection(null)}
              >
                Cancel
              </button>
              <button
                className="crop-save"
                type="button"
                disabled={photoUploading}
                onClick={() => void uploadProfilePhoto()}
              >
                {photoUploading ? "Saving…" : "Save photo"}
              </button>
            </div>
          </section>
        </div>
      )}
      {photoPreview && (
        <div
          className="photo-preview-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPhotoPreview(null);
          }}
        >
          <section
            className="photo-preview-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Full profile photo"
          >
            <button
              className="photo-preview-close"
              type="button"
              aria-label="Close full photo"
              onClick={() => setPhotoPreview(null)}
            >
              <X size={20} />
            </button>
            <img
              src={photoPreview}
              alt={`${accountDetails?.displayName ?? user.displayName}'s profile photo`}
            />
          </section>
        </div>
      )}
      {photoRemoveConfirmOpen &&
        createPortal(
          <div
            className="signout-backdrop photo-remove-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !photoRemoving)
                setPhotoRemoveConfirmOpen(false);
            }}
          >
            <section
              className="signout-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="photo-remove-title"
              aria-describedby="photo-remove-description"
            >
              <div className="signout-icon">
                <Trash2 size={19} />
              </div>
              <h2 id="photo-remove-title">Remove profile photo?</h2>
              <p id="photo-remove-description">
                Your profile photo will be deleted and your initials will be
                shown instead.
              </p>
              {photoError && (
                <p className="account-error" role="alert">
                  {photoError}
                </p>
              )}
              <div className="signout-actions">
                <button
                  className="signout-cancel"
                  type="button"
                  disabled={photoRemoving}
                  onClick={() => setPhotoRemoveConfirmOpen(false)}
                >
                  Cancel
                </button>
                <button
                  className="signout-confirm"
                  type="button"
                  disabled={photoRemoving}
                  onClick={() => void removeProfilePhoto()}
                >
                  {photoRemoving ? "Removing…" : "Remove photo"}
                </button>
              </div>
            </section>
          </div>,
          document.body,
        )}
      {signOutConfirmOpen && (
        <div
          className="signout-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget)
              setSignOutConfirmOpen(false);
          }}
        >
          <section
            className="signout-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="signout-title"
            aria-describedby="signout-description"
          >
            <div className="signout-icon">
              <LogOut size={19} />
            </div>
            <h2 id="signout-title">Sign out?</h2>
            <p id="signout-description">
              Are you sure you want to sign out of your account?
            </p>
            <div className="signout-actions">
              <button
                className="signout-cancel"
                type="button"
                onClick={() => setSignOutConfirmOpen(false)}
              >
                Cancel
              </button>
              <button
                className="signout-confirm"
                type="button"
                onClick={confirmSignOut}
              >
                Sign out
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  detail,
  icon,
  accent,
}: {
  label: string;
  value: string | number;
  detail: string;
  icon: ReactNode;
  accent?: boolean;
}) {
  return (
    <article className={`stat-card ${accent ? "stat-accent" : ""}`}>
      <div className="stat-top">
        <span>{label}</span>
        <span className="stat-icon">{icon}</span>
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-detail">{detail}</div>
    </article>
  );
}

function Status({ value }: { value: string }) {
  const label = value === "serving" ? "Now serving" : value;
  return (
    <span className={`status status-${value}`}>
      {value === "completed" ? (
        <Check size={12} />
      ) : value === "serving" ? (
        <i />
      ) : null}
      {label}
    </span>
  );
}

function ActionMenu({
  label,
  onEdit,
  onDelete,
  editDisabled = false,
  deleteDisabled = false,
}: {
  label: string;
  onEdit: () => void;
  onDelete: () => void;
  editDisabled?: boolean;
  deleteDisabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (
        !menuRef.current?.contains(event.target as Node) &&
        !buttonRef.current?.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const closeOnScroll = () => setOpen(false);
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("scroll", closeOnScroll, true);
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
    const top =
      rect.bottom + menuHeight > window.innerHeight
        ? Math.max(8, rect.top - menuHeight - 4)
        : rect.bottom + 4;
    setPosition({
      top,
      left: Math.max(
        8,
        Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8),
      ),
    });
    setOpen(true);
  };

  return (
    <>
      <button
        ref={buttonRef}
        className="more-button action-menu-trigger"
        type="button"
        aria-label={`${label} actions`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggleMenu}
      >
        <MoreHorizontal size={18} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="action-menu-popover"
            role="menu"
            style={{ top: position.top, left: position.left }}
          >
            <button
              type="button"
              role="menuitem"
              disabled={editDisabled}
              onClick={() => {
                setOpen(false);
                onEdit();
              }}
            >
              <Pencil size={14} /> Edit
            </button>
            <button
              type="button"
              role="menuitem"
              className="action-menu-delete"
              disabled={deleteDisabled}
              onClick={() => {
                setOpen(false);
                onDelete();
              }}
            >
              <Trash2 size={14} /> Delete
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}

function TicketTable({
  rows,
  staff = false,
  showActions = true,
  studentActions = false,
  emptyMessage,
  emptyDescription,
  onAction,
  onEditTicket,
  onDeleteTicket,
  onStudentEdit,
  onStudentCancel,
}: {
  rows: TicketRow[];
  staff?: boolean;
  showActions?: boolean;
  studentActions?: boolean;
  emptyMessage?: string;
  emptyDescription?: string;
  onAction?: (
    action: "next" | "recall" | "complete" | "transfer",
    row: TicketRow,
  ) => void;
  onEditTicket?: (row: TicketRow) => void;
  onDeleteTicket?: (row: TicketRow) => void;
  onStudentEdit?: (row: TicketRow) => void;
  onStudentCancel?: (row: TicketRow) => void;
}) {
  if (!rows.length)
    return (
      <div className="empty-state">
        <div className="empty-icon">
          <Ticket size={22} />
        </div>
        <strong>{emptyMessage ?? "No tickets yet"}</strong>
        <span>
          {emptyDescription ??
            (emptyMessage
              ? "All tickets for this date have been served."
              : "When tickets are created, they’ll appear here.")}
        </span>
      </div>
    );
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {staff && <th>STUDENT</th>}
            <th>TICKET</th>
            <th>SERVICE</th>
            {staff && <th>WAIT TIME</th>}
            <th>DATE</th>
            <th>STATUS</th>
            {((staff && showActions) || studentActions) && <th>ACTION</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              {staff && (
                <td>
                  <div className="student-cell">
                    <div className="avatar avatar-table">
                      {initials(row.student_name ?? "?")}
                    </div>
                    <span>
                      <strong>{row.student_name}</strong>
                      <small>{row.school_id}</small>
                    </span>
                  </div>
                </td>
              )}
              <td>
                <span className="ticket-code">{row.ticket_number}</span>
              </td>
              <td>{row.transaction_name}</td>
              {staff && (
                <td className="wait-cell">
                  {row.status === "waiting" ? (
                    <>
                      <Clock3 size={14} /> {elapsed(row.created_at)}
                    </>
                  ) : row.status === "serving" ? (
                    "In service"
                  ) : (
                    dateTime(row.served_at)
                  )}
                </td>
              )}
              <td>{shortDate(row.scheduled_date)}</td>
              <td>
                <Status value={row.status} />
                {!staff && row.status === "serving" && row.counter_name && (
                  <span className="student-serving-counter">
                    {row.counter_name}
                  </span>
                )}
              </td>
              {staff && showActions && (
                <td>
                  {onEditTicket && onDeleteTicket ? (
                    <ActionMenu
                      label={`Ticket ${row.ticket_number}`}
                      editDisabled={row.status !== "waiting"}
                      onEdit={() => onEditTicket(row)}
                      onDelete={() => onDeleteTicket(row)}
                    />
                  ) : row.status === "waiting" || row.status === "serving" ? (
                    <div className="row-actions">
                      {row.status === "waiting" ? (
                        <button
                          className="tiny-button tiny-primary"
                          onClick={() => onAction?.("next", row)}
                        >
                          Call next <ArrowRight size={13} />
                        </button>
                      ) : (
                        <>
                          <button
                            className="tiny-button"
                            onClick={() => onAction?.("recall", row)}
                          >
                            Recall
                          </button>
                          <button
                            className="tiny-button tiny-primary"
                            onClick={() => onAction?.("complete", row)}
                          >
                            <Check size={13} /> Complete
                          </button>
                          <button
                            className="tiny-button"
                            title="Transfer"
                            onClick={() => onAction?.("transfer", row)}
                          >
                            <ArrowRight size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    <button className="more-button" aria-label="More actions">
                      <MoreHorizontal size={18} />
                    </button>
                  )}
                </td>
              )}
              {studentActions && (
                <td>
                  {row.status === "waiting" ? (
                    <div className="row-actions">
                      <button
                        className="tiny-button"
                        type="button"
                        onClick={() => onStudentEdit?.(row)}
                      >
                        <Pencil size={12} /> Edit
                      </button>
                      <button
                        className="tiny-button tiny-danger"
                        type="button"
                        onClick={() => onStudentCancel?.(row)}
                      >
                        <Trash2 size={12} /> Cancel
                      </button>
                    </div>
                  ) : (
                    <span className="student-ticket-no-action">—</span>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StudentApp({
  user,
  onSignOut,
  api,
  services,
  notice,
  clearNotice,
  darkMode,
  onToggleTheme,
  liveHighlights,
  onToggleLiveHighlights,
}: {
  user: User;
  onSignOut: () => void;
  api: ReturnType<typeof useApi>;
  services: ServiceType[];
  notice: string;
  clearNotice: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  liveHighlights: boolean;
  onToggleLiveHighlights: () => void;
}) {
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [selection, setSelection] = useState("");
  const [ticketNotice, setTicketNotice] = useState<TicketNotice | null>(null);
  const [error, setError] = useState("");
  const [ticketActionError, setTicketActionError] = useState("");
  const [editingTicket, setEditingTicket] = useState<TicketRow | null>(null);
  const [editServiceId, setEditServiceId] = useState("");
  const [savingTicketEdit, setSavingTicketEdit] = useState(false);
  const [cancellingTicket, setCancellingTicket] = useState<TicketRow | null>(
    null,
  );
  const [savingTicketCancellation, setSavingTicketCancellation] =
    useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [averageWait, setAverageWait] = useState<number | string | null>(null);
  const [averageWaitError, setAverageWaitError] = useState(false);
  const [queuePreview, setQueuePreview] = useState<StudentQueuePreview | null>(
    null,
  );
  const [queuePreviewError, setQueuePreviewError] = useState("");
  const ticketStatusesRef = useRef<Map<number, string> | null>(null);
  const servingAudioRef = useRef<HTMLAudioElement | null>(null);
  const notificationPlaysRemainingRef = useRef(0);
  const playServingNotification = useCallback(() => {
    const audio = servingAudioRef.current;
    if (!audio) return;
    notificationPlaysRemainingRef.current = 4;
    audio.pause();
    audio.currentTime = 0;
    const playNext = () => {
      if (notificationPlaysRemainingRef.current === 0) return;
      notificationPlaysRemainingRef.current -= 1;
      audio.currentTime = 0;
      void audio.play().catch(() => {
        notificationPlaysRemainingRef.current = 0;
        setError(
          "Your browser blocked the notification sound. Check your browser’s sound permissions.",
        );
      });
    };
    audio.onended = playNext;
    playNext();
  }, []);
  const load = useCallback(
    async (recalledTicketId?: number) => {
      const data = await api<{ tickets: TicketRow[] }>("/student/tickets");
      const previousStatuses = ticketStatusesRef.current;
      const newlyServing =
        previousStatuses !== null &&
        data.tickets.some(
          (ticket) =>
            ticket.status === "serving" &&
            previousStatuses.get(ticket.id) !== "serving",
        );
      const recalledTicketIsServing =
        recalledTicketId !== undefined &&
        data.tickets.some(
          (ticket) =>
            ticket.id === recalledTicketId && ticket.status === "serving",
        );
      ticketStatusesRef.current = new Map(
        data.tickets.map((ticket) => [ticket.id, ticket.status]),
      );
      setTickets(data.tickets);
      if (newlyServing || recalledTicketIsServing) playServingNotification();
    },
    [api, playServingNotification],
  );
  useEffect(() => {
    servingAudioRef.current = new Audio(servingNotificationSound);
    servingAudioRef.current.preload = "auto";
    return () => {
      if (servingAudioRef.current) servingAudioRef.current.onended = null;
      servingAudioRef.current?.pause();
      servingAudioRef.current = null;
    };
  }, []);
  const refreshTickets = async () => {
    setRefreshing(true);
    setError("");
    try {
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Tickets could not be refreshed.",
      );
    } finally {
      setRefreshing(false);
    }
  };
  useEffect(() => {
    load().catch((caught: Error) => setError(caught.message));
  }, [load]);
  const loadQueuePreview = useCallback(async () => {
    try {
      setQueuePreview(await api<StudentQueuePreview>("/student/queue-preview"));
      setQueuePreviewError("");
    } catch (caught) {
      setQueuePreviewError(
        caught instanceof Error
          ? caught.message
          : "Queue status could not be loaded.",
      );
    }
  }, [api]);
  useEffect(() => {
    void loadQueuePreview();
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void loadQueuePreview();
    };
    const interval = window.setInterval(refreshIfVisible, 10000);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [loadQueuePreview]);
  const loadAverageWait = useCallback(async () => {
    try {
      const data = await api<{ average_wait_minutes: number | string | null }>(
        "/queue/average-wait",
      );
      setAverageWait(data.average_wait_minutes);
      setAverageWaitError(false);
    } catch {
      setAverageWaitError(true);
    }
  }, [api]);
  useEffect(() => {
    const socket = io(API || window.location.origin);
    socket.on("queue:updated", () => {
      load().catch((caught: Error) => setError(caught.message));
      void loadQueuePreview();
      void loadAverageWait();
    });
    socket.on("ticket:recalled", (event: { ticketId: number }) => {
      load(event.ticketId).catch((caught: Error) => setError(caught.message));
      void loadQueuePreview();
    });
    return () => {
      socket.disconnect();
    };
  }, [load, loadAverageWait, loadQueuePreview]);
  useEffect(() => {
    void loadAverageWait();
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void loadAverageWait();
    };
    const interval = window.setInterval(refreshIfVisible, 30000);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [loadAverageWait]);

  async function submitTicket(event: FormEvent) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const data = await api<{
        ticket: {
          id: number;
          ticketNumber: string;
          scheduledDate: string;
          status: string;
        };
      }>("/student/tickets", {
        method: "POST",
        body: JSON.stringify({ transactionTypeId: Number(selection) }),
      });
      setTicketNotice(data.ticket);
      setSelection("");
      await Promise.all([load(), loadQueuePreview()]);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Ticket request failed.",
      );
    } finally {
      setLoading(false);
    }
  }

  const openTicketEdit = (ticket: TicketRow) => {
    setTicketActionError("");
    setEditServiceId(String(ticket.transaction_type_id ?? ""));
    setEditingTicket(ticket);
  };

  const saveTicketEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingTicket || !editServiceId) return;
    setTicketActionError("");
    setSavingTicketEdit(true);
    try {
      await api(`/student/tickets/${editingTicket.id}`, {
        method: "PATCH",
        body: JSON.stringify({ transactionTypeId: Number(editServiceId) }),
      });
      setEditingTicket(null);
      await Promise.all([load(), loadQueuePreview()]);
    } catch (caught) {
      setTicketActionError(
        caught instanceof Error
          ? caught.message
          : "Ticket could not be updated.",
      );
    } finally {
      setSavingTicketEdit(false);
    }
  };

  const cancelStudentTicket = async () => {
    if (!cancellingTicket) return;
    setTicketActionError("");
    setSavingTicketCancellation(true);
    try {
      await api(`/student/tickets/${cancellingTicket.id}`, {
        method: "DELETE",
      });
      setCancellingTicket(null);
      await Promise.all([load(), loadQueuePreview()]);
    } catch (caught) {
      setTicketActionError(
        caught instanceof Error
          ? caught.message
          : "Ticket could not be cancelled.",
      );
    } finally {
      setSavingTicketCancellation(false);
    }
  };

  useEffect(() => {
    if (!editingTicket && !cancellingTicket) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        savingTicketEdit ||
        savingTicketCancellation
      )
        return;
      setEditingTicket(null);
      setCancellingTicket(null);
      setTicketActionError("");
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [
    editingTicket,
    cancellingTicket,
    savingTicketEdit,
    savingTicketCancellation,
  ]);

  return (
    <Layout
      user={user}
      onSignOut={onSignOut}
      api={api}
      title="Your queue, your time."
      darkMode={darkMode}
      onToggleTheme={onToggleTheme}
      liveHighlights={liveHighlights}
      onToggleLiveHighlights={onToggleLiveHighlights}
    >
      <Notice message={notice} clear={clearNotice} />
      <div className="welcome-row" id="overview">
        <div>
          <div className="eyebrow">
            <span className="eyebrow-dot" /> GOOD DAY,{" "}
            {user.displayName.split(" ")[0].toUpperCase()}
          </div>
          <p className="welcome-sub">What can we help you with today?</p>
        </div>
        <span className="date-stamp">
          <CalendarDays size={15} />{" "}
          {new Date().toLocaleDateString("en-US", {
            weekday: "long",
            month: "short",
            day: "numeric",
          })}
        </span>
      </div>
      <section className="student-hero">
        <div className="hero-copy">
          <div className="hero-label">
            <span /> STUDENT QUEUE
          </div>
          <h2>Get a queue ticket.</h2>
          <p>Choose a service to join the queue.</p>
          <form className="ticket-form" onSubmit={submitTicket}>
            <label htmlFor="service">What do you need help with?</label>
            <div className="ticket-form-row">
              <select
                id="service"
                value={selection}
                onChange={(event) => setSelection(event.target.value)}
                required
              >
                <option value="">Choose a service</option>
                {services.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name}
                  </option>
                ))}
              </select>
              <button
                className="button button-primary"
                disabled={loading || !selection}
              >
                {loading ? (
                  "Getting your ticket…"
                ) : (
                  <>
                    Get a queue number <ArrowRight size={16} />
                  </>
                )}
              </button>
            </div>
          </form>
          {error && <div className="inline-error">{error}</div>}
        </div>
        <div className="hero-art">
          <div className="art-orbit orbit-one" />
          <div className="art-orbit orbit-two" />
          <div className="art-sun" />
          <div className="art-card">
            <div className="art-ticket-head">
              <span className="art-mini-brand">
                <Ticket size={12} /> CAMPUS QUEUE
              </span>
              <span
                className={`art-live ${liveHighlights ? "is-highlighted" : ""}`}
              >
                <i /> LIVE
              </span>
            </div>
            <div className="art-ticket-number">
              {queuePreviewError ? "—" : (queuePreview?.ticketNumber ?? "—")}
            </div>
            <div className="art-ticket-service">
              {queuePreview?.transactionName ??
                (queuePreview?.isIssued
                  ? "Your queue ticket"
                  : queuePreview?.ticketNumber
                    ? "Next available ticket"
                    : queuePreviewError
                      ? "Queue status unavailable"
                      : "No tickets available")}
            </div>
            {queuePreview?.status === "serving" && (
              <div className="art-ticket-counter">
                NOW SERVING AT{" "}
                {queuePreview.counterName ?? "COUNTER NOT ASSIGNED"}
              </div>
            )}
            <div className="art-ticket-divider">
              <i />
              <i />
            </div>
            <div className="art-ticket-foot">
              <span>
                {queuePreview?.isIssued
                  ? "YOUR PLACE IN LINE"
                  : "NEXT PLACE IN LINE"}
              </span>
              <span>
                {queuePreviewError ? (
                  "—"
                ) : queuePreview?.status === "serving" ? (
                  "NOW"
                ) : queuePreview?.position != null &&
                  queuePreview.total != null ? (
                  <>
                    {String(queuePreview.position).padStart(2, "0")}{" "}
                    <small>
                      / {String(queuePreview.total).padStart(2, "0")}
                    </small>
                  </>
                ) : (
                  "—"
                )}
              </span>
            </div>
          </div>
          <div className="art-float float-top">
            <span className="float-check">
              {queuePreview?.isIssued ? (
                <Check size={14} />
              ) : (
                <Ticket size={14} />
              )}
            </span>
            {queuePreview?.isIssued
              ? "You're all set!"
              : queuePreviewError
                ? "Queue status unavailable"
                : queuePreview?.ticketNumber
                  ? "Next ticket preview"
                  : "No tickets available"}
          </div>
          <div className="art-float float-bottom" aria-live="polite">
            <Clock3 size={15} />{" "}
            {averageWaitError
              ? "Wait time unavailable"
              : averageWait == null
                ? "— average wait"
                : `${formatWaitMinutes(averageWait)} average wait`}
          </div>
        </div>
      </section>
      {ticketNotice && (
        <section className="confirmation-banner">
          <div className="confirmation-check">
            <CheckCircle2 size={19} />
          </div>
          <div>
            <strong>
              Your ticket is ready:{" "}
              <span className="ticket-code">{ticketNotice.ticketNumber}</span>
            </strong>
            <p>
              Scheduled for {prettyDate(ticketNotice.scheduledDate)}. We'll
              email you when your status changes.
            </p>
          </div>
          <button className="icon-button" onClick={() => setTicketNotice(null)}>
            ×
          </button>
        </section>
      )}
      <section className="section-block" id="tickets">
        <div className="section-heading">
          <div>
            <div className="section-kicker">YOUR ACTIVITY</div>
            <h2>
              Your tickets <span className="count-pill">{tickets.length}</span>
            </h2>
          </div>
          <button
            className={`text-button history-refresh-button ${refreshing ? "is-refreshing" : ""}`}
            type="button"
            onClick={() => void refreshTickets()}
            disabled={refreshing}
            aria-busy={refreshing}
          >
            <RefreshCw size={14} /> {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>
        <div className="card table-card">
          <TicketTable
            rows={tickets}
            studentActions={tickets.some(
              (ticket) => ticket.status === "waiting",
            )}
            onStudentEdit={openTicketEdit}
            onStudentCancel={(ticket) => {
              setTicketActionError("");
              setCancellingTicket(ticket);
            }}
          />
        </div>
      </section>
      {editingTicket && (
        <div
          className="account-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingTicketEdit)
              setEditingTicket(null);
          }}
        >
          <section
            className="account-dialog student-edit-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="student-ticket-edit-title"
          >
            <header className="account-dialog-header">
              <div>
                <span className="account-eyebrow">EDIT TICKET</span>
                <h2 id="student-ticket-edit-title">
                  {editingTicket.ticket_number}
                </h2>
              </div>
              <button
                className="account-close"
                type="button"
                aria-label="Close ticket editor"
                disabled={savingTicketEdit}
                onClick={() => setEditingTicket(null)}
              >
                <X size={19} />
              </button>
            </header>
            <form
              className="student-edit-form"
              onSubmit={(event) => void saveTicketEdit(event)}
            >
              <label>
                Service
                <select
                  value={editServiceId}
                  onChange={(event) => setEditServiceId(event.target.value)}
                  required
                  disabled={savingTicketEdit}
                >
                  <option value="" disabled>
                    Choose a service
                  </option>
                  {services.map((service) => (
                    <option key={service.id} value={service.id}>
                      {service.name}
                    </option>
                  ))}
                </select>
              </label>
              {ticketActionError && (
                <div className="inline-error" role="alert">
                  {ticketActionError}
                </div>
              )}
              <div className="student-edit-actions">
                <button
                  className="student-edit-cancel"
                  type="button"
                  disabled={savingTicketEdit}
                  onClick={() => setEditingTicket(null)}
                >
                  Cancel
                </button>
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={savingTicketEdit || !editServiceId}
                >
                  {savingTicketEdit ? "Saving…" : "Save changes"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {cancellingTicket && (
        <div
          className="signout-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (
              event.target === event.currentTarget &&
              !savingTicketCancellation
            )
              setCancellingTicket(null);
          }}
        >
          <section
            className="signout-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="student-ticket-cancel-title"
            aria-describedby="student-ticket-cancel-description"
          >
            <div className="signout-icon">
              <Trash2 size={19} />
            </div>
            <h2 id="student-ticket-cancel-title">Cancel ticket?</h2>
            <p id="student-ticket-cancel-description">
              Ticket {cancellingTicket.ticket_number} will be cancelled and
              removed from the waiting queue.
            </p>
            {ticketActionError && (
              <div className="inline-error" role="alert">
                {ticketActionError}
              </div>
            )}
            <div className="signout-actions">
              <button
                className="signout-cancel"
                type="button"
                disabled={savingTicketCancellation}
                onClick={() => setCancellingTicket(null)}
              >
                Keep ticket
              </button>
              <button
                className="signout-confirm"
                type="button"
                disabled={savingTicketCancellation}
                onClick={() => void cancelStudentTicket()}
              >
                {savingTicketCancellation ? "Cancelling…" : "Cancel ticket"}
              </button>
            </div>
          </section>
        </div>
      )}
      <div className="student-footnote">
        <ShieldCheck size={15} /> Your place is saved. You can close the page
        and check back any time.{" "}
        <a href={appPath("/display")}>
          See today's queue <ArrowUpRight size={13} />
        </a>
      </div>
    </Layout>
  );
}

function OperatorApp({
  user,
  onSignOut,
  api,
  notice,
  clearNotice,
  darkMode,
  onToggleTheme,
  liveHighlights,
  onToggleLiveHighlights,
}: {
  user: User;
  onSignOut: () => void;
  api: ReturnType<typeof useApi>;
  notice: string;
  clearNotice: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  liveHighlights: boolean;
  onToggleLiveHighlights: () => void;
}) {
  const [date, setDate] = useState(datePart());
  const [rows, setRows] = useState<TicketRow[]>([]);
  const [counters, setCounters] = useState<Counter[]>([]);
  const [counter, setCounter] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(
    () =>
      api<{ queues: TicketRow[]; counters: Counter[] }>(
        `/operator/queue?date=${date}`,
      )
        .then((data) => {
          setRows(data.queues);
          setCounters(data.counters);
          setCounter((current) =>
            current && data.counters.some((item) => String(item.id) === current)
              ? current
              : String(data.counters[0]?.id ?? ""),
          );
        })
        .catch((caught: Error) => setError(caught.message)),
    [api, date],
  );
  useEffect(() => {
    load();
    const socket = io(API || window.location.origin);
    socket.on("queue:updated", load);
    socket.on("counter:services:updated", load);
    const timer = window.setInterval(load, 30000);
    return () => {
      socket.disconnect();
      window.clearInterval(timer);
    };
  }, [load]);

  async function action(
    type: "next" | "recall" | "complete" | "transfer",
    row?: TicketRow,
  ) {
    setError("");
    try {
      await api("/operator/action", {
        method: "POST",
        body: JSON.stringify({
          action: type,
          ...(row ? { queueId: row.id } : {}),
          ...(counter ? { counterId: Number(counter) } : {}),
          scheduledDate: date,
        }),
      });
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Queue action failed.",
      );
    }
  }

  const selectedCounter = counters.find(
    (item) => String(item.id) === counter,
  );
  const assignedServiceIds = new Set(
    selectedCounter?.transaction_type_ids ?? [],
  );
  const queueRows = rows.filter(
    (row) =>
      row.status !== "completed" &&
      (row.status === "serving"
        ? String(row.counter_id) === counter
        : selectedCounter != null &&
          assignedServiceIds.has(Number(row.transaction_type_id))),
  );
  const waiting = queueRows.filter((row) => row.status === "waiting");
  const serving = rows.find(
    (row) => row.status === "serving" && String(row.counter_id) === counter,
  );
  return (
    <Layout
      user={user}
      onSignOut={onSignOut}
      api={api}
      title="Queue overview"
      darkMode={darkMode}
      onToggleTheme={onToggleTheme}
      liveHighlights={liveHighlights}
      onToggleLiveHighlights={onToggleLiveHighlights}
    >
      <Notice message={notice} clear={clearNotice} />
      <div className="welcome-row" id="overview">
        <div>
          <div className="eyebrow">
            <span className="eyebrow-dot" /> OPERATOR WORKSPACE
          </div>
          <p className="welcome-sub">The front desk, at a glance.</p>
        </div>
      </div>
      {error && <div className="inline-error">{error}</div>}
      <div className="stats-grid">
        <StatCard
          label="WAITING IN LINE"
          value={waiting.length.toString().padStart(2, "0")}
          detail="Ready to be called"
          icon={<Users size={17} />}
          accent
        />
        <StatCard
          label="NOW SERVING"
          value={serving?.ticket_number ?? "—"}
          detail={
            serving
              ? (serving.counter_name ?? "In progress")
              : "No active ticket"
          }
          icon={<Ticket size={17} />}
        />
        <StatCard
          label="TOTAL TODAY"
          value={queueRows.length}
          detail="Tickets for this date"
          icon={<CreditCard size={17} />}
        />
        <StatCard
          label="NEXT IN LINE"
          value={waiting[0]?.ticket_number ?? "—"}
          detail={waiting[0]?.student_name ?? "Queue is clear"}
          icon={<ArrowRight size={17} />}
        />
      </div>
      <section className="section-block" id="queue">
        <div className="section-heading">
          <div>
            <div className="section-kicker">LIVE QUEUE</div>
            <h2>
              Students in line{" "}
              <span className="count-pill">{queueRows.length}</span>
            </h2>
          </div>
          <label className="date-input">
            <CalendarDays size={15} />
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
        </div>
        <div className="operator-toolbar">
          <div>
            <div className="section-kicker">COUNTER CONTROLS</div>
            <p className="toolbar-helper">
              {selectedCounter?.transaction_type_ids?.length
                ? "Tickets are filtered to services assigned to this window."
                : "Choose a window with assigned services to view tickets."}
            </p>
          </div>
          <div className="toolbar-controls">
            <select
              className="counter-select"
              value={counter}
              onChange={(event) => setCounter(event.target.value)}
            >
              <option value="">Select window</option>
              {counters.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <button
              className="button button-primary"
              disabled={
                !counter ||
                !selectedCounter?.transaction_type_ids?.length ||
                waiting.length === 0
              }
              onClick={() => action("next")}
            >
              <ArrowRight size={16} /> Call next student
            </button>
          </div>
        </div>
        <div className="card table-card">
          <TicketTable
            rows={queueRows.slice(0, 10)}
            staff
            showActions
            emptyMessage={
              !selectedCounter
                ? "Select a window"
                : selectedCounter.transaction_type_ids?.length
                  ? "No active tickets for this window"
                  : "No services assigned to this window"
            }
            emptyDescription={
              !selectedCounter
                ? "Choose a window to view its queue."
                : selectedCounter.transaction_type_ids?.length
                  ? "There are no active tickets assigned to this window."
                  : "Ask an administrator to assign services to this window."
            }
            onAction={(type, row) => action(type, row)}
          />
        </div>
      </section>
    </Layout>
  );
}

function HistorySection({
  api,
  date,
  fromDate,
  staff = false,
  fullPage = false,
}: {
  api: ReturnType<typeof useApi>;
  date: string;
  fromDate?: string;
  staff?: boolean;
  fullPage?: boolean;
}) {
  const [history, setHistory] = useState<TicketRow[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const [editingTicket, setEditingTicket] = useState<TicketRow | null>(null);
  const [ticketToDelete, setTicketToDelete] = useState<TicketRow | null>(null);
  const [ticketDate, setTicketDate] = useState("");
  const [savingTicket, setSavingTicket] = useState(false);
  const [deletingTicket, setDeletingTicket] = useState(false);
  const from = fromDate ?? `${date.slice(0, 8)}01`;
  useEffect(() => {
    if (!editingTicket) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !savingTicket) setEditingTicket(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [editingTicket, savingTicket]);
  const load = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      const data = await api<{ history: TicketRow[] }>(
        `/operator/history?from=${from}&to=${date}`,
      );
      setHistory(data.history);
      setError("");
      setLastUpdated(new Date());
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "History could not be refreshed.",
      );
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [api, date, from]);
  const editTicket = (row: TicketRow) => {
    setError("");
    setTicketDate(row.scheduled_date.slice(0, 10));
    setEditingTicket(row);
  };
  const saveTicketEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingTicket) return;
    setSavingTicket(true);
    try {
      await api(`/operator/tickets/${editingTicket.id}/schedule`, {
        method: "PATCH",
        body: JSON.stringify({ scheduledDate: ticketDate }),
      });
      setEditingTicket(null);
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Ticket could not be updated.",
      );
    } finally {
      setSavingTicket(false);
    }
  };
  const deleteTicket = (row: TicketRow) => {
    setError("");
    setTicketToDelete(row);
  };
  const confirmDeleteTicket = async () => {
    if (!ticketToDelete) return;
    setDeletingTicket(true);
    try {
      await api(`/operator/tickets/${ticketToDelete.id}`, { method: "DELETE" });
      setTicketToDelete(null);
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Ticket could not be deleted.",
      );
    } finally {
      setDeletingTicket(false);
    }
  };
  useEffect(() => {
    void load();
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const interval = window.setInterval(refreshIfVisible, 10000);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [load]);
  const visibleHistory = fullPage ? history : history.slice(0, 7);
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase();
  const filteredHistory = visibleHistory.filter((row) => {
    const matchesSearch =
      !normalizedQuery ||
      [
        row.ticket_number,
        row.student_name ?? "",
        row.school_id ?? "",
        row.transaction_name,
        row.counter_name ?? "",
      ].some((value) => value.toLocaleLowerCase().includes(normalizedQuery));
    return (
      matchesSearch && (statusFilter === "all" || row.status === statusFilter)
    );
  });
  const exportHistory = () => {
    const columns = [
      "Student",
      "School ID",
      "Ticket",
      "Service",
      "Counter",
      "Scheduled date",
      "Status",
      "Created at",
      "Served at",
      "Completed at",
    ];
    const csvValue = (value: string | null | undefined) => {
      const text = value ?? "";
      const safeText = /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
      return `"${safeText.replace(/"/g, '""')}"`;
    };
    const rows = filteredHistory.map((row) => [
      row.student_name,
      row.school_id,
      row.ticket_number,
      row.transaction_name,
      row.counter_name,
      row.scheduled_date,
      row.status,
      row.created_at,
      row.served_at,
      row.completed_at,
    ]);
    const csv = [columns, ...rows]
      .map((row) => row.map(csvValue).join(","))
      .join("\r\n");
    const url = URL.createObjectURL(
      new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `ticket-history-${from}-to-${date}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <section className="section-block" id="history">
      <div className="section-heading">
        <div>
          {!fullPage && (
            <div className="section-kicker">TRANSACTION HISTORY</div>
          )}
          <h2>
            {fullPage ? "All recent tickets" : "Recent activity"}{" "}
            <span className="count-pill">{filteredHistory.length}</span>
          </h2>
          <span className="history-refresh">
            <i /> Auto-refreshes every 10 seconds
            {lastUpdated
              ? ` · Updated ${lastUpdated.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}`
              : ""}
          </span>
        </div>
        <div className="history-actions">
          {!fullPage && (
            <a
              className="text-button history-view-all"
              href={appPath("/history")}
            >
              View all <ArrowRight size={14} />
            </a>
          )}
          {fullPage && (
            <button
              className="text-button history-refresh-button"
              type="button"
              onClick={exportHistory}
              disabled={!filteredHistory.length}
            >
              <Download size={14} /> Export CSV
            </button>
          )}
          <button
            className={`text-button history-refresh-button ${refreshing ? "is-refreshing" : ""}`}
            onClick={() => void load()}
            disabled={refreshing}
            aria-busy={refreshing}
          >
            <RefreshCw size={14} /> {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>
      {error && <div className="inline-error">{error}</div>}
      {fullPage && (
        <div className="student-list-controls history-list-controls">
          <label className="student-search">
            <Search size={16} />
            <input
              type="search"
              aria-label="Search ticket history"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search ticket, student, school ID, or service"
            />
          </label>
          <label className="student-sort">
            Filter by status
            <select
              aria-label="Filter tickets by status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="all">All statuses</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </label>
        </div>
      )}
      <div className="card table-card">
        {filteredHistory.length ? (
          <TicketTable
            rows={filteredHistory}
            staff={staff}
            onEditTicket={editTicket}
            onDeleteTicket={deleteTicket}
          />
        ) : (
          <div className="empty-state">
            <div className="empty-icon">
              <Search size={22} />
            </div>
            <strong>
              {history.length ? "No matching tickets" : "No tickets found"}
            </strong>
            <span>
              {history.length
                ? "Try adjusting your search or status filter."
                : "Tickets for this date range will appear here."}
            </span>
          </div>
        )}
      </div>
      {editingTicket && (
        <div
          className="account-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingTicket)
              setEditingTicket(null);
          }}
        >
          <section
            className="account-dialog student-edit-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ticket-edit-title"
          >
            <header className="account-dialog-header">
              <div>
                <span className="account-eyebrow">
                  TICKET {editingTicket.ticket_number}
                </span>
                <h2 id="ticket-edit-title">Reschedule ticket</h2>
              </div>
              <button
                className="account-close"
                type="button"
                aria-label="Close reschedule dialog"
                disabled={savingTicket}
                onClick={() => setEditingTicket(null)}
              >
                <X size={19} />
              </button>
            </header>
            <form
              className="student-edit-form"
              onSubmit={(event) => void saveTicketEdit(event)}
            >
              <label>
                Service date
                <input
                  type="date"
                  required
                  min={datePart()}
                  value={ticketDate}
                  onChange={(event) => setTicketDate(event.target.value)}
                />
              </label>
              {error && (
                <div className="inline-error" role="alert">
                  {error}
                </div>
              )}
              <div className="student-edit-actions">
                <button
                  className="student-edit-cancel"
                  type="button"
                  disabled={savingTicket}
                  onClick={() => setEditingTicket(null)}
                >
                  Cancel
                </button>
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={savingTicket}
                >
                  {savingTicket ? "Saving…" : "Save changes"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {ticketToDelete && (
        <ConfirmationDialog
          title={`Delete ticket ${ticketToDelete.ticket_number}?`}
          description="Permanently delete this ticket and its audit entries? This action cannot be undone."
          confirmLabel="Delete ticket"
          error={error}
          busy={deletingTicket}
          onCancel={() => setTicketToDelete(null)}
          onConfirm={() => void confirmDeleteTicket()}
        />
      )}
    </section>
  );
}

function FullHistoryPage({
  user,
  onSignOut,
  api,
  darkMode,
  onToggleTheme,
  liveHighlights,
  onToggleLiveHighlights,
}: {
  user: User;
  onSignOut: () => void;
  api: ReturnType<typeof useApi>;
  darkMode: boolean;
  onToggleTheme: () => void;
  liveHighlights: boolean;
  onToggleLiveHighlights: () => void;
}) {
  const today = datePart();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);

  return (
    <Layout
      user={user}
      onSignOut={onSignOut}
      api={api}
      title="Ticket history"
      darkMode={darkMode}
      onToggleTheme={onToggleTheme}
      liveHighlights={liveHighlights}
      onToggleLiveHighlights={onToggleLiveHighlights}
    >
      <div className="welcome-row" id="overview">
        <div>
          <div className="eyebrow">
            <span className="eyebrow-dot" /> TRANSACTION HISTORY
          </div>
        </div>
        <div className="history-date-range">
          <label className="date-input">
            From{" "}
            <input
              type="date"
              value={from}
              max={to}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label className="date-input">
            To{" "}
            <input
              type="date"
              value={to}
              min={from}
              max={today}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
        </div>
      </div>
      <HistorySection api={api} fromDate={from} date={to} staff fullPage />
    </Layout>
  );
}

function SettingsPage({
  user,
  onSignOut,
  api,
  darkMode,
  onToggleTheme,
  liveHighlights,
  onToggleLiveHighlights,
}: {
  user: User;
  onSignOut: () => void;
  api: ReturnType<typeof useApi>;
  darkMode: boolean;
  onToggleTheme: () => void;
  liveHighlights: boolean;
  onToggleLiveHighlights: () => void;
}) {
  const [capacities, setCapacities] = useState<Dashboard["capacities"]>([]);
  const [capacityDrafts, setCapacityDrafts] = useState<Record<number, number>>(
    {},
  );
  const [calendarWeekStart, setCalendarWeekStart] = useState(
    () => serviceWeekRange(new Date()).start,
  );
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(datePart());
  const [calendarBookings, setCalendarBookings] = useState<
    { scheduled_date: string; booked: number | string }[]
  >([]);
  const [error, setError] = useState("");
  const [calendarError, setCalendarError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const calendarRange = serviceWeekRange(calendarWeekStart);
  const calendarRequest = useRef(0);
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api<Dashboard>("/admin/overview");
      setCapacities(result.capacities);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Settings could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [api]);
  const loadCalendar = useCallback(async () => {
    const request = ++calendarRequest.current;
    setCalendarError("");
    try {
      const result = await api<{
        bookings: { scheduled_date: string; booked: number | string }[];
      }>(
        `/admin/service-calendar?from=${calendarRange.from}&to=${calendarRange.to}`,
      );
      if (request !== calendarRequest.current) return;
      setCalendarBookings(result.bookings);
    } catch (caught) {
      if (request === calendarRequest.current) {
        setCalendarError(
          caught instanceof Error
            ? caught.message
            : "Service calendar could not be loaded.",
        );
      }
    }
  }, [api, calendarRange.from, calendarRange.to]);
  const loadCalendarRef = useRef(loadCalendar);
  loadCalendarRef.current = loadCalendar;
  useEffect(() => {
    void load();
    const socket = io(API || window.location.origin);
    const refreshLiveSettings = () => {
      void load();
      void loadCalendarRef.current();
    };
    socket.on("queue:updated", refreshLiveSettings);
    socket.on("settings:updated", refreshLiveSettings);
    return () => {
      socket.disconnect();
    };
  }, [load]);
  useEffect(() => {
    void loadCalendar();
  }, [loadCalendar]);

  async function saveCapacity(
    weekday: number,
    maxStudents: number,
    isOpen: boolean,
  ) {
    setError("");
    setSuccess("");
    setSaving(true);
    try {
      await api(`/admin/capacity/${weekday}`, {
        method: "PUT",
        body: JSON.stringify({ maxStudents, isOpen }),
      });
      setCapacities((current) =>
        current.map((item) =>
          Number(item.weekday) === weekday
            ? { ...item, max_students: maxStudents, is_open: isOpen }
            : item,
        ),
      );
      setCapacityDrafts((current) => {
        const next = { ...current };
        delete next[weekday];
        return next;
      });
      setSuccess("Capacity rules updated.");
      await loadCalendar();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Capacity update failed.",
      );
    } finally {
      setSaving(false);
    }
  }

  function changeCapacity(weekday: number, maxStudents: number) {
    setCapacityDrafts((current) => ({ ...current, [weekday]: maxStudents }));
  }

  const calendarDays = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(
      calendarRange.start.getFullYear(),
      calendarRange.start.getMonth(),
      calendarRange.start.getDate() + index,
    );
    const key = datePart(day);
    const rule = capacities.find(
      (item) => Number(item.weekday) === day.getDay(),
    );
    const booked = Number(
      calendarBookings.find((item) => item.scheduled_date.slice(0, 10) === key)
        ?.booked ?? 0,
    );
    return { day, key, rule, booked };
  });
  const selectedDay = calendarDays.find(
    (day) => day.key === selectedCalendarDate,
  );
  const selectedCapacity = selectedDay?.rule?.is_open
    ? Number(selectedDay.rule.max_students)
    : 0;
  const selectedRemaining = Math.max(
    0,
    selectedCapacity - (selectedDay?.booked ?? 0),
  );
  const changeCalendarWeek = (offset: number) => {
    const nextWeek = new Date(
      calendarWeekStart.getFullYear(),
      calendarWeekStart.getMonth(),
      calendarWeekStart.getDate() + offset * 7,
    );
    setCalendarWeekStart(nextWeek);
    setSelectedCalendarDate(datePart(nextWeek));
  };
  const selectCalendarWeek = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    const selectedDate = new Date(`${value}T12:00:00`);
    if (Number.isNaN(selectedDate.getTime())) return;
    const start = serviceWeekRange(selectedDate).start;
    setCalendarWeekStart(start);
    setSelectedCalendarDate(datePart(start));
  };

  return (
    <Layout
      user={user}
      onSignOut={onSignOut}
      api={api}
      title="Settings"
      darkMode={darkMode}
      onToggleTheme={onToggleTheme}
      liveHighlights={liveHighlights}
      onToggleLiveHighlights={onToggleLiveHighlights}
    >
      <div className="welcome-row" id="overview">
        <div>
          <div className="eyebrow">
            <span className="eyebrow-dot" /> SET WEEKLY LIMITS
          </div>
        </div>
      </div>
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      {calendarError && (
        <div className="inline-error" role="alert">
          {calendarError}
        </div>
      )}
      {success && (
        <div className="inline-success" role="status">
          <CheckCircle2 size={15} /> {success}
        </div>
      )}
      {loading && capacities.length === 0 ? (
        <div className="empty-state">
          <span>Loading settings…</span>
        </div>
      ) : (
        <CapacitySettingsPanel
          capacities={capacities}
          capacityDrafts={capacityDrafts}
          disabled={loading || saving}
          onChange={changeCapacity}
          onSave={(weekday, capacity, isOpen) =>
            void saveCapacity(weekday, capacity, isOpen)
          }
          calendarWeekStart={calendarWeekStart}
          calendarDays={calendarDays}
          selectedDay={selectedDay}
          selectedRemaining={selectedRemaining}
          onChangeWeek={changeCalendarWeek}
          onSelectWeek={selectCalendarWeek}
          onSelectDate={(date) => {
            setSelectedCalendarDate(date);
          }}
        />
      )}
    </Layout>
  );
}

function CapacitySettingsPanel({
  capacities,
  capacityDrafts,
  disabled,
  onChange,
  onSave,
  calendarWeekStart,
  calendarDays,
  selectedDay,
  selectedRemaining,
  onChangeWeek,
  onSelectWeek,
  onSelectDate,
}: {
  capacities: Dashboard["capacities"];
  capacityDrafts: Record<number, number>;
  disabled: boolean;
  onChange: (weekday: number, maxStudents: number) => void;
  onSave: (weekday: number, maxStudents: number, isOpen: boolean) => void;
  calendarWeekStart: Date;
  calendarDays: {
    day: Date;
    key: string;
    rule?: Dashboard["capacities"][number];
    booked: number;
  }[];
  selectedDay?: {
    day: Date;
    key: string;
    rule?: Dashboard["capacities"][number];
    booked: number;
  };
  selectedRemaining: number;
  onChangeWeek: (offset: number) => void;
  onSelectWeek: (value: string) => void;
  onSelectDate: (date: string) => void;
}) {
  const names = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ];
  return (
    <section className="section-block" id="settings">
      <div className="section-heading">
        <div>
          <h2>Weekly capacity</h2>
        </div>
      </div>
      <div className="card capacity-card">
        <div className="capacity-head">
          <span>DAY</span>
          <span>BOOKED / LIMIT</span>
          <span className="capacity-heading">
            <span>CAPACITY</span>
          </span>
        </div>
        {names.map((name, index) => {
          const rule = capacities.find(
            (item) => Number(item.weekday) === index,
          );
          const capacity = capacityDrafts[index] ?? rule?.max_students ?? 0;
          const date = calendarDays[index];
          const isToday = date?.key === datePart();
          const booked = Number(date?.booked ?? 0);
          const percentage = capacity
            ? Math.min(100, (booked / capacity) * 100)
            : 0;
          return (
            <div
              className={`capacity-row ${isToday ? "is-today" : ""}`}
              key={name}
            >
              <span className="capacity-day">
                <span
                  className={`day-dot ${rule?.is_open ? "" : "day-closed"}`}
                />
                <span className="capacity-day-label">
                  {name}
                  <small>
                    {date?.day.toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                    })}
                  </small>
                  {isToday && <small className="today-label">Today</small>}
                </span>
              </span>
              <div className="capacity-progress">
                <span>
                  {booked} <small>/ {capacity}</small>
                </span>
                <div className="progress-track">
                  <i style={{ width: `${percentage}%` }} />
                </div>
              </div>
              <div className="capacity-edit">
                <button
                  className={`toggle ${rule?.is_open ? "toggle-on" : ""}`}
                  type="button"
                  disabled={disabled}
                  title={`${rule?.is_open ? "Close" : "Open"} ${name}`}
                  onClick={() => onSave(index, capacity, !rule?.is_open)}
                >
                  <i />
                </button>
                <span
                  className={`capacity-open-status ${rule?.is_open ? "is-open" : "is-closed"}`}
                >
                  {rule?.is_open ? "Open" : "Closed"}
                </span>
                <input
                  aria-label={`${name} maximum students`}
                  type="number"
                  min="0"
                  value={capacity}
                  disabled={disabled}
                  onChange={(event) =>
                    onChange(index, Number(event.target.value))
                  }
                />
                <button
                  className="text-button capacity-save"
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    onSave(index, capacity, Boolean(rule?.is_open))
                  }
                >
                  Save
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="week-picker-row">
        <label className="date-stamp week-picker">
          <CalendarDays size={15} />
          <span>Week of Sunday</span>
          <input
            type="date"
            value={datePart(calendarWeekStart)}
            aria-label="Select service capacity week starting Sunday"
            onChange={(event) => onSelectWeek(event.target.value)}
          />
        </label>
      </div>
      <section className="service-calendar card" aria-label="Service calendar">
        <header className="service-calendar-header">
          <div>
            <h3>
              {calendarWeekStart.toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
              })}{" "}
              –{" "}
              {new Date(
                calendarWeekStart.getFullYear(),
                calendarWeekStart.getMonth(),
                calendarWeekStart.getDate() + 6,
              ).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </h3>
            <span>Service availability for the selected week.</span>
          </div>
          <div className="service-calendar-nav">
            <button
              type="button"
              className="icon-button"
              aria-label="Previous week"
              onClick={() => onChangeWeek(-1)}
            >
              <ChevronLeft size={17} />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Next week"
              onClick={() => onChangeWeek(1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </header>
        <div
          className="service-calendar-grid service-week-grid"
          role="grid"
          aria-label={`Week of ${calendarWeekStart.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`}
        >
          {calendarDays.map(({ day, key, rule, booked }) => {
            const isOpen = Boolean(rule?.is_open);
            const capacity = Number(rule?.max_students ?? 0);
            const isFull = isOpen && booked >= capacity;
            return (
              <button
                key={key}
                type="button"
                role="gridcell"
                aria-selected={key === selectedDay?.key}
                aria-label={`${day.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}, ${!isOpen ? "closed" : isFull ? "full" : `${Math.max(0, capacity - booked)} spaces available`}, ${booked} booked`}
                className={`service-calendar-day ${!isOpen ? "is-closed" : isFull ? "is-full" : "is-open"} ${key === selectedDay?.key ? "is-selected" : ""}`}
                onClick={() => onSelectDate(key)}
              >
                <span>
                  {day.toLocaleDateString("en-US", { weekday: "short" })}{" "}
                  {day.getDate()}
                </span>
                <small>{!isOpen ? "Closed" : `${booked}/${capacity}`}</small>
              </button>
            );
          })}
        </div>
        {selectedDay && (
          <div className="service-calendar-summary">
            <div>
              <span className="section-kicker">SELECTED DATE</span>
              <strong>
                {selectedDay.day.toLocaleDateString("en-US", {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                })}
              </strong>
            </div>
            <span
              className={`service-day-status ${!selectedDay.rule?.is_open ? "is-closed" : selectedRemaining === 0 ? "is-full" : "is-open"}`}
            >
              {!selectedDay.rule?.is_open
                ? "Closed"
                : selectedRemaining === 0
                  ? "Full"
                  : "Open"}
            </span>
            <span className="service-day-capacity">
              {selectedDay.booked} booked · {selectedRemaining} spaces left
            </span>
          </div>
        )}
      </section>
    </section>
  );
}

function StudentListPage({
  user,
  onSignOut,
  api,
  darkMode,
  onToggleTheme,
  liveHighlights,
  onToggleLiveHighlights,
}: {
  user: User;
  onSignOut: () => void;
  api: ReturnType<typeof useApi>;
  darkMode: boolean;
  onToggleTheme: () => void;
  liveHighlights: boolean;
  onToggleLiveHighlights: () => void;
}) {
  const [students, setStudents] = useState<StudentAccount[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState<
    "newest" | "oldest" | "name-asc" | "name-desc"
  >("newest");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusUpdatingId, setStatusUpdatingId] = useState<number | null>(null);
  const [editingStudent, setEditingStudent] = useState<StudentAccount | null>(
    null,
  );
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [studentsToDelete, setStudentsToDelete] = useState<
    StudentAccount[] | null
  >(null);
  const [studentsToDeactivate, setStudentsToDeactivate] = useState<
    StudentAccount[] | null
  >(null);
  const [studentsToActivate, setStudentsToActivate] = useState<
    StudentAccount[] | null
  >(null);
  const [editForm, setEditForm] = useState({
    fullName: "",
    schoolId: "",
    email: "",
  });
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api<{ students: StudentAccount[] }>(
        "/admin/students",
      );
      setStudents(result.students);
      setSelectedStudentIds((current) =>
        current.filter((id) =>
          result.students.some((student) => student.id === id),
        ),
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Student list could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (
      !editingStudent &&
      !studentsToDelete &&
      !studentsToDeactivate &&
      !studentsToActivate
    )
      return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        setEditingStudent(null);
        setStudentsToDelete(null);
        setStudentsToDeactivate(null);
        setStudentsToActivate(null);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [
    editingStudent,
    studentsToDelete,
    studentsToDeactivate,
    studentsToActivate,
    saving,
  ]);

  function editStudent(student: StudentAccount) {
    setError("");
    setEditForm({
      fullName: student.full_name,
      schoolId: student.school_id,
      email: student.email,
    });
    setEditingStudent(student);
  }

  async function saveStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingStudent) return;
    setError("");
    setSuccess("");
    setSaving(true);
    try {
      await api(`/admin/students/${editingStudent.id}`, {
        method: "PUT",
        body: JSON.stringify(editForm),
      });
      setEditingStudent(null);
      await load();
      setSuccess("Student account updated.");
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Student account could not be updated.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function toggleStudentStatus(student: StudentAccount) {
    const isActive = !student.is_active;
    setError("");
    setSuccess("");
    setStatusUpdatingId(student.id);
    try {
      await api(`/admin/students/${student.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ isActive }),
      });
      setStudents((current) =>
        current.map((item) =>
          item.id === student.id ? { ...item, is_active: isActive } : item,
        ),
      );
      setSuccess(`Student account ${isActive ? "activated" : "deactivated"}.`);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Student status could not be updated.",
      );
    } finally {
      setStatusUpdatingId(null);
    }
  }

  async function deleteSelectedStudents() {
    if (!studentsToDelete?.length) return;
    setError("");
    setSuccess("");
    setSaving(true);
    try {
      await api("/admin/students", {
        method: "DELETE",
        body: JSON.stringify({
          ids: studentsToDelete.map((student) => student.id),
        }),
      });
      const deletedIds = new Set(studentsToDelete.map((student) => student.id));
      setStudents((current) =>
        current.filter((student) => !deletedIds.has(student.id)),
      );
      setSelectedStudentIds((current) =>
        current.filter((id) => !deletedIds.has(id)),
      );
      setStudentsToDelete(null);
      setSuccess(
        `${deletedIds.size} student ${deletedIds.size === 1 ? "account" : "accounts"} deleted.`,
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Selected student accounts could not be deleted.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function deactivateSelectedStudents() {
    if (!studentsToDeactivate?.length) return;
    setError("");
    setSuccess("");
    setSaving(true);
    try {
      const ids = studentsToDeactivate.map((student) => student.id);
      await api("/admin/students/status", {
        method: "PATCH",
        body: JSON.stringify({ ids, isActive: false }),
      });
      const deactivatedIds = new Set(ids);
      setStudents((current) =>
        current.map((student) =>
          deactivatedIds.has(student.id)
            ? { ...student, is_active: false }
            : student,
        ),
      );
      setSelectedStudentIds((current) =>
        current.filter((id) => !deactivatedIds.has(id)),
      );
      setStudentsToDeactivate(null);
      setSuccess(
        `${ids.length} student ${ids.length === 1 ? "account" : "accounts"} deactivated.`,
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Selected student accounts could not be deactivated.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function activateSelectedStudents() {
    if (!studentsToActivate?.length) return;
    setError("");
    setSuccess("");
    setSaving(true);
    try {
      const ids = studentsToActivate.map((student) => student.id);
      await api("/admin/students/status", {
        method: "PATCH",
        body: JSON.stringify({ ids, isActive: true }),
      });
      const activatedIds = new Set(ids);
      setStudents((current) =>
        current.map((student) =>
          activatedIds.has(student.id)
            ? { ...student, is_active: true }
            : student,
        ),
      );
      setSelectedStudentIds((current) =>
        current.filter((id) => !activatedIds.has(id)),
      );
      setStudentsToActivate(null);
      setSuccess(
        `${ids.length} student ${ids.length === 1 ? "account" : "accounts"} activated.`,
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Selected student accounts could not be activated.",
      );
    } finally {
      setSaving(false);
    }
  }

  const toggleStudentSelection = (studentId: number) => {
    setSelectedStudentIds((current) =>
      current.includes(studentId)
        ? current.filter((id) => id !== studentId)
        : [...current, studentId],
    );
  };
  const toggleVisibleStudentSelection = () => {
    setSelectedStudentIds((current) =>
      selectedVisibleCount === visibleStudentIds.length
        ? current.filter((id) => !visibleStudentIds.includes(id))
        : [...new Set([...current, ...visibleStudentIds])],
    );
  };
  const confirmSelectedStudentsDeletion = () => {
    const selected = students.filter((student) =>
      selectedStudentIds.includes(student.id),
    );
    if (!selected.length) return;
    setError("");
    setStudentsToDelete(selected);
  };
  const confirmSelectedStudentsDeactivation = () => {
    const selected = students.filter(
      (student) => selectedStudentIds.includes(student.id) && student.is_active,
    );
    if (!selected.length) return;
    setError("");
    setStudentsToDeactivate(selected);
  };
  const confirmSelectedStudentsActivation = () => {
    const selected = students.filter(
      (student) =>
        selectedStudentIds.includes(student.id) && !student.is_active,
    );
    if (!selected.length) return;
    setError("");
    setStudentsToActivate(selected);
  };

  const normalizedQuery = searchQuery.trim().toLocaleLowerCase();
  const visibleStudents = students
    .filter(
      (student) =>
        !normalizedQuery ||
        [student.full_name, student.school_id, student.email].some((value) =>
          value.toLocaleLowerCase().includes(normalizedQuery),
        ),
    )
    .sort((a, b) => {
      if (sortOrder === "name-asc")
        return a.full_name.localeCompare(b.full_name);
      if (sortOrder === "name-desc")
        return b.full_name.localeCompare(a.full_name);
      const direction = sortOrder === "newest" ? -1 : 1;
      const dateOrder =
        direction *
        (Date.parse(
          a.created_at.replace(" ", "T") +
            (a.created_at.includes("Z") ? "" : "Z"),
        ) -
          Date.parse(
            b.created_at.replace(" ", "T") +
              (b.created_at.includes("Z") ? "" : "Z"),
          ));
      return dateOrder || direction * (a.id - b.id);
    });
  const visibleStudentIds = visibleStudents.map((student) => student.id);
  const selectedVisibleCount = visibleStudentIds.filter((id) =>
    selectedStudentIds.includes(id),
  ).length;

  return (
    <Layout
      user={user}
      onSignOut={onSignOut}
      api={api}
      title="Students"
      darkMode={darkMode}
      onToggleTheme={onToggleTheme}
      liveHighlights={liveHighlights}
      onToggleLiveHighlights={onToggleLiveHighlights}
    >
      <div className="welcome-row" id="overview">
        <div>
          <div className="eyebrow">
            <span className="eyebrow-dot" /> STUDENT RECORDS
          </div>
        </div>
      </div>
      <section className="section-block" id="student-list">
        <div className="section-heading">
          <div>
            <h2>
              Student registrations{" "}
              <span className="count-pill">{visibleStudents.length}</span>
            </h2>
          </div>
          <button
            className={`text-button history-refresh-button ${loading ? "is-refreshing" : ""}`}
            type="button"
            onClick={() => void load()}
            disabled={loading}
            aria-busy={loading}
          >
            <RefreshCw size={14} /> {loading ? "Loading…" : "Refresh"}
          </button>
        </div>
        {error && (
          <div className="inline-error" role="alert">
            {error}
          </div>
        )}
        {success && (
          <div className="inline-success" role="status">
            {success}
          </div>
        )}
        <div className="student-list-controls">
          <label className="student-search">
            <Search size={16} />
            <input
              type="search"
              aria-label="Search students"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search name, school ID, or email"
            />
          </label>
          <label className="student-sort">
            Sort by
            <select
              value={sortOrder}
              onChange={(event) =>
                setSortOrder(event.target.value as typeof sortOrder)
              }
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="name-asc">Name: A to Z</option>
              <option value="name-desc">Name: Z to A</option>
            </select>
          </label>
        </div>
        {selectedStudentIds.length > 0 && (
          <div className="student-selection-toolbar">
            <span>{selectedStudentIds.length} selected</span>
            <button
              className="student-bulk-activate"
              type="button"
              disabled={
                saving ||
                !students.some(
                  (student) =>
                    selectedStudentIds.includes(student.id) &&
                    !student.is_active,
                )
              }
              onClick={confirmSelectedStudentsActivation}
            >
              <CheckCircle2 size={14} /> Activate selected
            </button>
            <button
              className="student-bulk-deactivate"
              type="button"
              disabled={
                saving ||
                !students.some(
                  (student) =>
                    selectedStudentIds.includes(student.id) &&
                    student.is_active,
                )
              }
              onClick={confirmSelectedStudentsDeactivation}
            >
              <Users size={14} /> Deactivate selected
            </button>
            <button
              className="student-bulk-delete"
              type="button"
              disabled={saving}
              onClick={confirmSelectedStudentsDeletion}
            >
              <Trash2 size={14} /> Delete selected
            </button>
            <button
              className="student-clear-selection"
              type="button"
              disabled={saving}
              onClick={() => setSelectedStudentIds([])}
            >
              Clear selection
            </button>
          </div>
        )}
        <div className="card table-card">
          {loading && students.length === 0 ? (
            <div className="empty-state">
              <span>Loading student records…</span>
            </div>
          ) : students.length === 0 && !error ? (
            <div className="empty-state">
              <div className="empty-icon">
                <Users size={22} />
              </div>
              <strong>No students registered yet</strong>
              <span>
                Student accounts will appear here after they register.
              </span>
            </div>
          ) : visibleStudents.length === 0 && !error ? (
            <div className="empty-state">
              <div className="empty-icon">
                <Search size={22} />
              </div>
              <strong>No matching students</strong>
              <span>Try a different name, school ID, or email.</span>
            </div>
          ) : (
            visibleStudents.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>STUDENT</th>
                      <th>SCHOOL ID</th>
                      <th>EMAIL</th>
                      <th>REGISTERED</th>
                      <th>STATUS</th>
                      <th>
                        <div className="student-action-heading">
                          <span>SELECT / EDIT</span>
                          <input
                            type="checkbox"
                            aria-label="Select all visible students"
                            checked={
                              visibleStudentIds.length > 0 &&
                              selectedVisibleCount === visibleStudentIds.length
                            }
                            ref={(element) => {
                              if (element)
                                element.indeterminate =
                                  selectedVisibleCount > 0 &&
                                  selectedVisibleCount <
                                    visibleStudentIds.length;
                            }}
                            onChange={toggleVisibleStudentSelection}
                          />
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleStudents.map((student) => (
                      <tr key={student.id}>
                        <td>
                          <div className="student-cell">
                            <div className="avatar avatar-table">
                              {initials(student.full_name)}
                            </div>
                            <span>
                              <strong>{student.full_name}</strong>
                            </span>
                          </div>
                        </td>
                        <td>{student.school_id}</td>
                        <td>{student.email}</td>
                        <td>{dateTimeFull(student.created_at)}</td>
                        <td>
                          <div className="student-status-controls">
                            <Status
                              value={student.is_active ? "active" : "inactive"}
                            />
                            <button
                              className={`toggle ${student.is_active ? "toggle-on" : ""}`}
                              type="button"
                              role="switch"
                              aria-checked={student.is_active}
                              aria-label={`${student.is_active ? "Deactivate" : "Activate"} ${student.full_name}`}
                              title={`${student.is_active ? "Deactivate" : "Activate"} ${student.full_name}`}
                              disabled={saving || statusUpdatingId !== null}
                              onClick={() => void toggleStudentStatus(student)}
                            >
                              <i />
                            </button>
                          </div>
                        </td>
                        <td>
                          <div className="student-row-actions">
                            <input
                              type="checkbox"
                              aria-label={`Select ${student.full_name}`}
                              checked={selectedStudentIds.includes(student.id)}
                              onChange={() =>
                                toggleStudentSelection(student.id)
                              }
                            />
                            <button
                              className="tiny-button"
                              type="button"
                              aria-label={`Edit ${student.full_name}`}
                              title="Edit student"
                              onClick={() => editStudent(student)}
                            >
                              <Pencil size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </div>
      </section>
      {editingStudent && (
        <div
          className="account-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving)
              setEditingStudent(null);
          }}
        >
          <section
            className="account-dialog student-edit-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="student-edit-title"
          >
            <header className="account-dialog-header">
              <div>
                <span className="account-eyebrow">STUDENT ACCOUNT</span>
                <h2 id="student-edit-title">Edit student</h2>
              </div>
              <button
                className="account-close"
                type="button"
                aria-label="Close edit student dialog"
                disabled={saving}
                onClick={() => setEditingStudent(null)}
              >
                <X size={19} />
              </button>
            </header>
            <form
              className="student-edit-form"
              onSubmit={(event) => void saveStudent(event)}
            >
              <label>
                Full name
                <input
                  required
                  minLength={2}
                  maxLength={160}
                  value={editForm.fullName}
                  onChange={(event) =>
                    setEditForm((current) => ({
                      ...current,
                      fullName: event.target.value,
                    }))
                  }
                />
              </label>
              <label>
                School ID
                <input
                  required
                  maxLength={40}
                  value={editForm.schoolId}
                  onChange={(event) =>
                    setEditForm((current) => ({
                      ...current,
                      schoolId: event.target.value,
                    }))
                  }
                />
              </label>
              <label>
                Email
                <input
                  required
                  type="email"
                  maxLength={254}
                  value={editForm.email}
                  onChange={(event) =>
                    setEditForm((current) => ({
                      ...current,
                      email: event.target.value,
                    }))
                  }
                />
              </label>
              {error && (
                <div className="inline-error" role="alert">
                  {error}
                </div>
              )}
              <div className="student-edit-actions">
                <button
                  className="student-edit-cancel"
                  type="button"
                  disabled={saving}
                  onClick={() => setEditingStudent(null)}
                >
                  Cancel
                </button>
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={saving}
                >
                  {saving ? "Saving…" : "Save changes"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {studentsToDelete &&
        createPortal(
          <div
            className="signout-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !saving)
                setStudentsToDelete(null);
            }}
          >
            <section
              className="signout-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="student-delete-title"
              aria-describedby="student-delete-description"
            >
              <div className="signout-icon">
                <Trash2 size={19} />
              </div>
              <h2 id="student-delete-title">
                Delete {studentsToDelete.length} student{" "}
                {studentsToDelete.length === 1 ? "account" : "accounts"}?
              </h2>
              <p id="student-delete-description">
                Permanently delete{" "}
                {studentsToDelete.length === 1
                  ? studentsToDelete[0].full_name
                  : "the selected student accounts"}
                ? Accounts with queue history cannot be deleted, and the
                selection will be handled as one operation.
              </p>
              {error && (
                <div className="inline-error" role="alert">
                  {error}
                </div>
              )}
              <div className="signout-actions">
                <button
                  className="signout-cancel"
                  type="button"
                  disabled={saving}
                  onClick={() => setStudentsToDelete(null)}
                >
                  Cancel
                </button>
                <button
                  className="signout-confirm"
                  type="button"
                  disabled={saving}
                  onClick={() => void deleteSelectedStudents()}
                >
                  {saving
                    ? "Deleting…"
                    : `Delete ${studentsToDelete.length} ${studentsToDelete.length === 1 ? "account" : "accounts"}`}
                </button>
              </div>
            </section>
          </div>,
          document.body,
        )}
      {studentsToDeactivate && (
        <div
          className="signout-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving)
              setStudentsToDeactivate(null);
          }}
        >
          <section
            className="signout-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="student-deactivate-title"
            aria-describedby="student-deactivate-description"
          >
            <div className="signout-icon">
              <Users size={19} />
            </div>
            <h2 id="student-deactivate-title">
              Deactivate {studentsToDeactivate.length} student{" "}
              {studentsToDeactivate.length === 1 ? "account" : "accounts"}?
            </h2>
            <p id="student-deactivate-description">
              These students will no longer be able to sign in. Their accounts
              and queue history will be kept.
            </p>
            {error && (
              <div className="inline-error" role="alert">
                {error}
              </div>
            )}
            <div className="signout-actions">
              <button
                className="signout-cancel"
                type="button"
                disabled={saving}
                onClick={() => setStudentsToDeactivate(null)}
              >
                Cancel
              </button>
              <button
                className="signout-confirm"
                type="button"
                disabled={saving}
                onClick={() => void deactivateSelectedStudents()}
              >
                {saving
                  ? "Deactivating…"
                  : `Deactivate ${studentsToDeactivate.length} ${studentsToDeactivate.length === 1 ? "account" : "accounts"}`}
              </button>
            </div>
          </section>
        </div>
      )}
      {studentsToActivate && (
        <div
          className="signout-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving)
              setStudentsToActivate(null);
          }}
        >
          <section
            className="signout-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="student-activate-title"
            aria-describedby="student-activate-description"
          >
            <div className="signout-icon">
              <CheckCircle2 size={19} />
            </div>
            <h2 id="student-activate-title">
              Activate {studentsToActivate.length} student{" "}
              {studentsToActivate.length === 1 ? "account" : "accounts"}?
            </h2>
            <p id="student-activate-description">
              These students will be able to sign in again. Their accounts and
              queue history will be kept.
            </p>
            {error && (
              <div className="inline-error" role="alert">
                {error}
              </div>
            )}
            <div className="signout-actions">
              <button
                className="signout-cancel"
                type="button"
                disabled={saving}
                onClick={() => setStudentsToActivate(null)}
              >
                Cancel
              </button>
              <button
                className="signout-confirm student-activate-confirm"
                type="button"
                disabled={saving}
                onClick={() => void activateSelectedStudents()}
              >
                {saving
                  ? "Activating…"
                  : `Activate ${studentsToActivate.length} ${studentsToActivate.length === 1 ? "account" : "accounts"}`}
              </button>
            </div>
          </section>
        </div>
      )}
    </Layout>
  );
}

function AdminApp({
  user,
  onSignOut,
  api,
  notice,
  clearNotice,
  darkMode,
  onToggleTheme,
  liveHighlights,
  onToggleLiveHighlights,
}: {
  user: User;
  onSignOut: () => void;
  api: ReturnType<typeof useApi>;
  notice: string;
  clearNotice: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  liveHighlights: boolean;
  onToggleLiveHighlights: () => void;
}) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<AdminEdit | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] =
    useState<AdminDeletion | null>(null);
  const [deleting, setDeleting] = useState(false);
  const load = useCallback(
    () =>
      api<Dashboard>("/admin/overview")
        .then((result) => {
          setData(result);
          setError("");
        })
        .catch((caught: Error) => setError(caught.message)),
    [api],
  );
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    let refreshing = false;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const result = await api<Dashboard>("/admin/overview");
        setData((current) =>
          current
            ? {
                ...result,
                capacities: result.capacities.map((capacity) => ({
                  ...capacity,
                  max_students:
                    current.capacities.find(
                      (item) =>
                        Number(item.weekday) === Number(capacity.weekday),
                    )?.max_students ?? capacity.max_students,
                })),
              }
            : result,
        );
        setError("");
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : "Overview could not be refreshed.",
        );
      } finally {
        refreshing = false;
      }
    };
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const interval = window.setInterval(refreshIfVisible, 30000);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [api]);

  useEffect(() => {
    if (!editing) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !savingEdit) setEditing(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [editing, savingEdit]);

  async function submit(
    event: FormEvent<HTMLFormElement>,
    path: string,
    transform?: (form: FormData) => object,
  ) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    setError("");
    setSuccess("");
    setSaving(true);
    try {
      const body = transform
        ? transform(form)
        : Object.fromEntries(form.entries());
      await api(path, { method: "POST", body: JSON.stringify(body) });
      setSuccess("Your changes have been saved.");
      target.reset();
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The update failed.");
    } finally {
      setSaving(false);
    }
  }

  async function updateResource(kind: string, id: number, isActive: boolean) {
    try {
      await api(`/admin/${kind}/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ isActive }),
      });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Update failed.");
    }
  }

  function editStaff(member: Dashboard["staff"][number]) {
    setError("");
    setEditing({
      kind: "staff",
      id: member.id,
      displayName: member.display_name,
      username: member.username,
      email: member.email ?? "",
      role: member.role === "admin" ? "admin" : "cashier",
    });
  }

  function editResource(
    kind: "counters" | "transaction-types",
    row: { id: number; name: string; description?: string | null },
  ) {
    setError("");
    setEditing(
      kind === "counters"
        ? { kind, id: row.id, name: row.name }
        : {
            kind,
            id: row.id,
            name: row.name,
            description: row.description ?? "",
          },
    );
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const form = new FormData(event.currentTarget);
    setError("");
    setSuccess("");
    setSavingEdit(true);
    try {
      if (editing.kind === "staff") {
        const password = String(form.get("password") ?? "");
        await api(`/admin/staff/${editing.id}`, {
          method: "PUT",
          body: JSON.stringify({
            displayName: form.get("displayName"),
            username: form.get("username"),
            email: form.get("email"),
            role: form.get("role"),
            ...(password ? { password } : {}),
          }),
        });
        setSuccess("Staff account updated.");
      } else {
        const name = String(form.get("name") ?? "");
        const body =
          editing.kind === "counters"
            ? { name }
            : { name, description: String(form.get("description") ?? "") };
        await api(`/admin/${editing.kind}/${editing.id}`, {
          method: "PUT",
          body: JSON.stringify(body),
        });
        setSuccess(
          `${editing.kind === "counters" ? "Counter" : "Service"} updated.`,
        );
      }
      setEditing(null);
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The item could not be updated.",
      );
    } finally {
      setSavingEdit(false);
    }
  }

  async function deleteStaff(member: Dashboard["staff"][number]) {
    setError("");
    setDeleteConfirmation({ kind: "staff", member });
  }

  async function deleteResource(
    kind: "counters" | "transaction-types",
    row: { id: number; name: string },
  ) {
    setError("");
    setDeleteConfirmation({ kind: "resource", resourceKind: kind, row });
  }

  async function confirmDelete() {
    if (!deleteConfirmation) return;
    setError("");
    setDeleting(true);
    try {
      if (deleteConfirmation.kind === "staff") {
        await api(`/admin/staff/${deleteConfirmation.member.id}`, {
          method: "DELETE",
        });
        setSuccess("Staff account deleted.");
      } else {
        const { resourceKind, row } = deleteConfirmation;
        await api(`/admin/${resourceKind}/${row.id}`, { method: "DELETE" });
        setSuccess(
          `${resourceKind === "counters" ? "Counter" : "Service"} deleted.`,
        );
      }
      setDeleteConfirmation(null);
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The item could not be deleted.",
      );
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Layout
      user={user}
      onSignOut={onSignOut}
      api={api}
      title="Admin overview"
      darkMode={darkMode}
      onToggleTheme={onToggleTheme}
      liveHighlights={liveHighlights}
      onToggleLiveHighlights={onToggleLiveHighlights}
    >
      <Notice message={notice} clear={clearNotice} />
      <div className="welcome-row" id="overview">
        <div>
          <div className="eyebrow">
            <span className="eyebrow-dot" /> ADMINISTRATION
          </div>
        </div>
        <span className="date-stamp">
          <CalendarDays size={15} />{" "}
          {new Date().toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
        </span>
      </div>
      {error && <div className="inline-error">{error}</div>}
      {success && (
        <div className="inline-success">
          <CheckCircle2 size={15} /> {success}
        </div>
      )}
      <div className="stats-grid">
        <StatCard
          label="TOTAL TICKETS TODAY"
          value={data?.analytics.total ?? "—"}
          detail="Across all services"
          icon={<Ticket size={17} />}
        />
        <StatCard
          label="COMPLETED"
          value={data?.analytics.completed ?? "—"}
          detail="Transactions processed"
          icon={<CheckCircle2 size={17} />}
          accent
        />
        <StatCard
          label="STILL WAITING"
          value={data?.analytics.waiting ?? "—"}
          detail="In the current queue"
          icon={<Users size={17} />}
        />
        <StatCard
          label="AVERAGE WAIT"
          value={
            data?.analytics.average_wait_minutes == null
              ? "—"
              : formatWaitMinutes(data.analytics.average_wait_minutes)
          }
          detail="Before being called"
          icon={<Clock3 size={17} />}
        />
      </div>
      <AdminQueueSection api={api} />
      <section className="section-block">
        <div className="section-heading">
          <div>
            <div className="section-kicker">OFFICE SETUP</div>
            <h2>Manage your desk</h2>
          </div>
        </div>
        <div className="management-grid">
          <form
            className="card form-card"
            onSubmit={(event) =>
              submit(event, "/admin/staff", (form) => ({
                ...Object.fromEntries(form.entries()),
                email: form.get("email") || undefined,
              }))
            }
          >
            <div className="form-card-icon">
              <Users size={17} />
            </div>
            <h3>Add a staff account</h3>
            <p>Give an operator or administrator secure access.</p>
            <label>
              Full name
              <input name="displayName" required placeholder="Enter name" />
            </label>
            <label>
              Username
              <input name="username" required placeholder="Enter username" />
            </label>
            <label>
              Email (optional)
              <input
                name="email"
                type="email"
                placeholder="Enter an email address"
              />
            </label>
            <label>
              Password <small>12+ characters</small>
              <input
                name="password"
                type="password"
                minLength={12}
                required
                placeholder="Create a secure password"
              />
            </label>
            <label>
              Access level
              <select name="role">
                <option value="cashier">Cashier / operator</option>
                <option value="admin">Administrator</option>
              </select>
            </label>
            <button
              className="button button-dark button-wide"
              disabled={saving}
            >
              <Plus size={15} /> Add staff member
            </button>
          </form>
          <form
            className="card form-card"
            onSubmit={(event) => submit(event, "/admin/students")}
          >
            <div className="form-card-icon icon-sage">
              <CreditCard size={17} />
            </div>
            <h3>Register a student</h3>
            <p>Create the portal sign-in for a student.</p>
            <label>
              Student name
              <input
                name="fullName"
                required
                placeholder="Enter Student Name"
              />
            </label>
            <label>
              School ID
              <input name="schoolId" required placeholder="COLL-2324-0000" />
            </label>
            <label>
              Student email
              <input
                name="email"
                type="email"
                required
                placeholder="Enter student email address"
              />
            </label>
            <label>
              Temporary password <small>12+ characters</small>
              <input
                name="password"
                type="password"
                minLength={12}
                required
                placeholder="Create a secure password"
              />
            </label>
            <button
              className="button button-dark button-wide"
              disabled={saving}
            >
              <Plus size={15} /> Register student
            </button>
          </form>
          <form
            className="card form-card"
            onSubmit={(event) => submit(event, "/admin/counters")}
          >
            <div className="form-card-icon icon-blue">
              <WalletCards size={17} />
            </div>
            <h3>Add a counter</h3>
            <p>Set up a new finance office service window.</p>
            <label>
              Counter/Window name
              <input
                name="name"
                required
                placeholder="Enter counter/window name"
              />
            </label>
            <button
              className="button button-dark button-wide"
              disabled={saving}
            >
              <Plus size={15} /> Add counter
            </button>
          </form>
          <form
            className="card form-card"
            onSubmit={(event) => submit(event, "/admin/transaction-types")}
          >
            <div className="form-card-icon icon-rose">
              <FileText size={17} />
            </div>
            <h3>Add a service</h3>
            <p>Make another transaction available to students.</p>
            <label>
              Service name
              <input name="name" required placeholder="Payment verification" />
            </label>
            <label>
              Description
              <input
                name="description"
                placeholder="What this service is for"
              />
            </label>
            <button
              className="button button-dark button-wide"
              disabled={saving}
            >
              <Plus size={15} /> Add service
            </button>
          </form>
        </div>
      </section>
      <section className="section-block">
        <div className="section-heading">
          <div>
            <div className="section-kicker">YOUR TEAM</div>
            <h2>
              Staff accounts{" "}
              <span className="count-pill">{data?.staff.length ?? 0}</span>
            </h2>
          </div>
        </div>
        <div className="card table-card">
          <div className="team-list">
            {data?.staff.map((member) => (
              <div className="team-row" key={member.id}>
                <div className="avatar">{initials(member.display_name)}</div>
                <div className="team-member">
                  <strong>{member.display_name}</strong>
                  <small>@{member.username}</small>
                </div>
                <span className="team-role">{member.role}</span>
                <Status value={member.is_active ? "active" : "inactive"} />
                <button
                  className={`toggle ${member.is_active ? "toggle-on" : ""}`}
                  disabled={member.id === user.id}
                  title={
                    member.id === user.id
                      ? "You cannot deactivate your own account"
                      : `${member.is_active ? "Deactivate" : "Activate"} ${member.display_name}`
                  }
                  onClick={() =>
                    updateResource("staff", member.id, !member.is_active)
                  }
                >
                  <i />
                </button>
                <ActionMenu
                  label={`${member.display_name} staff account`}
                  deleteDisabled={member.id === user.id}
                  onEdit={() => void editStaff(member)}
                  onDelete={() => void deleteStaff(member)}
                />
              </div>
            ))}
          </div>
        </div>
      </section>
      <section className="section-block">
        <div className="section-heading">
          <div>
            <div className="section-kicker">ACTIVE SERVICES</div>
            <h2>Manage counters &amp; services</h2>
          </div>
        </div>
        <div className="management-grid resource-grid">
          <ResourceList
            title="Counters"
            rows={data?.counters ?? []}
            kind="counters"
            onUpdate={updateResource}
            onEdit={editResource}
            onDelete={deleteResource}
          />
          <ResourceList
            title="Transaction types"
            rows={data?.transactionTypes ?? []}
            kind="transaction-types"
            onUpdate={updateResource}
            onEdit={editResource}
            onDelete={deleteResource}
          />
        </div>
      </section>
      <CounterServiceAssignments
        counters={data?.counters ?? []}
        transactionTypes={data?.transactionTypes ?? []}
        api={api}
        onSaved={load}
      />
      {editing && (
        <div
          className="account-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingEdit)
              setEditing(null);
          }}
        >
          <section
            className="account-dialog student-edit-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-edit-title"
          >
            <header className="account-dialog-header">
              <div>
                <span className="account-eyebrow">ADMINISTRATION</span>
                <h2 id="admin-edit-title">
                  {editing.kind === "staff"
                    ? "Edit staff account"
                    : editing.kind === "counters"
                      ? "Edit counter"
                      : "Edit service"}
                </h2>
              </div>
              <button
                className="account-close"
                type="button"
                aria-label="Close edit dialog"
                disabled={savingEdit}
                onClick={() => setEditing(null)}
              >
                <X size={19} />
              </button>
            </header>
            <form
              className="student-edit-form"
              onSubmit={(event) => void saveEdit(event)}
            >
              {editing.kind === "staff" ? (
                <>
                  <label>
                    Full name
                    <input
                      name="displayName"
                      required
                      minLength={2}
                      maxLength={160}
                      defaultValue={editing.displayName}
                    />
                  </label>
                  <label>
                    Username
                    <input
                      name="username"
                      required
                      minLength={2}
                      maxLength={60}
                      defaultValue={editing.username}
                    />
                  </label>
                  <label>
                    Email (optional)
                    <input
                      name="email"
                      type="email"
                      defaultValue={editing.email}
                    />
                  </label>
                  <label>
                    Access level
                    <select name="role" defaultValue={editing.role}>
                      <option value="cashier">Cashier / operator</option>
                      <option value="admin">Administrator</option>
                    </select>
                  </label>
                  <label>
                    New password (optional)
                    <input
                      name="password"
                      type="password"
                      minLength={12}
                      placeholder="Leave blank to keep current password"
                    />
                  </label>
                </>
              ) : (
                <>
                  <label>
                    {editing.kind === "counters"
                      ? "Counter name"
                      : "Service name"}
                    <input
                      name="name"
                      required
                      maxLength={editing.kind === "counters" ? 80 : 100}
                      defaultValue={editing.name}
                    />
                  </label>
                  {editing.kind === "transaction-types" && (
                    <label>
                      Description
                      <input
                        name="description"
                        maxLength={255}
                        defaultValue={editing.description}
                      />
                    </label>
                  )}
                </>
              )}
              {error && (
                <div className="inline-error" role="alert">
                  {error}
                </div>
              )}
              <div className="student-edit-actions">
                <button
                  className="student-edit-cancel"
                  type="button"
                  disabled={savingEdit}
                  onClick={() => setEditing(null)}
                >
                  Cancel
                </button>
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={savingEdit}
                >
                  {savingEdit ? "Saving…" : "Save changes"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {deleteConfirmation && (
        <ConfirmationDialog
          title={
            deleteConfirmation.kind === "staff"
              ? `Delete staff account “${deleteConfirmation.member.display_name}”?`
              : `Delete ${deleteConfirmation.resourceKind === "counters" ? "counter" : "service"} “${deleteConfirmation.row.name}”?`
          }
          description="This will permanently delete this item. This action cannot be undone."
          confirmLabel="Delete"
          error={error}
          busy={deleting}
          onCancel={() => setDeleteConfirmation(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </Layout>
  );
}

function AdminQueueSection({ api }: { api: ReturnType<typeof useApi> }) {
  const [date, setDate] = useState(datePart());
  const [rows, setRows] = useState<TicketRow[]>([]);
  const [counters, setCounters] = useState<Counter[]>([]);
  const [counter, setCounter] = useState("");
  const [serviceFilter, setServiceFilter] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(
    () =>
      api<{ queues: TicketRow[]; counters: Counter[] }>(
        `/operator/queue?date=${date}`,
      )
        .then((data) => {
          setRows(data.queues);
          setCounters(data.counters);
          setCounter((current) =>
            current && data.counters.some((item) => String(item.id) === current)
              ? current
              : String(data.counters[0]?.id ?? ""),
          );
          setError("");
        })
        .catch((caught: Error) => setError(caught.message)),
    [api, date],
  );
  useEffect(() => {
    load();
    const socket = io(API || window.location.origin);
    socket.on("queue:updated", load);
    socket.on("counter:services:updated", load);
    const timer = window.setInterval(load, 30000);
    return () => {
      socket.disconnect();
      window.clearInterval(timer);
    };
  }, [load]);

  async function action(
    type: "next" | "recall" | "complete" | "transfer",
    row?: TicketRow,
  ) {
    setError("");
    try {
      await api("/operator/action", {
        method: "POST",
        body: JSON.stringify({
          action: type,
          ...(row ? { queueId: row.id } : {}),
          ...(counter ? { counterId: Number(counter) } : {}),
          scheduledDate: date,
        }),
      });
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Queue action failed.",
      );
    }
  }

  const queueRows = rows.filter((row) => row.status !== "completed");
  const waitingRows = queueRows.filter((row) => row.status === "waiting");
  const serviceOptions = [...new Set(rows.map((row) => row.transaction_name))]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
  const filteredQueueRows = queueRows.filter(
    (row) => !serviceFilter || row.transaction_name === serviceFilter,
  );
  return (
    <section className="section-block" id="queue">
      <div className="section-heading">
        <div>
          <div className="section-kicker">LIVE QUEUE</div>
          <h2>
            Students in line{" "}
            <span className="count-pill">{queueRows.length}</span>
          </h2>
        </div>
        <label className="date-input">
          <CalendarDays size={15} />
          <input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
      </div>
      {error && <div className="inline-error">{error}</div>}
      <div className="operator-toolbar">
        <div>
          <div className="section-kicker">COUNTER CONTROLS</div>
          <p className="toolbar-helper">
            Choose your counter, then call the next student.
          </p>
        </div>
        <div className="toolbar-controls">
          <select
            className="counter-select"
            aria-label="Filter tickets by service"
            value={serviceFilter}
            onChange={(event) => setServiceFilter(event.target.value)}
          >
            <option value="">All services</option>
            {serviceOptions.map((service) => (
              <option key={service} value={service}>
                {service}
              </option>
            ))}
          </select>
          <select
            className="counter-select"
            value={counter}
            onChange={(event) => setCounter(event.target.value)}
          >
            <option value="">Select counter</option>
            {counters.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <button
            className="button button-primary"
            disabled={!counter || waitingRows.length === 0}
            onClick={() => action("next")}
          >
            <ArrowRight size={16} /> Call next student
          </button>
        </div>
      </div>
      <div className="card table-card">
        <TicketTable
          rows={filteredQueueRows.slice(0, 10)}
          staff
          showActions
          emptyMessage={
            serviceFilter ? `No ${serviceFilter} tickets` : "No active tickets"
          }
          emptyDescription={
            serviceFilter
              ? "There are no active tickets for this service."
              : undefined
          }
          onAction={(type, row) => action(type, row)}
        />
      </div>
    </section>
  );
}

function ResourceList({
  title,
  rows,
  kind,
  onUpdate,
  onEdit,
  onDelete,
}: {
  title: string;
  rows: {
    id: number;
    name: string;
    is_active: boolean;
    description?: string | null;
  }[];
  kind: "counters" | "transaction-types";
  onUpdate: (kind: string, id: number, isActive: boolean) => Promise<void>;
  onEdit: (
    kind: "counters" | "transaction-types",
    row: { id: number; name: string; description?: string | null },
  ) => void;
  onDelete: (
    kind: "counters" | "transaction-types",
    row: { id: number; name: string },
  ) => Promise<void>;
}) {
  return (
    <article className="card resource-card">
      <div className="resource-title">
        <strong>{title}</strong>
        <span className="count-pill">{rows.length}</span>
      </div>
      {rows.map((row) => (
        <div className="resource-row" key={row.id}>
          <span>
            <strong>{row.name}</strong>
            {row.description && <small>{row.description}</small>}
          </span>
          <Status value={row.is_active ? "active" : "inactive"} />
          <button
            className={`toggle ${row.is_active ? "toggle-on" : ""}`}
            title={`${row.is_active ? "Deactivate" : "Activate"} ${row.name}`}
            onClick={() => onUpdate(kind, row.id, !row.is_active)}
          >
            <i />
          </button>
          <ActionMenu
            label={row.name}
            onEdit={() => void onEdit(kind, row)}
            onDelete={() => void onDelete(kind, row)}
          />
        </div>
      ))}
    </article>
  );
}

function CounterServiceAssignments({
  counters,
  transactionTypes,
  api,
  onSaved,
}: {
  counters: Dashboard["counters"];
  transactionTypes: Dashboard["transactionTypes"];
  api: ReturnType<typeof useApi>;
  onSaved: () => Promise<void>;
}) {
  const [drafts, setDrafts] = useState<Record<number, number[]>>({});
  const [savingCounterId, setSavingCounterId] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setDrafts((current) =>
      Object.fromEntries(
        counters.map((counter) => [
          counter.id,
          current[counter.id] ?? counter.transaction_type_ids ?? [],
        ]),
      ),
    );
  }, [counters]);

  function toggleService(counterId: number, serviceId: number) {
    setDrafts((current) => {
      const selected = current[counterId] ?? [];
      return {
        ...current,
        [counterId]: selected.includes(serviceId)
          ? selected.filter((id) => id !== serviceId)
          : [...selected, serviceId],
      };
    });
  }

  async function save(counter: Dashboard["counters"][number]) {
    setError("");
    setSavingCounterId(counter.id);
    try {
      const result = await api<{ transactionTypeIds: number[] }>(
        `/admin/counters/${counter.id}/services`,
        {
          method: "PUT",
          body: JSON.stringify({
            transactionTypeIds: drafts[counter.id] ?? [],
          }),
        },
      );
      setDrafts((current) => ({
        ...current,
        [counter.id]: result.transactionTypeIds,
      }));
      await onSaved();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Window services could not be saved.",
      );
    } finally {
      setSavingCounterId(null);
    }
  }

  return (
    <section className="section-block">
      <div className="section-heading">
        <div>
          <div className="section-kicker">WINDOW SERVICES</div>
          <h2>Assign services to windows</h2>
        </div>
      </div>
      <p className="window-assignment-help">
        Staff queue lists and call-next actions will use the services assigned
        to the selected window.
      </p>
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      {counters.length ? (
        <div className="window-assignment-grid">
          {counters.map((counter) => {
            const selected = drafts[counter.id] ?? [];
            const original = counter.transaction_type_ids ?? [];
            const isDirty =
              selected.length !== original.length ||
              selected.some((id) => !original.includes(id));
            return (
              <article
                className="card window-assignment-card"
                key={counter.id}
              >
                <header className="window-assignment-header">
                  <div className="window-assignment-name">
                    <PanelsTopLeft size={17} />
                    <strong>{counter.name}</strong>
                  </div>
                  <span className="count-pill">{selected.length}</span>
                </header>
                {transactionTypes.length ? (
                  <div className="window-service-options">
                    {transactionTypes.map((service) => {
                      const checked = selected.includes(service.id);
                      return (
                        <label
                          className="window-service-option"
                          key={service.id}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!service.is_active && !checked}
                            onChange={() =>
                              toggleService(counter.id, service.id)
                            }
                          />
                          <span>{service.name}</span>
                          {!service.is_active && (
                            <small className="window-service-inactive">
                              Inactive
                            </small>
                          )}
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <div className="window-assignment-empty">
                    Add a service before assigning it to this window.
                  </div>
                )}
                <button
                  className="button button-primary window-assignment-save"
                  type="button"
                  disabled={
                    !isDirty ||
                    savingCounterId !== null ||
                    !transactionTypes.length
                  }
                  onClick={() => void save(counter)}
                >
                  {savingCounterId === counter.id
                    ? "Saving…"
                    : "Save assignments"}
                </button>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="card window-assignment-empty">
          Add a window before assigning services.
        </div>
      )}
    </section>
  );
}

function DisplayScreen({
  darkMode,
  onToggleTheme,
  liveHighlights,
}: {
  darkMode: boolean;
  onToggleTheme: () => void;
  liveHighlights: boolean;
}) {
  const [queues, setQueues] = useState<TicketRow[]>([]);
  const [activeCounterCount, setActiveCounterCount] = useState(0);
  const [error, setError] = useState("");
  const applyDisplayData = useCallback(
    (data: { queues: TicketRow[]; activeCounterCount: number }) => {
      setQueues(data.queues);
      setActiveCounterCount(data.activeCounterCount);
    },
    [],
  );
  const load = useCallback(async () => {
    try {
      const response = await fetch(`${API}/api/display`);
      if (!response.ok) throw new Error("Could not load the queue display.");
      const data = (await response.json()) as {
        queues: TicketRow[];
        activeCounterCount: number;
      };
      applyDisplayData(data);
      setError("");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Queue display unavailable.",
      );
    }
  }, [applyDisplayData]);
  useEffect(() => {
    load();
    const socket = io(API || window.location.origin);
    socket.on(
      "queue:updated",
      (data: { queues: TicketRow[]; activeCounterCount: number }) =>
        applyDisplayData(data),
    );
    const timer = window.setInterval(load, 30000);
    return () => {
      socket.disconnect();
      window.clearInterval(timer);
    };
  }, [applyDisplayData, load]);
  const serving = queues
    .filter((item) => item.status === "serving")
    .slice(0, activeCounterCount);
  const waiting = queues
    .filter((item) => item.status === "waiting")
    .slice(0, 8);
  return (
    <main className="display-page">
      <header className="display-header">
        <a className="brand brand-dark" href={appPath()}>
          <CampusMark />
          <span>
            Campus<span className="brand-light">Queue</span>
          </span>
        </a>
        <div className="display-center">
          <span
            className={`display-live ${liveHighlights ? "is-highlighted" : ""}`}
          >
            <i /> LIVE QUEUE
          </span>
          <span>FINANCE OFFICE</span>
        </div>
        <div className="display-header-actions">
          <ThemeToggle darkMode={darkMode} onToggle={onToggleTheme} />
          <div className="display-clock">
            <strong>
              {new Date().toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </strong>
            <span>
              {new Date().toLocaleDateString("en-US", {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
            </span>
          </div>
        </div>
      </header>
      {error && <div className="display-error">{error}</div>}
      <section className="display-serving">
        <div className="display-intro">
          <div className="eyebrow">
            <span className="eyebrow-dot" /> THANK YOU FOR YOUR PATIENCE
          </div>
          <h1>
            Now
            <br />
            <span>serving.</span>
          </h1>
          <div className="display-chime">
            <span className="sound-bars">
              <i />
              <i />
              <i />
              <i />
            </span>{" "}
            Tickets refresh automatically
          </div>
        </div>
        <div
          className="serving-board"
          style={
            {
              "--serving-count": Math.max(serving.length, 1),
              "--serving-columns": Math.min(Math.max(serving.length, 1), 2),
            } as CSSProperties
          }
        >
          {serving.length ? (
            serving.map((item) => (
              <div className="serving-card" key={item.id}>
                <div className="serving-card-top">
                  <span>
                    <i /> NOW CALLING
                  </span>
                  <span className="serving-counter-label">
                    <PanelsTopLeft size={14} aria-hidden="true" />
                    {item.counter_name ?? "Window not assigned"}
                  </span>
                </div>
                <div className="serving-ticket">{item.ticket_number}</div>
                <div className="serving-service">{item.transaction_name}</div>
                <div className="serving-bottom">
                  <span>
                    <Users size={15} /> Please come forward
                  </span>
                  <ArrowUpRight size={18} />
                </div>
              </div>
            ))
          ) : (
            <div className="serving-empty">
              <div className="empty-icon">
                <Clock3 size={24} />
              </div>
              <strong>No tickets being served</strong>
              <span>We'll call the next student shortly.</span>
            </div>
          )}
        </div>
      </section>
      <section className="display-next">
        <div className="display-next-title">
          <div className="next-icon">
            <Users size={18} />
          </div>
          <div>
            <div className="section-kicker">UP NEXT</div>
            <h2>
              Waiting in line{" "}
              <span className="count-pill">
                {queues.filter((row) => row.status === "waiting").length}
              </span>
            </h2>
          </div>
        </div>
        <div className="next-list">
          {waiting.length ? (
            waiting.map((item, index) => (
              <div className="next-item" key={item.id}>
                <span
                  className={`next-position ${index === 0 ? "next-first" : ""}`}
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="next-ticket">{item.ticket_number}</span>
                <span className="next-service">{item.transaction_name}</span>
                <span className="next-wait">
                  <Clock3 size={13} />{" "}
                  {index === 0 ? "Almost there" : `~${index * 5} min`}
                </span>
              </div>
            ))
          ) : (
            <div className="next-clear">
              <CheckCircle2 size={16} /> The waiting line is clear. Thank you!
            </div>
          )}
        </div>
      </section>
      <footer className="display-footer">
        <span>Questions? Please ask a member of our team.</span>
      </footer>
    </main>
  );
}

export default App;
