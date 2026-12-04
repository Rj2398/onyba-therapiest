"use client";
import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Base_image_url } from '@/src/config';
import { requestApi } from '@/src/utils/api';
import { timeFormat as formatSessionTime } from "@/src/utils/timeFormat";
import { formatDate as formatSessionDate } from "@/src/utils/dateFormat";

// const formatSessionDate = (dateStr?: string) => {
//   if (!dateStr) return 'Apr 26, 2026';
//   try {
//     const d = new Date(dateStr);
//     if (isNaN(d.getTime())) return dateStr;
//     return d.toLocaleDateString('en-US', {
//       month: 'short',
//       day: '2-digit',
//       year: 'numeric',
//     });
//   } catch {
//     return dateStr;
//   }
// };

// const formatSessionTime = (timeStr?: string) => {
//   if (!timeStr) return '2:00 PM';
//   try {
//     const parts = timeStr.split(':');
//     if (parts.length >= 2) {
//       let hours = parseInt(parts[0], 10);
//       const minutes = parts[1];
//       if (isNaN(hours)) return timeStr;
//       const ampm = hours >= 12 ? 'PM' : 'AM';
//       hours = hours % 12;
//       hours = hours ? hours : 12;
//       return `${hours}:${minutes} ${ampm}`;
//     }
//     return timeStr;
//   } catch {
//     return timeStr;
//   }
// };

const formatSessionType = (mode?: string, serviceName?: string) => {
  const raw = mode || serviceName;
  if (!raw) return 'In-Person';
  const normalized = raw.toLowerCase().trim();
  if (normalized === 'in_person' || normalized === 'in-person') return 'In-Person';
  if (normalized === 'online') return 'Online';
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
};

export interface CancelSessionPopupProps {
  sessionId?: string | number | null;
  sessionData?: any;
  onSuccess?: () => void;
}

const CancelSessionPopup: React.FC<CancelSessionPopupProps> = ({
  sessionId,
  sessionData,
  onSuccess,
}) => {
  const [cancelReason, setCancelReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fetchedSessionData, setFetchedSessionData] = useState<any>(null);

  const effectiveSessionId =
    sessionId ||
    sessionData?.id ||
    sessionData?.therapy_session_id ||
    sessionData?.therapist_session_id ||
    sessionData?.session_id ||
    sessionData?.patient_id;

  useEffect(() => {
    if (sessionData || !effectiveSessionId) return;
    let isMounted = true;
    const loadSessionDetails = async () => {
      try {
        const res = await requestApi({
          endpoint: `get-session-details/${effectiveSessionId}`,
          method: 'POST',
        });
        if (isMounted && res?.success && res?.data) {
          setFetchedSessionData(res.data);
        }
      } catch (err) {
        console.error('Error fetching session details in CancelSessionPopup:', err);
      }
    };
    loadSessionDetails();
    return () => {
      isMounted = false;
    };
  }, [sessionData, effectiveSessionId]);

  const resolvedSessionData = sessionData || fetchedSessionData;

  const handleConfirmCancel = async () => {
    if (!effectiveSessionId) {
      toast.error("Session ID is missing.");
      return;
    }
    if (!cancelReason.trim()) {
      toast.error('Please enter a cancellation reason.');
      return;
    }
    setIsSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('cancel_reason', cancelReason.trim());

      const res = await requestApi({
        endpoint: `cancel-session/${effectiveSessionId}`,
        method: 'POST',
        data: formData,
        isFormData: true,
      });

      if (res && (res.success || res.code === 200 || res.status)) {
        toast.success('Session cancelled successfully.');
        setCancelReason('');
        if (onSuccess) onSuccess();
      } else {
        toast.error(res?.message || 'Failed to cancel session');
      }
    } catch (err: any) {
      console.error('Error cancelling session:', err);
      toast.error(err?.response?.data?.message || err?.message || 'Error cancelling session');
    } finally {
      setIsSubmitting(false);
    }
  };

  const avatarSrc = resolvedSessionData?.profile_image
    ? resolvedSessionData.profile_image.startsWith('http')
      ? resolvedSessionData.profile_image
      : `${Base_image_url}${resolvedSessionData.profile_image}`
    : 'images/user-sesion-profile.svg';

  const patientName = resolvedSessionData?.name || 'John Doe';
  const patientAge =
    resolvedSessionData?.age !== undefined &&
      resolvedSessionData?.age !== null &&
      resolvedSessionData?.age !== ''
      ? `${resolvedSessionData.age} yrs`
      : '18 yrs';
  const formattedDate = formatSessionDate(resolvedSessionData?.session_date);
  const formattedTime = formatSessionTime(resolvedSessionData?.session_start_time);
  const formattedSessionType = formatSessionType(
    resolvedSessionData?.session_mode,
    resolvedSessionData?.service_name
  );

  return (
    <>
      <div className="modal fade" id="cancelSessionModal" tabIndex={-1} aria-hidden="true">
        <div className="modal-dialog modal-dialog-centered onyba-cancel-dialog">
          <div className="modal-content onyba-cancel-content">

            <button type="button" className="onyba-cancel-close-cross" data-bs-dismiss="modal" aria-label="Close">
              <img src="images/close-btn-popup.svg" alt="&times;" />
            </button>

            <div className="modal-body onyba-cancel-body">

              <div className="onyba-cancel-icon-circle">
                <img src="images/cross-session-icon.svg" alt="&times;" />
              </div>

              <h5 className="onyba-cancel-title">Cancel Session?</h5>

              <p className="onyba-cancel-desc">
                Are you sure you want to cancel this session?<br />
                The patient will be notified and any applicable policies will apply.
              </p>

              <div className="onyba-cancel-patient-chip">
                <div className="onyba-cancel-meta-profile">
                  <img
                    src={avatarSrc}
                    alt={patientName}
                    className="onyba-cancel-avatar"
                    onError={(e) => {
                      e.currentTarget.src = 'images/user-sesion-profile.svg';
                    }}
                  />
                  <div className="onyba-cancel-profile-text">
                    <h6>{patientName}</h6>
                    <span>{patientAge}</span>
                  </div>
                </div>

                <div className="onyba-cancel-meta-item">
                  <span className="onyba-cancel-meta-icon"><img src="images/session-date-time.svg" alt="" /></span>
                  <div className="onyba-cancel-meta-text">
                    <strong>Date & Time</strong>
                    <span>{formattedDate}</span>
                    <span>{formattedTime}</span>
                  </div>
                </div>

                <div className="onyba-cancel-meta-item">
                  <span className="onyba-cancel-meta-icon"><img src="images/session-type.svg" alt="" /></span>
                  <div className="onyba-cancel-meta-text">
                    <strong>Session Type</strong>
                    <span className="onyba-cancel-type-badge">{formattedSessionType}</span>
                  </div>
                </div>
              </div>

              <div className="onyba-cancel-input-block">
                <label className="onyba-cancel-label">Reason for cancellation</label>
                <textarea
                  className="onyba-cancel-textarea"
                  placeholder="Share the reason for cancellation..."
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
              </div>

              <div className="onyba-cancel-notice-banner">
                <span className="onyba-cancel-notice-icon"><img src="images/note-icon.svg" alt="" /></span>
                <p>
                  This session will be marked as cancelled.
                  The patient may be eligible for a refund based on our cancellation policy.
                </p>
              </div>

              <div className="onyba-cancel-actions-row">
                <button type="button" className="onyba-cancel-btn-keep" data-bs-dismiss="modal">Keep Session</button>
                <button
                  type="button"
                  className="onyba-cancel-btn-confirm"
                  data-bs-dismiss="modal"
                  onClick={handleConfirmCancel}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? "Cancelling..." : "Yes, Cancel Session"}
                </button>
              </div>

            </div>

          </div>
        </div>
      </div>
    </>
  );
};

export default CancelSessionPopup;
