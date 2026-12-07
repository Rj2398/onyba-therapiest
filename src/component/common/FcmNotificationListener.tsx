"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/src/app/UserProvider";
import {
  requestFcmToken,
  subscribeToForegroundMessages,
} from "@/src/utils/firebaseConfig";
import { resolveNotificationRoute } from "@/src/component/common/NotificationDropdown";

export default function FcmNotificationListener() {
  const { isAuthenticated } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const pathnameRef = useRef(pathname);
  const routerRef = useRef(router);

  useEffect(() => {
    pathnameRef.current = pathname;
    routerRef.current = router;
  }, [pathname, router]);

  useEffect(() => {
    if (!isAuthenticated) return;

    let unsubscribe: (() => void) | null = null;
    let isMounted = true;

    const setupPushNotifications = async () => {
      const token = await requestFcmToken();
      console.log("🔔 [FCM] Setup status:", {
        permission: typeof Notification !== "undefined" ? Notification.permission : "unsupported",
        hasToken: Boolean(token),
        token,
      });
      if (!isMounted) return;

      // Foreground message handler (attach even if token fetch returned null)
      unsubscribe = await subscribeToForegroundMessages((payload) => {
        console.log("📩 [FCM] Foreground payload received:", payload);
        const incomingChatId = payload.data?.chatId;
        const targetUrl = resolveNotificationRoute({
          url: payload.data?.url,
          action_url: payload.data?.action_url,
          type: payload.data?.type,
          code: payload.data?.code,
          therapy_session_id: payload.data?.therapy_session_id,
          patient_id: payload.data?.patient_id,
        });

        // Check if user is already viewing the same chat room
        const currentChatId = new URLSearchParams(window.location.search).get(
          "chatId"
        );
        const isViewingSameChat =
          incomingChatId &&
          (currentChatId === incomingChatId ||
            pathnameRef.current.includes(incomingChatId));

        // Always refresh unread badge count
        window.dispatchEvent(new Event("unreadNotificationCountUpdated"));

        // Skip toast if user is already in the same chat screen
        if (isViewingSameChat) return;

        const title =
          payload.notification?.title ||
          payload.data?.title ||
          "New Notification";
        const body =
          payload.notification?.body || payload.data?.body || "";
        const icon = payload.data?.icon || "/images/onybalogo.png";
        const baseTag =
          incomingChatId || payload.data?.type || "onyba-notification";
        const tag = `${baseTag}_${Date.now()}`;

        // Show native browser/OS notification in foreground
        if (
          typeof window !== "undefined" &&
          "Notification" in window &&
          Notification.permission === "granted"
        ) {
          const notifOptions: NotificationOptions = {
            body,
            icon,
            tag,
            data: { ...(payload.data || {}), url: targetUrl },
          };

          try {
            const notification = new Notification(title, notifOptions);
            notification.onshow = () => {
              console.log("✅ [FCM] Native notification shown:", title);
            };
            notification.onerror = (err) => {
              console.error("❌ [FCM] Native notification error:", err);
            };
            notification.onclick = () => {
              window.focus();
              notification.close();
              if (targetUrl) routerRef.current.push(targetUrl);
            };
          } catch (notifErr) {
            console.warn(
              "new Notification failed, trying ServiceWorker showNotification:",
              notifErr
            );
            navigator.serviceWorker?.ready
              .then((registration) =>
                registration.showNotification(title, notifOptions)
              )
              .catch((swErr) => {
                console.error("SW showNotification failed:", swErr);
              });
          }
        }
      });
    };

    setupPushNotifications();

    return () => {
      isMounted = false;
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, [isAuthenticated]);

  return null;
}