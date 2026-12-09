"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { requestApi } from "@/src/utils/api";
import toast from "react-hot-toast";

export interface TherapistNotification {
  id: number;
  patient_id: number | null;
  therapist_id: number;
  therapy_session_id: number | null;
  type: string;
  code?: string;
  title: string;
  message: string;
  is_read: number | boolean;
  created_at: string;
  updated_at?: string;
  category?: string;
  time?: string;
  isRead?: boolean;
  url?: string;
  action_url?: string;
}

export const isNotificationUnread = (notification: TherapistNotification): boolean => {
  return (
    notification.is_read === 0 ||
    notification.is_read === false ||
    notification.isRead === false
  );
};

export interface NotificationPagination {
  current_page: number;
  per_page: number;
  total: number;
  last_page: number;
}

export const formatTimeAgo = (dateStr?: string): string => {
  if (!dateStr) return "";
  try {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return dateStr;
    const now = new Date();
    const diffInSeconds = Math.max(
      0,
      Math.floor((now.getTime() - date.getTime()) / 1000)
    );

    if (diffInSeconds < 60) return "Just now";
    const diffInMinutes = Math.floor(diffInSeconds / 60);
    if (diffInMinutes < 60) return `${diffInMinutes}m ago`;
    const diffInHours = Math.floor(diffInMinutes / 60);
    if (diffInHours < 24) return `${diffInHours}h ago`;
    const diffInDays = Math.floor(diffInHours / 24);
    if (diffInDays === 1) return "1d ago";
    if (diffInDays < 7) return `${diffInDays}d ago`;
    const diffInWeeks = Math.floor(diffInDays / 7);
    if (diffInWeeks < 4) return `${diffInWeeks}w ago`;
    return date.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  } catch {
    return dateStr;
  }
};

export const formatNotificationType = (type?: string): string => {
  if (!type) return "Appointments";
  const normalized = type.toLowerCase().trim();

  const mapping: Record<string, string> = {
    // Account & Profile (T-01 .. T-07)
    profile_submitted: "Account & Profile",
    profile_approved: "Account & Profile",
    profile_rejected: "Account & Profile",
    certification_verified: "Account & Profile",
    certification_declined: "Account & Profile",
    certification_review: "Account & Profile",
    availability_updated: "Account & Profile",
    services_updated: "Account & Profile",

    // Appointments (T-08 .. T-24)
    paid_session_booked: "Appointments",
    pre_session_incomplete: "Appointments",
    pre_session_updated: "Appointments",
    session_booked: "Appointments",
    appointment_scheduled: "Appointments",
    slot_reserved: "Appointments",
    reservation_confirmed: "Appointments",
    reservation_cancelled: "Appointments",
    reservation_payment_failed: "Appointments",
    appointment_added: "Appointments",
    appointment_rescheduled: "Appointments",
    appointment_cancelled: "Appointments",
    daily_agenda: "Appointments",
    session_reminder: "Appointments",
    session_starting_soon: "Appointments",
    patient_waiting: "Appointments",
    document_uploaded: "Appointments",
    agenda_comment: "Appointments",

    // Sessions & Notes (T-25 .. T-33)
    ai_summary_ready: "Sessions & Notes",
    ai_summary_failed: "Sessions & Notes",
    notes_due: "Sessions & Notes",
    notes_overdue: "Sessions & Notes",
    overdue: "Sessions & Notes",
    parental_consent_required: "Sessions & Notes",
    consent_received: "Sessions & Notes",
    consent_pending: "Sessions & Notes",
    patient_feedback: "Sessions & Notes",
    task_completed: "Sessions & Notes",

    // Patients & Clients (T-34 .. T-38)
    patient_assigned: "Patients & Clients",
    patient_reassigned: "Patients & Clients",
    client_patient_assigned: "Patients & Clients",
    patient_converted: "Patients & Clients",
    outstanding_balance: "Patients & Clients",

    // Payments & Earnings (T-39 .. T-48)
    billing: "Payments & Earnings",
    paid_invoice: "Payments & Earnings",
    invoice_paid: "Payments & Earnings",
    invoice_overdue: "Payments & Earnings",
    payment_received: "Payments & Earnings",
    payment_partial: "Payments & Earnings",
    addon_payment_received: "Payments & Earnings",
    payment_failed: "Payments & Earnings",
    refund_issued: "Payments & Earnings",
    monthly_invoice_reminder: "Payments & Earnings",
    invoice_submitted: "Payments & Earnings",
    payout_released: "Payments & Earnings",
    payout_failed: "Payments & Earnings",
    bonus_awarded: "Payments & Earnings",

    general: "General",
  };

  if (mapping[normalized]) {
    return mapping[normalized];
  }

  return type
    .replace(/[_-]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
};

export const resolveNotificationRoute = (notification: {
  url?: string;
  action_url?: string;
  type?: string;
  code?: string;
  therapy_session_id?: string | number | null;
  patient_id?: string | number | null;
  target_id?: string | number | null;
}): string | null => {
  const directUrl = notification.url || notification.action_url;
  if (directUrl) return directUrl;

  const type = (notification.type || notification.code || "")
    .toLowerCase()
    .trim();

  const isPatientType =
    type === "patient_assigned" ||
    type === "patient_reassigned" ||
    type === "patient_converted" ||
    type === "outstanding_balance";

  const isSessionType =
    type === "patient_waiting" ||
    type === "session_starting_soon" ||
    type === "paid_session_booked" ||
    type === "session_booked" ||
    type === "appointment_scheduled" ||
    type === "appointment_added" ||
    type === "appointment_rescheduled" ||
    type === "reservation_confirmed" ||
    type === "reservation_payment_failed" ||
    type === "session_reminder" ||
    type === "pre_session_incomplete" ||
    type === "pre_session_updated" ||
    type === "document_uploaded" ||
    type === "agenda_comment" ||
    type === "ai_summary_ready" ||
    type === "ai_summary_failed" ||
    type === "notes_due" ||
    type === "notes_overdue" ||
    type === "overdue" ||
    type === "parental_consent_required" ||
    type === "consent_received" ||
    type === "consent_pending" ||
    type === "patient_feedback" ||
    type === "task_completed" ||
    type === "payment_partial" ||
    type === "addon_payment_received" ||
    type === "payment_failed";

  const sessionId =
    notification.therapy_session_id ||
    (isSessionType ? notification.target_id : null);
  const patientId =
    notification.patient_id || (isPatientType ? notification.target_id : null);

  // Live video session triggers
  if (
    (type === "patient_waiting" || type === "session_starting_soon") &&
    sessionId
  ) {
    return `/final-back-to-agenda?therapy_session_id=${sessionId}`;
  }

  // Account & Profile routes
  if (type === "profile_approved") return "/dashboard";
  if (type === "profile_submitted" || type === "profile_rejected") {
    return "/profile";
  }
  if (type.startsWith("certification") || type === "availability_updated") {
    return "/personal-profile";
  }

  // Earnings & Payments routes
  if (
    type === "billing" ||
    type === "paid_invoice" ||
    type === "invoice_paid" ||
    type === "invoice_overdue" ||
    type === "payment_received" ||
    type === "refund_issued" ||
    type === "monthly_invoice_reminder" ||
    type === "invoice_submitted" ||
    type === "payout_released" ||
    type === "payout_failed" ||
    type === "bonus_awarded"
  ) {
    return "/earning";
  }

  // Client / Patient routes
  if (type === "client_patient_assigned") {
    return "/clinic-patients";
  }
  if (isPatientType) {
    return patientId ? `/patient-profile?id=${patientId}` : "/patient";
  }

  if (sessionId) {
    return `/final-back-to-agenda?session_id=${sessionId}`;
  }

  if (patientId) {
    return `/patient-profile?id=${patientId}`;
  }

  // Agenda fallback
  if (
    type === "slot_reserved" ||
    type === "reservation_cancelled" ||
    type === "appointment_cancelled" ||
    type === "daily_agenda" ||
    type === "services_updated"
  ) {
    return "/agenda";
  }

  return null;
};

const NotificationDropdown: React.FC = () => {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"All" | "Unread">("All");
  const [notifications, setNotifications] = useState<TherapistNotification[]>([]);
  const [apiUnreadCount, setApiUnreadCount] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [markingReadIds, setMarkingReadIds] = useState<number[]>([]);
  const [pagination, setPagination] = useState<NotificationPagination>({
    current_page: 1,
    per_page: 10,
    total: 0,
    last_page: 1,
  });

  const wrapperRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Fetch notifications
  const fetchNotifications = useCallback(
    async (page = 1, append = false) => {
      try {
        if (page === 1 && !append) {
          setIsLoading(true);
        } else {
          setIsLoadingMore(true);
        }

        const formData = new FormData();
        formData.append("page", String(page));
        formData.append("limit", "10");

        const response = await requestApi({
          endpoint: "get-therapist-notification",
          method: "POST",
          data: formData,
          isFormData: true,
        });

        if (response && response.success && response.data) {
          let list: TherapistNotification[] = [];
          if (Array.isArray(response.data.notifications)) {
            list = response.data.notifications;
          } else if (Array.isArray(response.data)) {
            list = response.data;
          }

          if (append) {
            setNotifications((prev) => {
              const existingIds = new Set(prev.map((n) => n.id));
              const uniqueNew = list.filter((n) => !existingIds.has(n.id));
              return [...prev, ...uniqueNew];
            });
          } else {
            setNotifications(list);
          }

          const pag = response.data.pagination;
          if (pag) {
            setPagination({
              current_page: Number(pag.current_page) || page,
              per_page: Number(pag.per_page) || 10,
              total: Number(pag.total) || list.length,
              last_page: Number(pag.last_page) || 1,
            });
          }
        }
      } catch (error) {
        console.error("Error fetching therapist notifications:", error);
      } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    },
    []
  );

  const fetchUnreadCount = useCallback(async () => {
    try {
      const response = await requestApi({
        endpoint: "unread-notification-count",
        method: "POST",
      });
      if (response && response.success && response.data) {
        const count = Number(response.data.unread_count);
        if (!isNaN(count)) {
          setApiUnreadCount(count);
        }
      }
    } catch (e) {
      console.error("Error fetching unread notification count in dropdown:", e);
    }
  }, []);

  // Listen to unread count updates
  useEffect(() => {
    const handleUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<number>;
      if (typeof customEvent?.detail === "number") {
        setApiUnreadCount(customEvent.detail);
      }
    };
    window.addEventListener("unreadNotificationCountUpdated", handleUpdate);
    return () => {
      window.removeEventListener("unreadNotificationCountUpdated", handleUpdate);
    };
  }, []);

  // Fetch on mount
  useEffect(() => {
    fetchNotifications(1, false);
    fetchUnreadCount();
  }, [fetchNotifications, fetchUnreadCount]);

  // Refresh when opening dropdown
  const handleToggle = () => {
    const nextState = !isOpen;
    setIsOpen(nextState);
    if (nextState) {
      fetchNotifications(1, false);
      fetchUnreadCount();
    }
  };

  // Mark single notification as read
  const handleMarkAsRead = async (
    notificationId: number,
    e?: React.MouseEvent
  ) => {
    if (e) {
      e.stopPropagation();
    }

    if (markingReadIds.includes(notificationId)) return;

    setMarkingReadIds((prev) => [...prev, notificationId]);

    // Optimistically update
    setNotifications((prev) =>
      prev.map((item) =>
        item.id === notificationId ? { ...item, is_read: 1 } : item
      )
    );
    setApiUnreadCount((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));

    try {
      const formData = new FormData();
      formData.append("notification_id", String(notificationId));

      const response = await requestApi({
        endpoint: "mark-notification-as-read",
        method: "POST",
        data: formData,
        isFormData: true,
      });

      if (response && response.success) {
        toast.success(response.message || "Notification marked as read");
      } else {
        toast.error(response?.message || "Failed to mark as read");
        // Revert
        setNotifications((prev) =>
          prev.map((item) =>
            item.id === notificationId ? { ...item, is_read: 0 } : item
          )
        );
      }
    } catch (error: unknown) {
      console.error("Error marking notification as read:", error);
      const err = error as { response?: { data?: { message?: string } } };
      toast.error(
        err?.response?.data?.message || "Failed to mark notification as read"
      );
      // Revert
      setNotifications((prev) =>
        prev.map((item) =>
          item.id === notificationId ? { ...item, is_read: 0 } : item
        )
      );
    } finally {
      setMarkingReadIds((prev) => prev.filter((id) => id !== notificationId));
    }
  };

  // Handle clicking on notification card
  const handleNotificationClick = (notification: TherapistNotification) => {
    const isUnread = isNotificationUnread(notification);

    if (isUnread) {
      handleMarkAsRead(notification.id);
    }

    const targetRoute = resolveNotificationRoute(notification);
    if (targetRoute) {
      setIsOpen(false);
      router.push(targetRoute);
    }
  };

  const handleLoadMore = () => {
    if (pagination.current_page < pagination.last_page && !isLoadingMore) {
      fetchNotifications(pagination.current_page + 1, true);
    }
  };

  // Unread count
  const unreadCount =
    apiUnreadCount !== null
      ? apiUnreadCount
      : notifications.filter((item) => isNotificationUnread(item)).length;

  // Filtered notifications
  const filteredNotifications =
    activeTab === "All"
      ? notifications
      : notifications.filter((item) => isNotificationUnread(item));

  return (
    <div className="gl-notification-wrapper" ref={wrapperRef}>
      <button
        type="button"
        className="gl-action-item gl-notification-trigger"
        id="glNotificationTrigger"
        onClick={handleToggle}
        aria-label="Notifications"
      >
        <img
          src="/images/notification-icon.svg"
          alt="Notifications"
          className="gl-header-icon"
        />
        {unreadCount > 0 && (
          <span className="gl-noti-badge">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      <div
        className={`gl-notification-panel ${isOpen ? "show" : ""}`}
        id="glNotificationPanel"
      >
        <div className="gl-noti-header">
          <h3>Notifications</h3>
        </div>

        <div
          className="gl-noti-filters"
          style={{ position: "relative", zIndex: 10 }}
        >
          <button
            type="button"
            className={
              activeTab === "All"
                ? "gl-filter-btn active"
                : "gl-filter-btn outline"
            }
            style={{
              cursor: "pointer",
              pointerEvents: "auto",
              position: "relative",
              zIndex: 11,
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setActiveTab("All");
            }}
            onClickCapture={(e) => {
              e.stopPropagation();
              setActiveTab("All");
            }}
            onPointerDownCapture={(e) => {
              e.stopPropagation();
              setActiveTab("All");
            }}
          >
            All
          </button>
          <button
            type="button"
            className={
              activeTab === "Unread"
                ? "gl-filter-btn active"
                : "gl-filter-btn outline"
            }
            style={{
              cursor: "pointer",
              pointerEvents: "auto",
              position: "relative",
              zIndex: 11,
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setActiveTab("Unread");
            }}
            onClickCapture={(e) => {
              e.stopPropagation();
              setActiveTab("Unread");
            }}
            onPointerDownCapture={(e) => {
              e.stopPropagation();
              setActiveTab("Unread");
            }}
          >
            Unread ({unreadCount})
          </button>
        </div>

        <div className="gl-noti-list">
          {isLoading && notifications.length === 0 ? (
            <div
              style={{
                textAlign: "center",
                padding: "36px 15px",
                color: "#64748b",
              }}
            >
              <div
                className="spinner-border spinner-border-sm text-secondary me-2"
                role="status"
                style={{ width: "1.2rem", height: "1.2rem", color: "#704f5a" }}
              />
              <span style={{ fontSize: "14px", fontWeight: 500 }}>
                Loading notifications...
              </span>
            </div>
          ) : filteredNotifications.length === 0 ? (
            <div
              style={{
                textAlign: "center",
                padding: "36px 15px",
                color: "#64748b",
              }}
            >
              <p
                style={{
                  margin: 0,
                  fontSize: "14px",
                  fontWeight: 500,
                  color: "#74505c",
                }}
              >
                {activeTab === "Unread"
                  ? "No unread notifications"
                  : "No notifications available"}
              </p>
            </div>
          ) : (
            <>
              {filteredNotifications.map((notification) => {
                const isUnread = isNotificationUnread(notification);
                const isMarking = markingReadIds.includes(notification.id);

                return (
                  <div
                    key={notification.id}
                    className={`gl-noti-item ${isUnread ? "unread" : ""}`}
                    style={{
                      cursor:
                        notification.therapy_session_id ||
                        notification.patient_id
                          ? "pointer"
                          : "default",
                      opacity: isUnread ? 1 : 0.85,
                      transition: "all 0.2s ease",
                    }}
                    onClick={() => handleNotificationClick(notification)}
                  >
                    <div
                      className="gl-noti-content"
                      style={{ flex: 1, paddingRight: "10px" }}
                    >
                      <p className="gl-noti-title">
                        {notification.title}
                        {isUnread && <span className="gl-dot"></span>}
                      </p>

                      {notification.message && (
                        <p
                          className="gl-noti-desc"
                          style={{
                            fontSize: "13px",
                            color: "#64748b",
                            margin: "2px 0 6px 0",
                            lineHeight: "1.35",
                            wordBreak: "break-word",
                          }}
                        >
                          {notification.message}
                        </p>
                      )}

                      <span className="gl-noti-meta">
                        {notification.category ||
                          formatNotificationType(notification.type)}{" "}
                        •{" "}
                        {notification.time ||
                          formatTimeAgo(notification.created_at)}
                      </span>
                    </div>

                    {isUnread && (
                      <button
                        type="button"
                        className="gl-mark-read"
                        disabled={isMarking}
                        onClick={(e) => handleMarkAsRead(notification.id, e)}
                        onClickCapture={(e) => e.stopPropagation()}
                        style={{
                          whiteSpace: "nowrap",
                          flexShrink: 0,
                          opacity: isMarking ? 0.6 : 1,
                          cursor: isMarking ? "not-allowed" : "pointer",
                          pointerEvents: "auto",
                          position: "relative",
                          zIndex: 5,
                        }}
                      >
                        {isMarking ? "Marking..." : "Mark as read"}
                      </button>
                    )}
                  </div>
                );
              })}

              {pagination.current_page < pagination.last_page &&
                activeTab === "All" && (
                  <div style={{ textAlign: "center", padding: "10px 0" }}>
                    <button
                      type="button"
                      onClick={handleLoadMore}
                      disabled={isLoadingMore}
                      style={{
                        background: "transparent",
                        border: "1px solid #74505c66",
                        borderRadius: "20px",
                        padding: "6px 20px",
                        fontSize: "13px",
                        color: "#4c2834",
                        cursor: isLoadingMore ? "not-allowed" : "pointer",
                        fontWeight: 500,
                        transition: "all 0.2s",
                      }}
                    >
                      {isLoadingMore ? "Loading more..." : "Load More"}
                    </button>
                  </div>
                )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default NotificationDropdown;
