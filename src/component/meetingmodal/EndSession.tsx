"use client";
import React, { useState } from 'react';
import CompleteSession from './CompleteSession';
import { useSearchParams, useRouter } from 'next/navigation';
import { requestApi } from '@/src/utils/api';
import axios from 'axios';
import toast from 'react-hot-toast';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/src/utils/firebaseConfig';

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
  const searchParams = useSearchParams();
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const effectiveSessionId =
    sessionId ||
    searchParams.get("therapy_session_id") ||
    searchParams.get("session_id") ||
    searchParams.get("id");

  const executeRecordingUpload = async (blob: Blob, transcriptToSend: string) => {
    if (!blob || blob.size === 0) {
      throw new Error("Recorded audio blob is empty (0 bytes)");
    }

    const audioFile = new File(
      [blob],
      `session_recording_${effectiveSessionId}_${Date.now()}.webm`,
      {
        type: "audio/webm",
      }
    );

    const textToSend = (
      transcriptToSend || "Session audio recording transcript."
    ).trim();

    const formData = new FormData();
    formData.append("therapy_session_id", String(effectiveSessionId));
    formData.append("session_recording_url", audioFile);
    formData.append("session_recording_text", textToSend);
    formData.append("transcript", textToSend);

    let token: string | undefined;
    try {
      const savedDetails = localStorage.getItem("loginUser");
      const parsed = savedDetails ? JSON.parse(savedDetails) : null;
      token = parsed?.token;
    } catch (err) {
      console.error("Error reading token:", err);
    }

    const uploadUrl = "/api/store-session-recording";
    const blobUrl = URL.createObjectURL(blob);

    try {
      console.log("📤 [EndSession] Uploading recording:", {
        url: uploadUrl,
        therapy_session_id: String(effectiveSessionId),
        fileName: audioFile.name,
        fileSizeBytes: audioFile.size,
        fileType: audioFile.type,
        blobUrl,
        transcript: textToSend,
        hasAuthToken: Boolean(token),
      });

      const res = await axios.post(uploadUrl, formData, {
        headers: {
          Accept: "*/*",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      console.log("✅ [EndSession] Upload response:", res.status, res.data);

      return res.data;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  };

  const handleConfirmEndSession = async () => {
    if (effectiveSessionId) {
      setIsSubmitting(true);
      try {
        const payload = {
          therapy_session_id: String(effectiveSessionId),
        };

        const alreadyEndedByCall =
          typeof window !== "undefined" &&
          Boolean((window as any).__onybaCallAlreadyEnded);

        if (!alreadyEndedByCall) {
          // 1. First upload voice recording and transcript via store-session-recording API
          let blobToUpload = audioBlob;
          let transcriptToUpload = transcript || "";

          const recordingResolver =
            getRecordingData ||
            (typeof window !== "undefined"
              ? (window as any).__onybaGetRecordingData
              : undefined);

          if (recordingResolver) {
            try {
              const data = await recordingResolver();
              if (data.blob) blobToUpload = data.blob;
              if (data.transcript) transcriptToUpload = data.transcript;
            } catch (e) {
              console.error("Error getting recording data:", e);
            }
          }

          if (blobToUpload && blobToUpload.size > 0) {
            try {
              const uploadRes = await executeRecordingUpload(
                blobToUpload,
                transcriptToUpload
              );
              console.log("store-session-recording API response:", uploadRes);
            } catch (uploadErr: any) {
              console.error("❌ [EndSession] Upload failed:", {
                status: uploadErr?.response?.status,
                data: uploadErr?.response?.data,
                message: uploadErr?.message,
              });
            }
          } else {
            console.error(
              "Skipping recording upload: audio blob is empty (0 bytes)."
            );
            toast.error("Recording audio was empty (0 bytes), skipping upload.");
          }

          // 2. Update Firebase call status to "ended"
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

          // 3. Call therapist-end-call & therapist-refresh-token
          try {
            await Promise.allSettled([
              requestApi({
                endpoint: "therapist-end-call",
                method: "POST",
                data: payload,
                isFormData: false,
              }),
              requestApi({
                endpoint: "therapist-refresh-token",
                method: "POST",
                data: payload,
                isFormData: false,
              }),
            ]);
          } catch (callEndErr) {
            console.error("Error calling therapist-end-call API:", callEndErr);
          }
        }

        // 4. Update Firebase status (if not updated yet) and call session-end API
        if (alreadyEndedByCall) {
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
        }

        const res = await requestApi({
          endpoint: "session-end",
          method: "POST",
          data: payload,
          isFormData: false,
        });
        console.log("session-end API response:", res);

        if (alreadyEndedByCall) {
          try {
            sessionStorage.removeItem("start_session_data");
            localStorage.removeItem(`call_joined_${effectiveSessionId}`);
            window.dispatchEvent(
              new CustomEvent("callJoinedUpdated", { detail: null })
            );
          } catch (e) {}

          // Close Bootstrap modal & backdrop cleanly before navigating (Header stays mounted)
          if (typeof document !== "undefined") {
            const modalEl = document.getElementById(modalId);
            if (modalEl) {
              const bsModal = (window as any)?.bootstrap?.Modal?.getInstance?.(modalEl);
              if (bsModal?.hide) {
                bsModal.hide();
              }
              modalEl.classList.remove("show");
              modalEl.style.display = "none";
              modalEl.setAttribute("aria-hidden", "true");
            }
            document.body.classList.remove("modal-open");
            document.body.style.removeProperty("overflow");
            document.body.style.removeProperty("padding-right");
            document.querySelectorAll(".modal-backdrop").forEach((el) => el.remove());
          }
          router.push("/dashboard");
          return;
        }
      } catch (err) {
        console.error("Error calling session-end API:", err);
      } finally {
        setIsSubmitting(false);
      }
    }

    if (onConfirmEnd) {
      onConfirmEnd(effectiveSessionId || undefined);
    }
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
                <button
                  type="button"
                  data-bs-toggle="modal"
                  data-bs-target="#aiSummaryModal"
                  className="onyba-end-btn-confirm"
                  onClick={handleConfirmEndSession}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? "Ending..." : "End Session"}
                </button>
              </div>

            </div>

          </div>
        </div>
      </div>

      <CompleteSession
        sessionId={effectiveSessionId || undefined}
        onContinue={onContinue}
        onSkipAiSummary={onSkipAiSummary}
        onAddNotesNow={onAddNotesNow}
        onDoLater={onDoLater}
      />
    </>
  );
};

export default EndSession;
