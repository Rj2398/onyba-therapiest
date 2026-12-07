"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import toast from "react-hot-toast";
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
      if (!isMounted || !token) return;

      // Foreground message handler
      unsubscribe = await subscribeToForegroundMessages((payload) => {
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
          "New Message";
        const body =
          payload.notification?.body || payload.data?.body || "";

        // Show clickable in-app toast in foreground
        toast(
          (t) => (
            <div
              onClick={() => {
                toast.dismiss(t.id);
                if (targetUrl) routerRef.current.push(targetUrl);
              }}
              className="cursor-pointer"
            >
              <p className="font-semibold text-sm">{title}</p>
              {body && <p className="text-xs text-gray-600 line-clamp-2">{body}</p>}
            </div>
          ),
          { duration: 5000 }
        );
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