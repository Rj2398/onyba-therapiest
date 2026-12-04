"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  Suspense,
} from "react";
import { useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import axios from "axios";
import { requestApi } from "@/src/utils/api";
import { Base_image_url } from "@/src/config";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "@/src/utils/firebaseConfig";

const parseDocList = (docData: any) => {
  if (!docData) return [];

  const processItem = (item: any, idx: number) => {
    if (!item) return null;
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (!trimmed) return null;
      const parts = trimmed.split("/");
      const fileName = parts[parts.length - 1] || trimmed;
      const fullUrl =
        trimmed.startsWith("http://") ||
          trimmed.startsWith("https://") ||
          trimmed.startsWith("data:")
          ? trimmed
          : `${Base_image_url.replace(/\/+$/, "")}/${trimmed.replace(
            /^\/+/,
            ""
          )}`;
      return {
        id: idx,
        name: fileName,
        date: "Uploaded Document",
        url: fullUrl,
      };
    }
    if (typeof item === "object") {
      const rawUrl =
        item.file_url ||
        item.url ||
        item.path ||
        item.file_name ||
        item.document ||
        "";
      const fullUrl = rawUrl
        ? rawUrl.startsWith("http://") ||
          rawUrl.startsWith("https://") ||
          rawUrl.startsWith("data:")
          ? rawUrl
          : `${Base_image_url.replace(/\/+$/, "")}/${rawUrl.replace(
            /^\/+/,
            ""
          )}`
        : "#";
      const fileName =
        item.file_name ||
        item.name ||
        (rawUrl ? rawUrl.split("/").pop() : `Document_${idx + 1}`);

      return {
        id: item.id || idx,
        name: fileName,
        date: item.created_at || item.date || "Uploaded Document",
        url: fullUrl,
      };
    }
    return null;
  };

  if (typeof docData === "string") {
    const paths = docData
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return paths.map((path, idx) => processItem(path, idx)).filter(Boolean);
  }

  if (Array.isArray(docData)) {
    return docData.map((item, idx) => processItem(item, idx)).filter(Boolean);
  }

  if (typeof docData === "object") {
    const item = processItem(docData, 0);
    return item ? [item] : [];
  }

  return [];
};

const getSessionSlotDurationSec = (
  startTimeStr?: string,
  endTimeStr?: string
) => {
  if (!startTimeStr || !endTimeStr) return 1800;
  try {
    const [sh, sm, ss] = startTimeStr.split(":").map(Number);
    const [eh, em, es] = endTimeStr.split(":").map(Number);
    const startSec = (sh || 0) * 3600 + (sm || 0) * 60 + (ss || 0);
    const endSec = (eh || 0) * 3600 + (em || 0) * 60 + (es || 0);
    const diff = endSec - startSec;
    return diff > 0 ? diff : 1800;
  } catch (e) {
    return 1800;
  }
};

const getSessionDateTime = (
  dateStr?: string,
  timeStr?: string
): Date | null => {
  if (!dateStr || !timeStr) return null;
  try {
    let year: number, month: number, day: number;
    if (dateStr.includes("T")) {
      const parsedDate = new Date(dateStr);
      if (isNaN(parsedDate.getTime())) return null;
      year = parsedDate.getFullYear();
      month = parsedDate.getMonth() + 1;
      day = parsedDate.getDate();
    } else {
      [year, month, day] = dateStr.split("-").map(Number);
    }
    const [hours, minutes, seconds] = timeStr.split(":").map(Number);
    if (
      isNaN(year) ||
      isNaN(month) ||
      isNaN(day) ||
      isNaN(hours) ||
      isNaN(minutes)
    ) {
      return null;
    }
    return new Date(year, month - 1, day, hours, minutes, seconds || 0);
  } catch (e) {
    return null;
  }
};

const BacktoCalendarContent = () => {
  const searchParams = useSearchParams();
  const rawSessionId =
    searchParams.get("session_id") ||
    searchParams.get("therapy_session_id") ||
    searchParams.get("id") ||
    (typeof window !== "undefined"
      ? localStorage.getItem("session_id") ||
      localStorage.getItem("current_session_id")
      : null) ||
    "19";

  const [sessionData, setSessionData] = useState<any>(null);
  const warningShownRef = useRef<boolean>(false);
  const endCallTriggeredRef = useRef<boolean>(false);
  const isAutoEndingRef = useRef<boolean>(false);
  const [isEndSessionModalOpen, setIsEndSessionModalOpen] = useState(false);
  const [isEndingSession, setIsEndingSession] = useState(false);
  const [hasSessionEnded, setHasSessionEnded] = useState(false);

  const [recordingTime, setRecordingTime] = useState(0);
  const recordingTimeRef = useRef(0);
  const [isRecording, setIsRecording] = useState(false);
  const isRecordingRef = useRef(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);

  // Exact SpeachRecoding Style States & Refs
  const [transcript, setTranscript] = useState<string>("");
  const [finalSavedTranscript, setFinalSavedTranscript] = useState<string>("");
  const [speechStatus, setSpeechStatus] = useState<string>("Starting...");
  const recognitionRef = useRef<any>(null);
  const isManualStopRef = useRef<boolean>(false);
  const accumulatedTextRef = useRef<string>("");

  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [isSavingRecording, setIsSavingRecording] = useState<boolean>(false);

  // Exact SpeachRecoding useEffect Pattern
  useEffect(() => {
    if (!isRecording || isPaused) return;

    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setSpeechStatus(
        "Browser SpeechRecognition support nahi karta (Chrome use karein)."
      );
      return;
    }

    isManualStopRef.current = false;
    const recognition = new SpeechRecognition();
    recognition.lang = "en-IN";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognitionRef.current = recognition;

    let isCleanedUp = false;
    let restartTimer: ReturnType<typeof setTimeout> | null = null;

    recognition.onstart = () => {
      console.log("✅ Mic Listening Started");
      setSpeechStatus("Listening...");
    };

    recognition.onaudiostart = () => {
      console.log("🎤 Audio capture active (Mic signal mil raha hai)");
    };

    recognition.onspeechstart = () => {
      console.log("🗣️ Aawaz detect hui!");
    };

    recognition.onresult = (event: any) => {
      let interimTranscript = "";
      let sessionFinal = "";

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const text = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          sessionFinal += text + " ";
        } else {
          interimTranscript += text;
        }
      }

      if (sessionFinal) {
        accumulatedTextRef.current += sessionFinal;
      }

      setTranscript(accumulatedTextRef.current + interimTranscript);
    };

    recognition.onerror = (event: any) => {
      console.error("❌ Speech Error:", event.error);
      setSpeechStatus(`Error: ${event.error}`);
    };

    recognition.onend = () => {
      console.log("⚠️ Recognition Ended");
      // Sirf tab restart karein jab user ne stop/pause/end nahi dabaya ho
      if (!isCleanedUp && !isManualStopRef.current) {
        restartTimer = setTimeout(() => {
          if (!isCleanedUp && !isManualStopRef.current) {
            try {
              recognition.start();
            } catch (err) {
              console.error("Restart Error:", err);
            }
          }
        }, 300);
      } else {
        setSpeechStatus("Recording Ended");
      }
    };

    const startTimer = setTimeout(() => {
      if (!isCleanedUp && !isManualStopRef.current) {
        try {
          recognition.start();
        } catch (err) {
          console.error("Start Error:", err);
        }
      }
    }, 100);

    return () => {
      isCleanedUp = true;
      clearTimeout(startTimer);
      if (restartTimer) clearTimeout(restartTimer);
      try {
        recognition.abort();
      } catch (err) { }
    };
  }, [isRecording, isPaused]);

  // Notes State
  const [noteText, setNoteText] = useState("");
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);

  const execCommand = (command: string, value?: string) => {
    document.execCommand(command, false, value);
    if (editorRef.current) {
      editorRef.current.focus();
    }
  };

  // Documents State
  const [activeDocTab, setActiveDocTab] = useState<"therapist" | "patient">(
    "therapist"
  );
  const [therapistDocs, setTherapistDocs] = useState<any[]>([]);
  const [patientDocs, setPatientDocs] = useState<any[]>([]);
  const [isFetchingDocs, setIsFetchingDocs] = useState<boolean>(false);
  const [isUploadingDoc, setIsUploadingDoc] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchSessionDocuments = useCallback(async () => {
    if (!rawSessionId) return;
    setIsFetchingDocs(true);
    try {
      const response = await requestApi({
        endpoint: `get-session-documents/${rawSessionId}`,
        method: "POST",
      });

      const docData = response?.data?.documents || response?.data || response;
      if (docData) {
        const therapistList = parseDocList(
          docData.therapist_document ||
          docData.shared_by_therapist ||
          docData.therapist_documents
        );
        const patientList = parseDocList(
          docData.patient_document ||
          docData.shared_by_patient ||
          docData.patient_documents
        );
        setTherapistDocs(therapistList);
        setPatientDocs(patientList);
      }
    } catch (err) {
      console.error("Error fetching session documents:", err);
    } finally {
      setIsFetchingDocs(false);
    }
  }, [rawSessionId]);

  useEffect(() => {
    fetchSessionDocuments();
  }, [fetchSessionDocuments]);

  const fetchSessionDetails = useCallback(async () => {
    if (!rawSessionId) return;
    try {
      const response = await requestApi({
        endpoint: `get-session-details/${rawSessionId}`,
        method: "POST",
        data: {
          therapy_session_id: String(rawSessionId),
        },
      });

      if (response && (response.success || response.status || response.data)) {
        const data = response.data || response;
        setSessionData(data);
        const notes =
          data.therapist_private_notes ||
          data.private_notes ||
          data.therapist_notes ||
          data.notes ||
          "";
        if (notes) {
          setNoteText(notes);
          if (editorRef.current) {
            editorRef.current.innerHTML = notes;
          }
        }
      }
    } catch (err) {
      console.error("Error fetching session details in BacktoCalendar:", err);
    }
  }, [rawSessionId]);

  useEffect(() => {
    fetchSessionDetails();
  }, [fetchSessionDetails]);

  useEffect(() => {
    if (editorRef.current && noteText && !editorRef.current.innerHTML) {
      editorRef.current.innerHTML = noteText;
    }
  }, [noteText]);

  // Helper function to execute audio upload via Next.js proxy route
  const executeRecordingUpload = async (blob: Blob, textToUpload: string) => {
    const audioFile = new File(
      [blob],
      `session_recording_${rawSessionId}_${Date.now()}.webm`,
      {
        type: "audio/webm",
      }
    );

    const cleanText = (
      textToUpload ||
      transcript ||
      accumulatedTextRef.current ||
      finalSavedTranscript ||
      ""
    ).trim();

    const formData = new FormData();
    formData.append("therapy_session_id", String(rawSessionId));
    formData.append("session_recording_url", audioFile);
    formData.append(
      "session_recording_text",
      cleanText || "Session audio recording transcript."
    );
    formData.append(
      "transcript",
      cleanText || "Session audio recording transcript."
    );

    let token: string | undefined;
    try {
      const savedDetails = localStorage.getItem("loginUser");
      const parsed = savedDetails ? JSON.parse(savedDetails) : null;
      token = parsed?.token;
    } catch (err) {
      console.error("Error reading token:", err);
    }

    const res = await axios.post("/api/store-session-recording", formData, {
      headers: {
        Accept: "*/*",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });

    return res.data;
  };

  const handleAutoEndSession = useCallback(
    async (isAutomatic = true) => {
      if (!rawSessionId || isAutoEndingRef.current) return;
      isAutoEndingRef.current = true;
      endCallTriggeredRef.current = true;
      setIsEndingSession(true);

      // 1. Stop SpeechRecognition & MediaRecorder cleanly
      isManualStopRef.current = true;
      isRecordingRef.current = false;
      setIsRecording(false);
      setIsPaused(false);
      setSpeechStatus("Recording Ended");
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);

      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch (err) {
          console.error("Stop Error:", err);
        }
      }

      const completeText = (
        transcript.trim() || accumulatedTextRef.current.trim()
      ).trim();
      setFinalSavedTranscript(completeText);

      let blobToUpload: Blob | null = audioBlob;

      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        blobToUpload = await new Promise<Blob | null>((resolve) => {
          let resolved = false;
          const finish = () => {
            if (resolved) return;
            resolved = true;
            if (mediaRecorderRef.current?.stream) {
              try {
                mediaRecorderRef.current.stream
                  .getTracks()
                  .forEach((track) => track.stop());
              } catch (e) { }
            }
            const finalBlob =
              audioChunksRef.current.length > 0
                ? new Blob(audioChunksRef.current, { type: "audio/webm" })
                : audioBlob;
            if (finalBlob) setAudioBlob(finalBlob);
            resolve(finalBlob || null);
          };

          mediaRecorderRef.current!.onstop = finish;
          setTimeout(finish, 1500);

          try {
            mediaRecorderRef.current!.stop();
          } catch (e) {
            finish();
          }
        });
      } else {
        if (mediaRecorderRef.current?.stream) {
          try {
            mediaRecorderRef.current.stream
              .getTracks()
              .forEach((track) => track.stop());
          } catch (e) { }
        }
        if (!blobToUpload && audioChunksRef.current.length > 0) {
          blobToUpload = new Blob(audioChunksRef.current, {
            type: "audio/webm",
          });
        }
      }

      const payload = {
        therapy_session_id: String(rawSessionId),
      };

      // 2. First call store-session-recording API with audio & transcript
      if (blobToUpload && blobToUpload.size > 0) {
        try {
          const finalTranscript =
            completeText || "Session completed. Conversation auto-recorded.";

          const uploadRes = await executeRecordingUpload(
            blobToUpload,
            finalTranscript
          );
          console.log("store-session-recording API response:", uploadRes);
        } catch (uploadErr) {
          console.error(
            "Error in executeRecordingUpload during auto-end:",
            uploadErr
          );
        }
      } else {
        console.warn("Skipping store-session-recording: no audio recorded (0 bytes).");
      }

      // 3. Update Firebase call status to "ended"
      try {
        const callDocRef = doc(
          db,
          "video_session_calls",
          String(rawSessionId)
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

      // 4. Call therapist-end-call and therapist-refresh-token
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
      } catch (err) {
        console.error("Error calling therapist-end-call / refresh-token:", err);
      }

      // 5. Call session-end
      try {
        const res = await requestApi({
          endpoint: "session-end",
          method: "POST",
          data: payload,
          isFormData: false,
        });
        console.log("session-end API response:", res);
      } catch (err) {
        console.error("Error calling session-end API:", err);
      }

      // 6. Clean up localStorage
      try {
        localStorage.removeItem(`call_joined_${rawSessionId}`);
        window.dispatchEvent(
          new CustomEvent("callJoinedUpdated", { detail: null })
        );
      } catch (e) { }

      // 7. Notify user
      setHasSessionEnded(true);
      setIsEndingSession(false);
      toast.success(
        isAutomatic
          ? "Session time ended. Session completed automatically."
          : "Session ended successfully."
      );

      // 8. Open complete session modal or AI summary modal if bootstrap is available
      if (typeof window !== "undefined") {
        try {
          const bootstrap = (window as any).bootstrap;
          if (bootstrap) {
            const completedModalEl =
              document.getElementById("sessionCompletedModal") ||
              document.getElementById("aiSummaryModal");
            if (completedModalEl) {
              const modalInstance =
                bootstrap.Modal.getOrCreateInstance(completedModalEl);
              modalInstance.show();
            }
          }
        } catch (modalErr) {
          console.error("Error opening completed modal:", modalErr);
        }
      }
    },
    [rawSessionId, audioBlob, transcript]
  );

  // Expose BacktoCalendar end-session handler so Header's EndSession modal also uploads recording first
  useEffect(() => {
    if (typeof window !== "undefined") {
      (window as any).__onybaBackToCalendarEndSession = () =>
        handleAutoEndSession(false);
    }
    return () => {
      if (typeof window !== "undefined") {
        delete (window as any).__onybaBackToCalendarEndSession;
      }
    };
  }, [handleAutoEndSession]);

  // Session Slot End Time Monitor
  useEffect(() => {
    if (!rawSessionId || typeof window === "undefined") return;

    const checkTimer = () => {
      if (endCallTriggeredRef.current || isAutoEndingRef.current) return;

      const rawStatus = (
        sessionData?.session_status ||
        sessionData?.status ||
        ""
      )
        .toLowerCase()
        .trim();

      if (
        rawStatus === "completed" ||
        rawStatus === "cancelled" ||
        rawStatus === "canceled"
      ) {
        return;
      }

      let targetEndTimeMs: number | null = null;

      if (sessionData?.session_date && sessionData?.session_end_time) {
        const slotEndDate = getSessionDateTime(
          sessionData.session_date,
          sessionData.session_end_time
        );
        if (slotEndDate) {
          const isToday =
            slotEndDate.toDateString() === new Date().toDateString();
          if (isToday && slotEndDate.getTime() > Date.now()) {
            targetEndTimeMs = slotEndDate.getTime();
          }
        }
      }

      if (!targetEndTimeMs) {
        let currentCallData: any = null;
        try {
          const stored = localStorage.getItem(`call_joined_${rawSessionId}`);
          if (stored) currentCallData = JSON.parse(stored);
        } catch (e) { }

        const slotDurationSec = getSessionSlotDurationSec(
          sessionData?.session_start_time,
          sessionData?.session_end_time
        );

        const maxDurationSec =
          Number(
            currentCallData?.patient?.ai_chat_duration ||
            currentCallData?.ai_chat_duration ||
            currentCallData?.duration ||
            slotDurationSec
          ) || slotDurationSec;

        let startedMs: number | null = null;
        if (currentCallData?.started_at) {
          const parsed = new Date(currentCallData.started_at).getTime();
          if (!isNaN(parsed) && parsed > 0) {
            startedMs = parsed;
          }
        }

        if (!startedMs) {
          startedMs = Date.now();
          try {
            localStorage.setItem(
              `call_joined_${rawSessionId}`,
              JSON.stringify({
                session_id: rawSessionId,
                started_at: new Date(startedMs).toISOString(),
                duration: maxDurationSec,
              })
            );
            window.dispatchEvent(
              new CustomEvent("callJoinedUpdated", {
                detail: { started_at: new Date(startedMs).toISOString() },
              })
            );
          } catch (e) { }
        }

        targetEndTimeMs = startedMs + maxDurationSec * 1000;
      }

      const remainingMs = targetEndTimeMs - Date.now();
      const remainingSec = Math.floor(remainingMs / 1000);

      if (
        !warningShownRef.current &&
        remainingSec <= 300 &&
        remainingSec > 0
      ) {
        warningShownRef.current = true;
        toast("Your time will be end in 5 minutes", {
          icon: "⏳",
          duration: 5000,
        });
      }

      if (!endCallTriggeredRef.current && remainingSec <= 0) {
        endCallTriggeredRef.current = true;
        handleAutoEndSession();
      }
    };

    checkTimer();
    const intervalId = setInterval(checkTimer, 1000);
    return () => clearInterval(intervalId);
  }, [rawSessionId, sessionData, handleAutoEndSession]);

  const uploadRecordingData = async (blob: Blob, textToUpload: string) => {
    setIsSavingRecording(true);
    try {
      const response = await executeRecordingUpload(
        blob,
        textToUpload || "Auto-generated session transcript."
      );

      if (
        response &&
        (response.success || response.code === 200 || response.status)
      ) {
        toast.success("Session recording and transcript saved automatically!");
      } else {
        toast.error(response?.message || "Failed to store session recording.");
      }
    } catch (err: any) {
      console.error("Error auto-storing session recording:", err);
      toast.error(
        err?.response?.data?.message ||
        err?.message ||
        "Error storing session recording"
      );
    } finally {
      setIsSavingRecording(false);
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];
      setAudioUrl(null);
      setAudioBlob(null);
      setTranscript("");
      setFinalSavedTranscript("");
      setSpeechStatus("Starting...");
      setRecordingTime(0);
      recordingTimeRef.current = 0;
      accumulatedTextRef.current = "";
      isManualStopRef.current = false;
      setIsPaused(false);
      isRecordingRef.current = true;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstart = () => {
        setIsRecording(true);
        setIsPaused(false);
        isRecordingRef.current = true;
        timerIntervalRef.current = setInterval(() => {
          recordingTimeRef.current += 1;
          setRecordingTime(recordingTimeRef.current);
        }, 1000);
      };

      mediaRecorder.onstop = async () => {
        isManualStopRef.current = true;
        isRecordingRef.current = false;
        setIsRecording(false);
        setIsPaused(false);
        setSpeechStatus("Recording Ended");
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);

        const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
        setAudioBlob(blob);
        const url = URL.createObjectURL(blob);
        setAudioUrl(url);

        const durationFormatted = formatTime(recordingTimeRef.current);
        const completeText = (
          transcript.trim() || accumulatedTextRef.current.trim()
        ).trim();

        setFinalSavedTranscript(completeText);

        const payloadTranscript =
          completeText ||
          `Session audio recording transcript (${durationFormatted}). Conversation auto-recorded.`;

        uploadRecordingData(blob, payloadTranscript);
      };

      mediaRecorder.start(1000);
    } catch (err) {
      console.error("Error accessing microphone:", err);
      toast.error("Microphone permission is required to record audio.");
    }
  };

  const pauseRecording = () => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state === "recording"
    ) {
      isManualStopRef.current = true;
      isRecordingRef.current = false;
      try {
        mediaRecorderRef.current.pause();
      } catch (e) { }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch (err) {
          console.error("Stop Error:", err);
        }
      }
      setIsPaused(true);
      setSpeechStatus("Paused");
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      toast("Recording paused");
    }
  };

  const resumeRecording = () => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state === "paused"
    ) {
      isManualStopRef.current = false;
      isRecordingRef.current = true;
      try {
        mediaRecorderRef.current.resume();
      } catch (e) { }
      setIsPaused(false);
      timerIntervalRef.current = setInterval(() => {
        recordingTimeRef.current += 1;
        setRecordingTime(recordingTimeRef.current);
      }, 1000);
      toast("Recording resumed");
    }
  };

  // Exact handleEndRecording style stop function
  const stopRecording = () => {
    isManualStopRef.current = true;
    isRecordingRef.current = false;
    setSpeechStatus("Recording Ended");

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (err) {
        console.error("Stop Error:", err);
      }
    }

    const completeText = (
      transcript.trim() || accumulatedTextRef.current.trim()
    ).trim();
    setFinalSavedTranscript(completeText);

    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      mediaRecorderRef.current.stop();
    }
    if (mediaRecorderRef.current?.stream) {
      mediaRecorderRef.current.stream
        .getTracks()
        .forEach((track) => track.stop());
    }
    setIsPaused(false);
    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
  };

  const toggleRecording = () => {
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  };

  useEffect(() => {
    return () => {
      stopRecording();
    };
  }, []);

  const saveSessionRecording = async () => {
    if (!audioBlob) {
      toast.error("No audio recording available to save.");
      return;
    }

    setIsSavingRecording(true);
    try {
      const textToSend =
        transcript.trim() ||
        finalSavedTranscript.trim() ||
        accumulatedTextRef.current.trim() ||
        "Session audio recording transcript.";

      const response = await executeRecordingUpload(audioBlob, textToSend);

      if (
        response &&
        (response.success || response.code === 200 || response.status)
      ) {
        toast.success("Session recording and transcript saved successfully!");
        setTranscript("");
        setFinalSavedTranscript("");
        accumulatedTextRef.current = "";
      } else {
        toast.error(response?.message || "Failed to store session recording.");
      }
    } catch (err: any) {
      console.error("Error storing session recording:", err);
      toast.error(
        err?.response?.data?.message ||
        err?.message ||
        "Error storing session recording"
      );
    } finally {
      setIsSavingRecording(false);
    }
  };

  const clearNotes = () => {
    setNoteText("");
    if (editorRef.current) {
      editorRef.current.innerHTML = "";
    }
  };

  const saveNotes = async () => {
    if (!noteText.trim()) {
      toast.error("Please enter some notes before saving.");
      return;
    }
    setIsSavingNotes(true);
    try {
      const payload = {
        session_id: String(rawSessionId),
        type: "private",
        notes: noteText,
      };

      const response = await requestApi({
        endpoint: "/api/submit-notes",
        method: "POST",
        data: payload,
      });

      if (
        response &&
        (response.success || response.code === 200 || response.status)
      ) {
        toast.success("Private notes saved successfully!");
      } else {
        toast.error(response?.message || "Failed to save private notes.");
      }
    } catch (err: any) {
      console.error("Error saving private notes:", err);
      toast.error(
        err?.response?.data?.message ||
        err?.message ||
        "Error saving private notes"
      );
    } finally {
      setIsSavingNotes(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const file = e.target.files[0];
      setIsUploadingDoc(true);
      try {
        const formData = new FormData();
        formData.append("session_id", String(rawSessionId));
        formData.append("type", "therapist");
        formData.append("document", file);

        let token: string | undefined;
        try {
          const savedDetails = localStorage.getItem("loginUser");
          const parsed = savedDetails ? JSON.parse(savedDetails) : null;
          token = parsed?.token;
        } catch (err) {
          console.error("Error reading token:", err);
        }

        const res = await axios.post(
          "/api/upload-session-documents",
          formData,
          {
            headers: {
              Accept: "*/*",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
          }
        );

        const response = res.data;

        if (
          response &&
          (response.success || response.code === 200 || response.status)
        ) {
          toast.success("Document uploaded successfully!");
          fetchSessionDocuments();
        } else {
          toast.error(response?.message || "Failed to upload document.");
        }
      } catch (err: any) {
        console.error("Error uploading document:", err);
        toast.error(
          err?.response?.data?.message ||
          err?.message ||
          "Error uploading document"
        );
      } finally {
        setIsUploadingDoc(false);
        if (e.target) e.target.value = "";
      }
    }
  };

  const triggerFileInput = () => {
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${h.toString().padStart(2, "0")}:${m
      .toString()
      .padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  const currentDocs =
    activeDocTab === "therapist" ? therapistDocs : patientDocs;

  return (
    <main className="gl-content-body">
      <div className="ps-dash-layout-wrapper">
        <div className="ps-dash-grid-container">
          <div className="ps-dash-card">
            <div className="ps-dash-card-header">
              <h3 className="ps-dash-header-title">
                <svg
                  className="ps-dash-header-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                  <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 19v4M8 23h8" />
                </svg>
                Session Recording{" "}
                <span className="ps-dash-title-muted">(Voice Only)</span>
              </h3>
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <span className="ps-dash-timer-text">
                  {formatTime(recordingTime)}
                </span>
                <button
                  type="button"
                  className="ps-dash-btn-save"
                  onClick={() => setIsEndSessionModalOpen(true)}
                  disabled={isEndingSession || hasSessionEnded}
                  style={{ padding: "8px 18px" }}
                >
                  End Session
                </button>
              </div>
            </div>

            <div className="ps-dash-recording-inner">
              <div className="ps-dash-audio-waveform-row">
                <svg
                  className="ps-dash-wave-svg"
                  viewBox="0 0 100 40"
                  fill="currentColor"
                >
                  <rect x="5" y="15" width="3" height="10" rx="1.5" />
                  <rect x="13" y="10" width="3" height="20" rx="1.5" />
                  <rect x="21" y="5" width="3" height="30" rx="1.5" />
                  <rect x="29" y="12" width="3" height="16" rx="1.5" />
                  <rect x="37" y="8" width="3" height="24" rx="1.5" />
                  <rect x="45" y="14" width="3" height="12" rx="1.5" />
                  <rect x="53" y="7" width="3" height="26" rx="1.5" />
                  <rect x="61" y="11" width="3" height="18" rx="1.5" />
                  <rect x="69" y="3" width="3" height="34" rx="1.5" />
                  <rect x="77" y="15" width="3" height="10" rx="1.5" />
                  <rect x="85" y="8" width="3" height="24" rx="1.5" />
                  <rect x="93" y="13" width="3" height="14" rx="1.5" />
                </svg>

                <div
                  className="ps-dash-mic-circle"
                  onClick={toggleRecording}
                  style={{
                    cursor: "pointer",
                    borderColor: isRecording ? "#ef4444" : undefined,
                    color: isRecording ? "#ef4444" : undefined,
                  }}
                  title={isRecording ? "Stop Recording" : "Start Recording"}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                    <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 19v4M8 23h8" />
                  </svg>
                  {isRecording && (
                    <span
                      className="ps-dash-mic-status-dot"
                      style={{ background: "#ef4444" }}
                    ></span>
                  )}
                </div>

                <svg
                  className="ps-dash-wave-svg"
                  viewBox="0 0 100 40"
                  fill="currentColor"
                >
                  <rect x="5" y="12" width="3" height="16" rx="1.5" />
                  <rect x="13" y="6" width="3" height="28" rx="1.5" />
                  <rect x="21" y="14" width="3" height="12" rx="1.5" />
                  <rect x="29" y="4" width="3" height="32" rx="1.5" />
                  <rect x="37" y="10" width="3" height="20" rx="1.5" />
                  <rect x="45" y="16" width="3" height="8" rx="1.5" />
                  <rect x="53" y="8" width="3" height="24" rx="1.5" />
                  <rect x="61" y="13" width="3" height="14" rx="1.5" />
                  <rect x="69" y="5" width="3" height="30" rx="1.5" />
                  <rect x="77" y="11" width="3" height="18" rx="1.5" />
                  <rect x="85" y="15" width="3" height="10" rx="1.5" />
                  <rect x="93" y="7" width="3" height="26" rx="1.5" />
                </svg>
              </div>

              <div
                className="ps-dash-live-indicator"
                style={{ opacity: isRecording ? 1 : 0.5 }}
              >
                {isRecording && <span className="ps-dash-pulse-dot"></span>}{" "}
                {isRecording
                  ? isPaused
                    ? "Recording Paused"
                    : "Recording..."
                  : "Ready to record"}
              </div>

              {isRecording && (
                <div
                  style={{
                    display: "flex",
                    gap: "10px",
                    justifyContent: "center",
                    marginTop: "12px",
                  }}
                >
                  <button
                    type="button"
                    onClick={isPaused ? resumeRecording : pauseRecording}
                    style={{
                      padding: "6px 14px",
                      borderRadius: "20px",
                      border: "1px solid #d1d5db",
                      backgroundColor: isPaused ? "#10b981" : "#f3f4f6",
                      color: isPaused ? "#fff" : "#374151",
                      fontSize: "12px",
                      fontWeight: 600,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    {isPaused ? "▶ Resume" : "⏸ Pause"}
                  </button>

                  <button
                    type="button"
                    onClick={stopRecording}
                    style={{
                      padding: "6px 14px",
                      borderRadius: "20px",
                      border: "1px solid #ef4444",
                      backgroundColor: "#ef4444",
                      color: "#fff",
                      fontSize: "12px",
                      fontWeight: 600,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    ⏹ Stop & Submit
                  </button>
                </div>
              )}

              {isRecording && (
                <div
                  style={{
                    marginTop: "14px",
                    padding: "10px 14px",
                    backgroundColor: "#f0fdf4",
                    border: "1px solid #bbf7d0",
                    borderRadius: "10px",
                    textAlign: "left",
                    width: "90%",
                    margin: "14px auto 0",
                  }}
                >
                  <p
                    style={{
                      fontSize: "11px",
                      fontWeight: 700,
                      textTransform: "uppercase",
                      color: "#166534",
                      marginBottom: "4px",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    <span
                      className="ps-dash-pulse-dot"
                      style={{ background: "#22c55e" }}
                    ></span>{" "}
                    Live Speech-to-Text Transcribing... ({speechStatus})
                  </p>
                  <p
                    style={{
                      fontSize: "13px",
                      color: "#15803d",
                      fontStyle: transcript ? "normal" : "italic",
                      margin: 0,
                      maxHeight: "60px",
                      overflowY: "auto",
                    }}
                  >
                    {transcript || "Please Start Speaking...."}
                  </p>
                </div>
              )}

              {audioUrl && !isRecording && (
                <div
                  style={{
                    marginTop: "16px",
                    width: "100%",
                    textAlign: "left",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "center",
                      marginBottom: "12px",
                    }}
                  >
                    <audio
                      controls
                      src={audioUrl}
                      style={{
                        height: "36px",
                        width: "90%",
                        borderRadius: "18px",
                      }}
                    />
                  </div>
                  <div style={{ padding: "0 8px" }}>
                    <label
                      style={{
                        fontSize: "13px",
                        fontWeight: 600,
                        color: "#374151",
                        display: "block",
                        marginBottom: "6px",
                      }}
                    >
                      Auto-Generated Session Transcript:
                    </label>
                    <textarea
                      className="ps-dash-textarea-box"
                      style={{
                        minHeight: "70px",
                        fontSize: "13px",
                        padding: "10px",
                        width: "100%",
                      }}
                      placeholder="Auto-generated transcript from audio..."
                      value={transcript}
                      onChange={(e) => {
                        setTranscript(e.target.value);
                        accumulatedTextRef.current = e.target.value;
                      }}
                    />
                    <button
                      className="ps-dash-btn-save"
                      style={{
                        marginTop: "10px",
                        width: "100%",
                        display: "block",
                      }}
                      onClick={saveSessionRecording}
                      disabled={isSavingRecording}
                    >
                      {isSavingRecording
                        ? "Submitting Recording..."
                        : "Submit Recording & Transcript"}
                    </button>
                  </div>
                </div>
              )}

              <h4
                className="ps-dash-status-heading"
                style={{ marginTop: audioUrl ? "16px" : "0px" }}
              >
                {isRecording
                  ? "Your session is in progress"
                  : "Click the mic to start"}
              </h4>
              <p className="ps-dash-status-desc">
                The conversation is being recorded securely
                <br />
                to help generate your AI journey.
              </p>
            </div>
          </div>

          <div className="ps-dash-right-col">
            <div className="ps-dash-card">
              <div className="ps-dash-card-header">
                <h3 className="ps-dash-header-title">
                  <svg
                    className="ps-dash-header-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M12 11c1.657 0 3-1.343 3-3S13.657 5 12 5 9 6.343 9 8s1.343 3 3 3Z" />
                    <path d="M12 14c-4.418 0-8 2.239-8 5v2h16v-2c0-2.761-3.582-5-8-5Z" />
                  </svg>
                  Private Notes{" "}
                  <span className="ps-dash-title-muted">(Only you)</span>
                </h3>
                <button className="ps-dash-btn-clear" onClick={clearNotes}>
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  </svg>
                  Clear
                </button>
              </div>

              <div className="ps-dash-editor-wrapper">
                <div
                  ref={editorRef}
                  className="ps-dash-textarea-box"
                  contentEditable={true}
                  suppressContentEditableWarning={true}
                  onInput={(e) => setNoteText(e.currentTarget.innerHTML)}
                  data-placeholder="Write your private observation during the session..."
                  style={{
                    minHeight: "130px",
                    maxHeight: "300px",
                    overflowY: "auto",
                    outline: "none",
                    padding: "12px",
                    backgroundColor: "#ffffff",
                    borderRadius: "8px",
                    border: "1px solid #e5e7eb",
                    fontSize: "14px",
                    color: "#1f2937",
                    lineHeight: "1.5",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                />

                <div className="ps-dash-toolbar">
                  <div className="ps-dash-toolbar-left">
                    <span
                      className="ps-dash-tool-item"
                      style={{ cursor: "pointer", position: "relative" }}
                    >
                      14 ▾
                      <select
                        style={{
                          position: "absolute",
                          opacity: 0,
                          top: 0,
                          left: 0,
                          width: "100%",
                          height: "100%",
                          cursor: "pointer",
                          appearance: "none",
                        }}
                        onChange={(e) =>
                          execCommand("fontSize", e.target.value)
                        }
                        defaultValue="3"
                      >
                        <option value="1">10</option>
                        <option value="2">12</option>
                        <option value="3">14</option>
                        <option value="4">18</option>
                        <option value="5">24</option>
                        <option value="6">32</option>
                        <option value="7">48</option>
                      </select>
                    </span>
                    <span
                      className="ps-dash-tool-item"
                      style={{ cursor: "pointer", position: "relative" }}
                    >
                      ⚫ ▾
                      <input
                        type="color"
                        style={{
                          position: "absolute",
                          opacity: 0,
                          top: 0,
                          left: 0,
                          width: "100%",
                          height: "100%",
                          cursor: "pointer",
                        }}
                        onChange={(e) =>
                          execCommand("foreColor", e.target.value)
                        }
                      />
                    </span>
                    <strong
                      className="ps-dash-tool-item"
                      style={{ cursor: "pointer" }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        execCommand("bold");
                      }}
                    >
                      B
                    </strong>
                    <em
                      className="ps-dash-tool-item"
                      style={{ cursor: "pointer" }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        execCommand("italic");
                      }}
                    >
                      I
                    </em>
                    <span
                      className="ps-dash-tool-item"
                      style={{
                        textDecoration: " underline",
                        cursor: "pointer",
                      }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        execCommand("underline");
                      }}
                    >
                      U
                    </span>
                    <span
                      className="ps-dash-tool-item"
                      style={{
                        textDecoration: "line-through",
                        cursor: "pointer",
                      }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        execCommand("strikeThrough");
                      }}
                    >
                      S
                    </span>
                    <svg
                      className="ps-dash-tool-icon"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      viewBox="0 0 24 24"
                      style={{ cursor: "pointer" }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        execCommand("justifyLeft");
                      }}
                    >
                      <path d="M4 6h16M4 12h10M4 18h16" />
                    </svg>
                    <svg
                      className="ps-dash-tool-icon"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      viewBox="0 0 24 24"
                      style={{ cursor: "pointer" }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        execCommand("justifyCenter");
                      }}
                    >
                      <path d="M4 6h16M4 12h16M4 18h16" />
                    </svg>
                  </div>
                  <svg
                    className="ps-dash-tool-icon"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    viewBox="0 0 24 24"
                    style={{ cursor: "pointer" }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      execCommand("insertUnorderedList");
                    }}
                  >
                    <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                  </svg>
                </div>

                <button
                  className="ps-dash-btn-save"
                  onClick={saveNotes}
                  disabled={isSavingNotes}
                >
                  {isSavingNotes ? "Saving Notes..." : "Save Notes"}
                </button>
              </div>
            </div>

            <div className="ps-dash-card">
              <div className="ps-dash-card-header">
                <h3 className="ps-dash-header-title">
                  <svg
                    className="ps-dash-header-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                  </svg>
                  Documents & Attachments
                </h3>
              </div>

              <div className="ps-dash-tabs-row">
                <div
                  className={`ps-dash-tab ${activeDocTab === "therapist" ? "ps-dash-active-tab" : ""
                    }`}
                  onClick={() => setActiveDocTab("therapist")}
                  style={{ cursor: "pointer" }}
                >
                  Shared by you{" "}
                  <span className="ps-dash-tab-count">
                    {therapistDocs.length}
                  </span>
                </div>
                <div
                  className={`ps-dash-tab ${activeDocTab === "patient" ? "ps-dash-active-tab" : ""
                    }`}
                  onClick={() => setActiveDocTab("patient")}
                  style={{ cursor: "pointer" }}
                >
                  Shared by Patient{" "}
                  <span className="ps-dash-tab-count">
                    {patientDocs.length}
                  </span>
                </div>
              </div>

              {isFetchingDocs ? (
                <div
                  style={{
                    padding: "16px",
                    textAlign: "center",
                    color: "#6b7280",
                    fontSize: "14px",
                  }}
                >
                  Loading documents...
                </div>
              ) : currentDocs.length === 0 ? (
                <div
                  style={{
                    padding: "16px",
                    textAlign: "center",
                    color: "#9ca3af",
                    fontSize: "13px",
                  }}
                >
                  No documents shared yet.
                </div>
              ) : (
                currentDocs.map((file, index) => (
                  <div className="ps-dash-file-row" key={file.id || index}>
                    <div className="ps-dash-file-info">
                      <svg
                        className="ps-dash-pdf-icon"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                      </svg>
                      <div>
                        <p className="ps-dash-file-name">{file.name}</p>
                        <p className="ps-dash-file-date">{file.date}</p>
                      </div>
                    </div>
                    <a
                      href={file.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ps-dash-link-view"
                    >
                      View
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <path d="M9 18l6-6-6-6" />
                      </svg>
                    </a>
                  </div>
                ))
              )}

              {activeDocTab === "therapist" && (
                <div
                  className="ps-dash-upload-dashed-box"
                  onClick={triggerFileInput}
                  style={{
                    cursor: isUploadingDoc ? "not-allowed" : "pointer",
                    opacity: isUploadingDoc ? 0.6 : 1,
                  }}
                >
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileUpload}
                    style={{ display: "none" }}
                    accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                    disabled={isUploadingDoc}
                  />
                  <svg
                    className="ps-dash-upload-icon-box"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
                  </svg>
                  <p className="ps-dash-upload-text">
                    {isUploadingDoc
                      ? "Uploading Document..."
                      : "Upload Document"}
                  </p>
                  <p className="ps-dash-upload-sub">
                    Allowed: PDF, DOC, DOCX, JPG, PNG (Max: 10MB)
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {isEndSessionModalOpen && (
        <div
          className="modal show d-block"
          role="dialog"
          aria-modal="true"
          style={{
            backgroundColor: "rgba(0, 0, 0, 0.45)",
            zIndex: 1060,
          }}
        >
          <div className="modal-dialog modal-dialog-centered onyba-end-dialog">
            <div className="modal-content onyba-end-content">
              <button
                type="button"
                className="onyba-end-close-cross"
                aria-label="Close"
                onClick={() => setIsEndSessionModalOpen(false)}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
              <div className="modal-body onyba-end-body">
                <div className="onyba-end-icon-circle">
                  <svg
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M22 16.92v3a2 2 0 0 1-2.18 2A19.79 19.79 0 0 1 3.08 5.18 2 2 0 0 1 5.06 3h3a2 2 0 0 1 2 1.72c.12.9.33 1.78.62 2.63a2 2 0 0 1-.45 2.11L9 10.69a16 16 0 0 0 4.31 4.31l1.23-1.23a2 2 0 0 1 2.11-.45c.85.29 1.73.5 2.63.62a2 2 0 0 1 1.72 1.98z" />
                  </svg>
                </div>
                <h5 className="onyba-end-title">End Session?</h5>
                <p className="onyba-end-desc">
                  Are you sure you want to end this session?
                  <br />
                  The recording will be stopped and saved.
                </p>
                <div className="onyba-end-actions-row">
                  <button
                    type="button"
                    className="onyba-end-btn-cancel"
                    onClick={() => setIsEndSessionModalOpen(false)}
                    disabled={isEndingSession}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="onyba-end-btn-confirm"
                    onClick={() => {
                      setIsEndSessionModalOpen(false);
                      void handleAutoEndSession(false);
                    }}
                    disabled={isEndingSession}
                  >
                    {isEndingSession ? "Ending..." : "Yes, End Session"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};

const BacktoCalendar = () => {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <BacktoCalendarContent />
    </Suspense>
  );
};

export default BacktoCalendar;