"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  ADMIN_DEMO_KEY,
  ADMIN_INFO_KEY,
  ADMIN_TOKEN_KEY,
  endAdminSession,
  verifyAdminCode,
  type AdminIdentity,
  type AdminInviteRow,
  type QueueItemRow,
  type QueueSource,
} from "@/lib/adminClient";
import {
  DEMO_ADMIN_IDENTITY,
  INITIAL_DEMO_INVITES,
  INITIAL_DEMO_QUEUE,
} from "@/lib/demoAdmin";

export type DemoStatePreview = "live" | "loading" | "empty" | "error";

interface AdminContextValue {
  ready: boolean;
  token: string | null;
  demoMode: boolean;
  adminInfo: AdminIdentity | null;
  demoStatePreview: DemoStatePreview;
  setDemoStatePreview: (mode: DemoStatePreview) => void;
  demoInvites: AdminInviteRow[];
  setDemoInvites: React.Dispatch<React.SetStateAction<AdminInviteRow[]>>;
  demoQueue: Record<QueueSource, QueueItemRow[]>;
  setDemoQueue: React.Dispatch<
    React.SetStateAction<Record<QueueSource, QueueItemRow[]>>
  >;
  loginWithCode: (code: string) => Promise<{ ok: true } | { ok: false; reason: string }>;
  enterDemo: () => void;
  logout: () => Promise<void>;
}

const AdminContext = createContext<AdminContextValue | null>(null);

export function AdminProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [adminInfo, setAdminInfo] = useState<AdminIdentity | null>(null);
  const [demoStatePreview, setDemoStatePreview] =
    useState<DemoStatePreview>("live");
  const [demoInvites, setDemoInvites] =
    useState<AdminInviteRow[]>(INITIAL_DEMO_INVITES);
  const [demoQueue, setDemoQueue] =
    useState<Record<QueueSource, QueueItemRow[]>>(INITIAL_DEMO_QUEUE);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("demo") === "1") {
        window.sessionStorage.setItem(ADMIN_DEMO_KEY, "1");
        setDemoMode(true);
        setAdminInfo(DEMO_ADMIN_IDENTITY);
        setReady(true);
        return;
      }

      const savedToken = window.sessionStorage.getItem(ADMIN_TOKEN_KEY);
      const savedInfo = window.sessionStorage.getItem(ADMIN_INFO_KEY);
      if (savedToken) {
        setToken(savedToken);
        if (savedInfo) {
          try {
            setAdminInfo(JSON.parse(savedInfo) as AdminIdentity);
          } catch {
            setAdminInfo(null);
          }
        }
      } else if (window.sessionStorage.getItem(ADMIN_DEMO_KEY) === "1") {
        setDemoMode(true);
        setAdminInfo(DEMO_ADMIN_IDENTITY);
      }
    } catch {
      // ignore storage errors
    } finally {
      setReady(true);
    }
  }, []);

  const loginWithCode = useCallback(async (code: string) => {
    const res = await verifyAdminCode(code);
    if (!res.ok) {
      return { ok: false as const, reason: res.reason };
    }
    try {
      window.sessionStorage.removeItem(ADMIN_DEMO_KEY);
      window.sessionStorage.setItem(ADMIN_TOKEN_KEY, res.token);
      window.sessionStorage.setItem(ADMIN_INFO_KEY, JSON.stringify(res.admin));
    } catch {
      // ignore storage errors
    }
    setDemoMode(false);
    setDemoStatePreview("live");
    setToken(res.token);
    setAdminInfo(res.admin);
    return { ok: true as const };
  }, []);

  const enterDemo = useCallback(() => {
    try {
      window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      window.sessionStorage.removeItem(ADMIN_INFO_KEY);
      window.sessionStorage.setItem(ADMIN_DEMO_KEY, "1");
    } catch {
      // ignore storage errors
    }
    setToken(null);
    setDemoMode(true);
    setDemoStatePreview("live");
    setAdminInfo(DEMO_ADMIN_IDENTITY);
  }, []);

  const logout = useCallback(async () => {
    const currentToken = token;
    try {
      window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      window.sessionStorage.removeItem(ADMIN_INFO_KEY);
      window.sessionStorage.removeItem(ADMIN_DEMO_KEY);
    } catch {
      // ignore storage errors
    }
    setToken(null);
    setDemoMode(false);
    setDemoStatePreview("live");
    setAdminInfo(null);
    if (currentToken) {
      try {
        await endAdminSession(currentToken);
      } catch {
        // ignore network errors during logout cleanup
      }
    }
  }, [token]);

  const value = useMemo<AdminContextValue>(
    () => ({
      ready,
      token,
      demoMode,
      adminInfo,
      demoStatePreview,
      setDemoStatePreview,
      demoInvites,
      setDemoInvites,
      demoQueue,
      setDemoQueue,
      loginWithCode,
      enterDemo,
      logout,
    }),
    [
      ready,
      token,
      demoMode,
      adminInfo,
      demoStatePreview,
      demoInvites,
      demoQueue,
      loginWithCode,
      enterDemo,
      logout,
    ],
  );

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}

export function useAdmin() {
  const ctx = useContext(AdminContext);
  if (!ctx) {
    throw new Error("useAdmin harus dipanggil di dalam AdminProvider.");
  }
  return ctx;
}
