"use client";

import { useEffect } from "react";

export function PWARegistrar() {
  useEffect(() => {
    // 能正常挂到这个组件，说明本次启动没有卡在 chunk 错误上；
    // 清掉自动修复的一次性标记，下次部署再出问题还能自动修。
    try {
      sessionStorage.removeItem("float:chunk-auto-repair");
    } catch {
      // 隐私模式可能禁用 sessionStorage，忽略。
    }
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    let cancelled = false;
    const register = () => {
      if (cancelled) return;
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).then((registration) => {
        // 每次回到前台都问一次有没有新版本；新 SW 的 activate 会清掉旧缓存。
        // 不自动刷新页面，避免打断正在生成的回复。
        const check = () => {
          if (document.visibilityState === "visible") void registration.update().catch(() => {});
        };
        document.addEventListener("visibilitychange", check);
      }).catch((error) => {
        console.warn("[PWA] Service worker registration failed:", error);
      });
    };

    if (document.readyState === "complete") {
      register();
      return () => {
        cancelled = true;
      };
    }

    window.addEventListener("load", register, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener("load", register);
    };
  }, []);

  return null;
}
