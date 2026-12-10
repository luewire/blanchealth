"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function SessionRedirect() {
  const router = useRouter();

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("landing") === "1") return;
      const savedAuth = window.localStorage.getItem("blanchealth_auth_id");
      if (savedAuth) {
        router.replace("/app");
      }
    } catch {
      // ignore storage access issues
    }
  }, [router]);

  return null;
}
