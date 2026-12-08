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
      console.log("🔔 [FCM] Token:", token);
      if (!isMounted) return;

      // Foreground message handler
      unsubscribe = await subscribeToForegroundMessages((payload) => {
        const incomingChatId = payload.data?.chatId;
        const targetUrl = resolveNotificationRoute({
          url: payload.data?.url || payload.fcmOptions?.link,
          action_url: payload.data?.action_url,
          type: payload.data?.type,
          code: payload.data?.code,
          therapy_session_id: payload.data?.therapy_session_id,
          patient_id: payload.data?.patient_id,
          target_id: payload.data?.target_id,
        });
        console.log("📩 [FCM Foreground] Data received:", {
          payload,
          notification: payload.notification,
          data: payload.data,
          resolvedTargetUrl: targetUrl,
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

        // Show native browser/OS right-side notification in foreground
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
            notification.onclick = () => {
              console.log("🖱️ [FCM Foreground] Clicked -> navigating to:", targetUrl);
              window.focus();
              notification.close();
              if (targetUrl) routerRef.current.push(targetUrl);
            };
          } catch {
            navigator.serviceWorker?.ready
              .then((registration) =>
                registration.showNotification(title, notifOptions)
              )
              .catch(() => {});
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