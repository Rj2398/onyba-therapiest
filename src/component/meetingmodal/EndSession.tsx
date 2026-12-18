
"use client";
// SHIVM NEW CHANGE START
import React, { useEffect, useRef, useState } from 'react';
import CompleteSession from './CompleteSession';
import { usePathname, useSearchParams, useRouter } from 'next/navigation';
import { requestApi } from '@/src/utils/api';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/src/utils/firebaseConfig';
import toast from 'react-hot-toast';
// SHIVM NEW CHANGE END

export interface EndSessionProps {
  sessionId?: string | number;
  modalId?: string;
  audioBlob?: Blob | null;
  transcript?: string;
  getRecordingData?: () => Promise<{ blob: Blob; transcript: string }>;
  onConfirmEnd?: (sessionId?: string | number) => void;
  onCancel?: () => void;
  onContinue?: () => void;
  onSkipAiSummary?: () => void;
  onAddNotesNow?: () => void;
  onDoLater?: () => void;
}

const EndSession: React.FC<EndSessionProps> = ({
  sessionId,
  modalId = "endSessionModal",
  audioBlob,
  transcript,
  getRecordingData,
  onConfirmEnd,
  onCancel,
  onContinue,
  onSkipAiSummary,
  onAddNotesNow,
  onDoLater,
}) => {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // SHIVM NEW CHANGE START
  const isSubmittingRef = useRef(false);
  const hasCalledTherapistEndCallRef = useRef(false);
  const hasCalledRefreshTokenRef = useRef(false);
  const hasCalledSessionEndRef = useRef(false);
  const isVideoConferencePage =
    Boolean(pathname?.includes("/video-confrenece")) ||
    modalId === "videoEndSessionModal";
  const isBackToCalendarPage = Boolean(pathname?.includes("/back-to-calendar"));
  // SHIVM NEW CHANGE END

  const effectiveSessionId =
    sessionId ||
    searchParams.get("therapy_session_id") ||
    searchParams.get("session_id") ||
    searchParams.get("id");

  // SHIVM NEW CHANGE START
  useEffect(() => {
    hasCalledTherapistEndCallRef.current = false;
    hasCalledRefreshTokenRef.current = false;
    hasCalledSessionEndRef.current = false;
  }, [effectiveSessionId]);

  const isApiFailureResponse = (response: unknown) => {
    const res = response as {
      success?: boolean | number | string;
      status?: boolean | number | string;
      error?: unknown;
    } | null;
    return (
      res?.success === false ||
      res?.success === 0 ||
      res?.success === "false" ||
      res?.status === false ||
      res?.status === 0 ||
      res?.status === "0" ||
      ["false", "error", "failed"].includes(
        String(res?.status ?? "").toLowerCase().trim()
      ) ||
      Boolean(res?.error)
    );
  };
  // SHIVM NEW CHANGE END

  const handleConfirmEndSession = async () => {
    // SHIVM NEW CHANGE START
    if (isSubmitting || isSubmittingRef.current) return;
    if (!effectiveSessionId) {
      toast.error("Could not end the session because its ID is missing.");
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const backToCalendarEndHandler =
        typeof window !== "undefined"
          ? (window as any).__onybaBackToCalendarEndSession
          : undefined;

      if (backToCalendarEndHandler) {
        await backToCalendarEndHandler();
        return;
      }

      const payload = {
        therapy_session_id: String(effectiveSessionId),
      };

      const videoEndSessionCleanup =
        typeof window !== "undefined"
          ? (
              window as unknown as {
                __onybaVideoEndSessionCleanup?: () => Promise<void>;
              }
            ).__onybaVideoEndSessionCleanup
          : undefined;

      if (videoEndSessionCleanup) {
        await videoEndSessionCleanup();

        const [endCallResponse] = await Promise.all([
          !hasCalledTherapistEndCallRef.current
            ? requestApi({
                endpoint: "therapist-end-call",
                method: "POST",
                data: payload,
                isFormData: false,
              }).then((res) => {
                if (isApiFailureResponse(res)) {
                  throw new Error(res?.message || "Failed to end the call.");
                }
                hasCalledTherapistEndCallRef.current = true;
                return res;
              })
            : Promise.resolve(null),
          !hasCalledRefreshTokenRef.current
            ? requestApi({
                endpoint: "therapist-refresh-token",
                method: "POST",
                data: payload,
                isFormData: false,
              })
                .then((res) => {
                  hasCalledRefreshTokenRef.current = true;
                  return res;
                })
                .catch((refreshErr) => {
                  console.warn("therapist-refresh-token error:", refreshErr);
                  return null;
                })
            : Promise.resolve(null),
        ]);

        const sessionEndResponse = !hasCalledSessionEndRef.current
          ? await requestApi({
              endpoint: "session-end",
              method: "POST",
              data: payload,
              isFormData: false,
            }).then((res) => {
              if (isApiFailureResponse(res)) {
                throw new Error(res?.message || "Failed to end the session.");
              }
              hasCalledSessionEndRef.current = true;
              return res;
            })
          : null;

        console.log("therapist-end-call API response:", endCallResponse);
        console.log("session-end API response:", sessionEndResponse);
      } else {
        // 1. Update Firebase call status to "ended"
        try {
          const callDocRef = doc(
            db,
            "video_session_calls",
            String(effectiveSessionId)
          );
          await setDoc(
            callDocRef,
            {
              status: "ended",
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        } catch (firebaseErr) {
          console.error("Firebase update ended error:", firebaseErr);
        }

        // 2. Call session-end API
        const res = await requestApi({
          endpoint: "session-end",
          method: "POST",
          data: payload,
          isFormData: false,
        });
        console.log("session-end API response:", res);
        if (isApiFailureResponse(res)) {
          throw new Error(res?.message || "Failed to end the session.");
        }
      }

      const alreadyEndedByCall =
        typeof window !== "undefined" &&
        Boolean((window as any).__onybaCallAlreadyEnded);

      if (alreadyEndedByCall || videoEndSessionCleanup) {
        try {
          sessionStorage.removeItem("start_session_data");
          localStorage.removeItem("start_session_data");
          localStorage.removeItem(`call_joined_${effectiveSessionId}`);
          window.dispatchEvent(
            new CustomEvent("callJoinedUpdated", { detail: null })
          );
        } catch (e) { }

        // Close EndSession modals cleanly before opening CompleteSession (#sessionCompletedModal)
        if (typeof document !== "undefined") {
          [modalId, "endSessionModal", "videoEndSessionModal"].forEach((id) => {
            const modalEl = document.getElementById(id);
            if (modalEl) {
              const bsModal = (
                window as unknown as {
                  bootstrap?: {
                    Modal?: {
                      getInstance?: (el: HTMLElement) => { dispose?: () => void } | null;
                    };
                  };
                }
              )?.bootstrap?.Modal?.getInstance?.(modalEl);
              if (bsModal?.dispose) {
                bsModal.dispose();
              }
              modalEl.classList.remove("show");
              modalEl.style.display = "none";
              modalEl.setAttribute("aria-hidden", "true");
            }
          });
          document.body.classList.remove("modal-open");
          document.body.style.removeProperty("overflow");
          document.body.style.removeProperty("padding-right");
          document.querySelectorAll(".modal-backdrop").forEach((el) => el.remove());

          const bootstrapModal = (
            window as unknown as {
              bootstrap?: {
                Modal?: {
                  getOrCreateInstance?: (el: HTMLElement) => { show?: () => void };
                };
              };
            }
          )?.bootstrap?.Modal;
          const completedModalEl =
            document.getElementById("sessionCompletedModal") ||
            document.getElementById("aiSummaryModal");

          if (completedModalEl && bootstrapModal?.getOrCreateInstance) {
            bootstrapModal.getOrCreateInstance(completedModalEl).show?.();
          } else if (completedModalEl) {
            completedModalEl.classList.add("show");
            completedModalEl.style.display = "block";
            completedModalEl.removeAttribute("aria-hidden");
          } else {
            router.replace("/dashboard");
          }
        }
        return;
      }

      if (onConfirmEnd) {
        onConfirmEnd(effectiveSessionId || undefined);
      }
    } catch (err: any) {
      console.error("Error calling session-end API:", err);
      toast.error(
        err?.response?.data?.message ||
          err?.message ||
          "Could not end the session. Please try again."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
    // SHIVM NEW CHANGE END
  };

  return (
    <>
      <div className="modal fade" id={modalId} tabIndex={-1} aria-hidden="true">
        <div className="modal-dialog modal-dialog-centered onyba-end-dialog">
          <div className="modal-content onyba-end-content">

            <button type="button" className="onyba-end-close-cross" data-bs-dismiss="modal" aria-label="Close">
              <img src="images/close-btn-popup.svg" alt="&times;" />
            </button>

            <div className="modal-body onyba-end-body">

              <div className="onyba-end-icon-circle">
                <img src="images/call-cut.svg" alt="End Call" />
              </div>

              <h5 className="onyba-end-title">End Session?</h5>

              <p className="onyba-end-desc">
                Are you sure want to end this session?<br />
                The session recording will stop and you can proceed to add notes.
              </p>

              <div className="onyba-end-info-panel">

                <div className="onyba-end-log-row">
                  <span className="onyba-end-check-icon"><img src="images/check-icon-popup.svg" alt="" /></span>
                  <p>Audio/Video recording will be saved</p>
                </div>

                <div className="onyba-end-log-row">
                  <span className="onyba-end-check-icon"><img src="images/check-icon-popup.svg" alt="" /></span>
                  <p>AI summary will be generated shortly</p>
                </div>

                <div className="onyba-end-log-row">
                  <span className="onyba-end-check-icon"><img src="images/check-icon-popup.svg" alt="" /></span>
                  <p>You can add private & public notes after ending</p>
                </div>

              </div>

              <div className="onyba-end-actions-row">
                <button
                  type="button"
                  className="onyba-end-btn-cancel"
                  data-bs-dismiss="modal"
                  onClick={onCancel}
                >
                  Cancel
                </button>
                {/* SHIVM NEW CHANGE START */}
                <button
                  type="button"
                  data-bs-toggle={
                    !isVideoConferencePage && !isBackToCalendarPage
                      ? "modal"
                      : undefined
                  }
                  data-bs-target={
                    !isVideoConferencePage && !isBackToCalendarPage
                      ? "#aiSummaryModal"
                      : undefined
                  }
                  className="onyba-end-btn-confirm"
                  onClick={handleConfirmEndSession}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? "Ending..." : "End Session"}
                </button>
                {/* SHIVM NEW CHANGE END */}
              </div>

            </div>

          </div>
        </div>
      </div>

      {/* SHIVM NEW CHANGE START: Avoid duplicate CompleteSession/AI summary modal IDs when Header's EndSession is mounted */}
      {modalId !== "videoEndSessionModal" && (
        <CompleteSession
          sessionId={effectiveSessionId || undefined}
          onContinue={onContinue}
          onSkipAiSummary={onSkipAiSummary}
          onAddNotesNow={onAddNotesNow}
          onDoLater={onDoLater}
        />
      )}
      {/* SHIVM NEW CHANGE END */}
    </>
  );
};

export default EndSession;





// "use client";
// import React, { useState } from 'react';
// import CompleteSession from './CompleteSession';
// import { useSearchParams, useRouter } from 'next/navigation';
// import { requestApi } from '@/src/utils/api';
// import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
// import { db } from '@/src/utils/firebaseConfig';
// import toast from 'react-hot-toast';

// export interface EndSessionProps {
//   sessionId?: string | number;
//   modalId?: string;
//   audioBlob?: Blob | null;
//   transcript?: string;
//   getRecordingData?: () => Promise<{ blob: Blob; transcript: string }>;
//   onConfirmEnd?: (sessionId?: string | number) => void;
//   onConfirmEndExternally?: (
//     sessionId?: string | number
//   ) => void | Promise<void>;
//   onCancel?: () => void;
//   onContinue?: () => void;
//   onSkipAiSummary?: () => void;
//   onAddNotesNow?: () => void;
//   onDoLater?: () => void;
// }

// const EndSession: React.FC<EndSessionProps> = ({
//   sessionId,
//   modalId = "endSessionModal",
//   audioBlob,
//   transcript,
//   getRecordingData,
//   onConfirmEnd,
//   onConfirmEndExternally,
//   onCancel,
//   onContinue,
//   onSkipAiSummary,
//   onAddNotesNow,
//   onDoLater,
// }) => {
//   const searchParams = useSearchParams();
//   const router = useRouter();
//   const [isSubmitting, setIsSubmitting] = useState(false);

//   const effectiveSessionId =
//     sessionId ||
//     searchParams.get("therapy_session_id") ||
//     searchParams.get("session_id") ||
//     searchParams.get("id");

//   const handleConfirmEndSession = async () => {
//     if (isSubmitting) return;
//     if (!effectiveSessionId) {
//       toast.error("Could not end the session because its ID is missing.");
//       return;
//     }

//     setIsSubmitting(true);
//     try {
//       if (onConfirmEndExternally) {
//         await onConfirmEndExternally(effectiveSessionId);
//         return;
//       }

//       const backToCalendarEndHandler =
//         typeof window !== "undefined"
//           ? (window as any).__onybaBackToCalendarEndSession
//           : undefined;

//       if (backToCalendarEndHandler) {
//         await backToCalendarEndHandler();
//         return;
//       }

//       const payload = {
//         therapy_session_id: String(effectiveSessionId),
//       };

//       const response = await requestApi({
//         endpoint: "session-end",
//         method: "POST",
//         data: payload,
//         isFormData: false,
//       });
//       console.log("session-end API response:", response);
//       if (
//         response?.success === false ||
//         response?.success === 0 ||
//         response?.success === "false" ||
//         response?.status === false ||
//         response?.status === 0 ||
//         response?.status === "0" ||
//         ["false", "error", "failed"].includes(
//           String(response?.status ?? "").toLowerCase().trim()
//         ) ||
//         response?.error
//       ) {
//         throw new Error(response?.message || "Failed to end the session.");
//       }

//       try {
//         const callDocRef = doc(
//           db,
//           "video_session_calls",
//           String(effectiveSessionId)
//         );
//         await setDoc(
//           callDocRef,
//           {
//             status: "ended",
//             updatedAt: serverTimestamp(),
//           },
//           { merge: true }
//         );
//       } catch (firebaseErr) {
//         console.error("Firebase update ended error:", firebaseErr);
//       }

//       const alreadyEndedByCall =
//         typeof window !== "undefined" &&
//         Boolean((window as any).__onybaCallAlreadyEnded);

//       if (alreadyEndedByCall) {
//         try {
//           sessionStorage.removeItem("start_session_data");
//           localStorage.removeItem(`call_joined_${effectiveSessionId}`);
//           window.dispatchEvent(
//             new CustomEvent("callJoinedUpdated", { detail: null })
//           );
//         } catch (storageError) {
//           console.warn("Could not clear ended session call data:", storageError);
//         }

//         if (typeof document !== "undefined") {
//           [modalId, "aiSummaryModal"].forEach((id) => {
//             const modalEl = document.getElementById(id);
//             if (modalEl) {
//               const bsModal = (window as any)?.bootstrap?.Modal?.getInstance?.(modalEl);
//               if (bsModal?.hide) {
//                 bsModal.hide();
//               }
//               modalEl.classList.remove("show");
//               modalEl.style.display = "none";
//               modalEl.setAttribute("aria-hidden", "true");
//             }
//           });
//           document.body.classList.remove("modal-open");
//           document.body.style.removeProperty("overflow");
//           document.body.style.removeProperty("padding-right");
//           document.querySelectorAll(".modal-backdrop").forEach((el) => el.remove());
//         }
//         router.replace("/dashboard");
//         return;
//       }

//       if (typeof window !== "undefined") {
//         const modalEl = document.getElementById("aiSummaryModal");
//         const bootstrapModal = (window as any)?.bootstrap?.Modal;
//         if (modalEl && bootstrapModal) {
//           bootstrapModal.getOrCreateInstance(modalEl).show();
//         }
//       }

//       await onConfirmEnd?.(effectiveSessionId);
//     } catch (err: any) {
//       console.error("Error calling session-end API:", err);
//       toast.error(
//         err?.response?.data?.message ||
//           err?.message ||
//           "Could not end the session. Please try again."
//       );
//     } finally {
//       setIsSubmitting(false);
//     }
//   };

//   return (
//     <>
//       <div className="modal fade" id={modalId} tabIndex={-1} aria-hidden="true">
//         <div className="modal-dialog modal-dialog-centered onyba-end-dialog">
//           <div className="modal-content onyba-end-content">

//             <button type="button" className="onyba-end-close-cross" data-bs-dismiss="modal" aria-label="Close">
//               <img src="images/close-btn-popup.svg" alt="&times;" />
//             </button>

//             <div className="modal-body onyba-end-body">

//               <div className="onyba-end-icon-circle">
//                 <img src="images/call-cut.svg" alt="End Call" />
//               </div>

//               <h5 className="onyba-end-title">End Session?</h5>

//               <p className="onyba-end-desc">
//                 Are you sure want to end this session?<br />
//                 The session recording will stop and you can proceed to add notes.
//               </p>

//               <div className="onyba-end-info-panel">

//                 <div className="onyba-end-log-row">
//                   <span className="onyba-end-check-icon"><img src="images/check-icon-popup.svg" alt="" /></span>
//                   <p>Audio/Video recording will be saved</p>
//                 </div>

//                 <div className="onyba-end-log-row">
//                   <span className="onyba-end-check-icon"><img src="images/check-icon-popup.svg" alt="" /></span>
//                   <p>AI summary will be generated shortly</p>
//                 </div>

//                 <div className="onyba-end-log-row">
//                   <span className="onyba-end-check-icon"><img src="images/check-icon-popup.svg" alt="" /></span>
//                   <p>You can add private & public notes after ending</p>
//                 </div>

//               </div>

//               <div className="onyba-end-actions-row">
//                 <button
//                   type="button"
//                   className="onyba-end-btn-cancel"
//                   data-bs-dismiss="modal"
//                   onClick={onCancel}
//                 >
//                   Cancel
//                 </button>
//                 <button
//                   type="button"
//                   className="onyba-end-btn-confirm"
//                   onClick={handleConfirmEndSession}
//                   disabled={isSubmitting}
//                 >
//                   {isSubmitting ? "Ending..." : "End Session"}
//                 </button>
//               </div>

//             </div>

//           </div>
//         </div>
//       </div>

//       <CompleteSession
//         sessionId={effectiveSessionId || undefined}
//         onContinue={onContinue}
//         onSkipAiSummary={onSkipAiSummary}
//         onAddNotesNow={onAddNotesNow}
//         onDoLater={onDoLater}
//       />
//     </>
//   );
// };

// export default EndSession;
