"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
// SHIVM NEW CHANGE START
import { useSearchParams } from "next/navigation";
// SHIVM NEW CHANGE END
import toast from "react-hot-toast";
import EndSession from "@/src/component/meetingmodal/EndSession";
import AgoraRTC, {
  AgoraRTCProvider,
  useLocalMicrophoneTrack,
  useLocalCameraTrack,
  usePublish,
  useJoin,
  useRemoteUsers,
  LocalUser,
  RemoteUser,
} from "agora-rtc-react";
import { requestApi } from "@/src/utils/api";
import { Base_image_url } from "@/src/config";
import { db } from "@/src/utils/firebaseConfig";
import {
  collection,
  addDoc,
  updateDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  DocumentReference,
  runTransaction,
} from "firebase/firestore";
import axios from "axios";

const DEFAULT_PROFILE_IMAGE = "/images/Minimalist Gray User Avatar Icon.png";

const getVideoProfileImageUrl = (profileImage: unknown): string => {
  let imagePath = "";
  if (typeof profileImage === "string") {
    imagePath = profileImage.trim();
  } else if (profileImage && typeof profileImage === "object") {
    const image = profileImage as Record<string, unknown>;
    const source = image.url || image.src;
    imagePath = typeof source === "string" ? source.trim() : "";
  }

  if (!imagePath) return DEFAULT_PROFILE_IMAGE;
  if (/^(https?:\/\/|data:|\/)/i.test(imagePath)) return imagePath;
  return `${Base_image_url}${imagePath}`;
};

export interface FirebaseChatMessage {
  id?: string;
  message?: string;
  text?: string;
  senderId?: string;
  receiverId?: string;
  seen?: boolean;
  timestamp?: any;
  sender?: string;
  sender_name?: string;
  sender_type?: string;
  sender_id?: string | number;
  created_at?: any;
  fileUrl?: string;
  fileName?: string;
  fileType?: string;
  file_url?: string;
  file_name?: string;
  file_type?: string;
}

export interface VideoCallSession {
  APP_ID: string;
  security: string;
  channel_name: string;
  token: string;
  call_id?: number | string;
  uid?: number | string;
  patient_uid?: number | string;
  therapist_uid?: number | string;
  expires_in?: string;
  therapy_session_id?: string;
  patient_name?: string;
}

export interface VideoConferenceProps {
  videoCallSession: VideoCallSession;
  therapySessionId?: string;
  patientName?: string;
  onEndCall?: () => void;
}

// SHIVM NEW CHANGE START
// Therapist ne khud call end kiya ya nahi, iska flag (sirf is browser tab/session me)
const endedFlagKey = (id: string) => `therapist_ended_call_${id}`;
const hasTherapistEnded = (id: string) => {
  try {
    return (
      typeof window !== "undefined" && !!sessionStorage.getItem(endedFlagKey(id))
    );
  } catch {
    return false;
  }
};
const markTherapistEnded = (id: string) => {
  try {
    sessionStorage.setItem(endedFlagKey(id), "1");
  } catch {}
};
// SHIVM NEW CHANGE END

const getDocList = (docData: any) => {
  if (!docData) return [];

  const processSingleDoc = (item: any, idx: number) => {
    if (!item) return null;
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (!trimmed) return null;
      const parts = trimmed.split("/");
      const fileName = parts[parts.length - 1] || trimmed;
      const extMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
      const ext = extMatch ? extMatch[1].toUpperCase() : "DOC";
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
        file_name: fileName,
        file_type: ext,
        file_url: fullUrl,
      };
    }
    if (typeof item === "object") {
      const rawUrl =
        item.file_url || item.url || item.path || item.file_name || "";
      const fullUrl = rawUrl
        ? rawUrl.startsWith("http://") ||
          rawUrl.startsWith("https://") ||
          rawUrl.startsWith("data:")
          ? rawUrl
          : `${Base_image_url.replace(/\/+$/, "")}/${rawUrl.replace(
            /^\/+/,
            ""
          )}`
        : "";
      const fileName =
        item.file_name ||
        item.name ||
        (rawUrl ? rawUrl.split("/").pop() : `Document_${idx + 1}`);
      const extMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
      const fileType =
        item.file_type ||
        item.ext ||
        (extMatch ? extMatch[1].toUpperCase() : "PDF");

      return {
        ...item,
        id: item.id || idx,
        file_name: fileName,
        file_type: fileType,
        file_url: fullUrl,
      };
    }
    return null;
  };

  if (typeof docData === "string") {
    const paths = docData
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return paths
      .map((path, idx) => processSingleDoc(path, idx))
      .filter(Boolean);
  }

  if (Array.isArray(docData)) {
    return docData
      .map((item, idx) => processSingleDoc(item, idx))
      .filter(Boolean);
  }

  if (typeof docData === "object") {
    const docItem = processSingleDoc(docData, 0);
    return docItem ? [docItem] : [];
  }

  return [];
};

// 1. Inner Room Component containing all Agora Hooks & UI
const VideoRoomInner: React.FC<VideoConferenceProps> = ({
  videoCallSession,
  therapySessionId,
  patientName,
  onEndCall,
}) => {
  const searchParams = useSearchParams();
  // SHIVM NEW CHANGE START
  // Removed unused router after replacing closeSessionConfirmModal with EndSession modal
  // SHIVM NEW CHANGE END
  const appIdToUse = videoCallSession.APP_ID;
  const { channel_name, token } = videoCallSession;
  const loginUserData =
    typeof window !== "undefined" ? localStorage.getItem("loginUser") : null;
  const parsedUser = (() => {
    try {
      return loginUserData ? JSON.parse(loginUserData) : null;
    } catch (error) {
      console.error("Invalid loginUser data in localStorage:", error);
      return null;
    }
  })();

  // Get the full name with Dr. prefix
  const doctorFirstName = parsedUser?.user?.name || "Doctor";
  const doctorLastName = parsedUser?.user?.surname_one || "";
  const doctorFullName = `Dr. ${doctorFirstName} ${doctorLastName}`.trim();

  // Get profile picture from localStorage loginUser
  const rawDoctorImg =
    parsedUser?.user?.profile_image || parsedUser?.profile_image;
  const doctorProfileImgUrl = getVideoProfileImageUrl(rawDoctorImg);

  // Camera Device Presence Detection
  const [hasCameraDevice, setHasCameraDevice] = useState<boolean>(false);
  const [micActive, setMicActive] = useState<boolean>(true);
  const [cameraActive, setCameraActive] = useState<boolean>(false);

  useEffect(() => {
    let isMounted = true;
    AgoraRTC.getCameras()
      .then((cams) => {
        if (isMounted) {
          const available = Boolean(cams && cams.length > 0);
          setHasCameraDevice(available);
          setCameraActive(available);
        }
      })
      .catch((err) => {
        console.warn("Could not check camera devices:", err);
        if (isMounted) {
          setHasCameraDevice(false);
          setCameraActive(false);
        }
      });

    const handleDeviceChange = async () => {
      try {
        const cams = await AgoraRTC.getCameras();
        if (isMounted) {
          const available = Boolean(cams && cams.length > 0);
          setHasCameraDevice(available);
          if (!available) {
            setCameraActive(false);
          }
        }
      } catch (e) {
        console.warn("Error checking camera devices on change:", e);
      }
    };

    AgoraRTC.onCameraChanged = handleDeviceChange;
    return () => {
      isMounted = false;
      AgoraRTC.onCameraChanged = undefined;
    };
  }, []);

  // Agora Hooks (Audio always initialized; Camera initialized ONLY when camera device exists and is active)
  const { localMicrophoneTrack } = useLocalMicrophoneTrack(true);
  const localMicTrackRef = useRef(localMicrophoneTrack);
  useEffect(() => {
    localMicTrackRef.current = localMicrophoneTrack;
  }, [localMicrophoneTrack]);

  const { localCameraTrack, error: cameraError } = useLocalCameraTrack(
    hasCameraDevice && cameraActive
  );

  useEffect(() => {
    if (cameraError) {
      console.warn("Camera track error:", cameraError);
      setHasCameraDevice(false);
      setCameraActive(false);
    }
  }, [cameraError]);

  const remoteUsers = useRemoteUsers();
  const remoteUsersRef = useRef(remoteUsers);
  useEffect(() => {
    remoteUsersRef.current = remoteUsers;
  }, [remoteUsers]);
  const primaryRemoteUser = remoteUsers[0];

  // Dynamic Patient Name detection
  const dynamicPatientName =
    patientName ||
    videoCallSession?.patient_name ||
    searchParams.get("patient_name") ||
    searchParams.get("patient") ||
    searchParams.get("name") ||
    (primaryRemoteUser ? `Patient (${primaryRemoteUser.uid})` : "John Carter");
  const [joinedCallData, setJoinedCallData] = useState<any>(null);

  // Global Profile Image & Display Name States
  const [therapistImgUrl, setTherapistImgUrl] = useState<string>(
    DEFAULT_PROFILE_IMAGE
  );
  const [therapistDisplayName, setTherapistDisplayName] = useState<string>("");
  const [patientImgUrl, setPatientImgUrl] = useState<string>(
    DEFAULT_PROFILE_IMAGE
  );
  const [patientDisplayName, setPatientDisplayName] = useState<string>("");

  const handleTherapistProfileImageError = (
    event: React.SyntheticEvent<HTMLImageElement>
  ) => {
    event.currentTarget.onerror = null;
    event.currentTarget.src = DEFAULT_PROFILE_IMAGE;
    setTherapistImgUrl(DEFAULT_PROFILE_IMAGE);
  };

  const handlePatientProfileImageError = (
    event: React.SyntheticEvent<HTMLImageElement>
  ) => {
    event.currentTarget.onerror = null;
    event.currentTarget.src = DEFAULT_PROFILE_IMAGE;
    setPatientImgUrl(DEFAULT_PROFILE_IMAGE);
  };

  // Firebase Real-time Chat States
  const [chatMessages, setChatMessages] = useState<FirebaseChatMessage[]>([]);
  const [chatInputText, setChatInputText] = useState<string>("");
  const chatTimelineRef = useRef<HTMLDivElement>(null);

  // Call Leave / End States
  const [showLeavePopup, setShowLeavePopup] = useState<boolean>(false);
  const [isEndingCall, setIsEndingCall] = useState<boolean>(false);
  const [isCallEnded, setIsCallEnded] = useState<boolean>(false);
  const pendingDestinationRef = useRef<string | null>(null);
  const isCallActive = Boolean(!isCallEnded);

  // Extract raw session ID
  const rawSessionId =
    therapySessionId ||
    videoCallSession?.therapy_session_id ||
    searchParams.get("therapy_session_id") ||
    searchParams.get("session_id") ||
    searchParams.get("id");

  // Audio recording & Speech recognition for ongoing video call transcript
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const localMicStreamRef = useRef<MediaStream | null>(null);
  const transcriptTextRef = useRef<string>("");
  const finalTranscriptRef = useRef<string>("");
  const [transcriptText, setTranscriptText] = useState<string>(
    "Session audio recording transcript."
  );
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const mixAudioContextRef = useRef<AudioContext | null>(null);
  const mixDestinationRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const localAudioSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const remoteAudioSourcesRef = useRef<Map<string, MediaStreamAudioSourceNode>>(
    new Map()
  );
  const remoteAudioElementsRef = useRef<Map<string, HTMLAudioElement>>(
    new Map()
  );
  const connectedRemoteAudioIdsRef = useRef<Set<string>>(new Set());

  // Initialize Call Status in Firestore
  const activeSessionId = String(
    rawSessionId ??
    therapySessionId ??
    videoCallSession?.therapy_session_id ??
    searchParams.get("therapy_session_id") ??
    searchParams.get("session_id") ??
    searchParams.get("id") ??
    ""
  ).trim();
  const [callStatus, setCallStatus] = useState<"ongoing" | "ended">("ongoing");
  const [isEndingVideoCall, setIsEndingVideoCall] = useState(false);
  // SHIVM NEW CHANGE START
  const [isCallEndedView, setIsCallEndedView] = useState(false);
  // SHIVM NEW CHANGE END
  const rightSidebarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (rightSidebarRef.current) {
      (rightSidebarRef.current as any).inert = isCallEndedView;
    }
  }, [isCallEndedView]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      (window as any).__onybaCallAlreadyEnded = false;
    }
    return () => {
      if (typeof window !== "undefined") {
        delete (window as any).__onybaCallAlreadyEnded;
      }
    };
  }, []);

  const sessionRef = useRef<DocumentReference | null>(null);
  const hasTriggeredEndRef = useRef(false);
  const isEndingCallRef = useRef(false);
  const suppressOnEndCallRedirectRef = useRef(false);
  const skipBeforeUnloadRef = useRef(false);
  // SHIVM NEW CHANGE START
  const pendingRecordingRef = useRef<{ blob: Blob; transcript: string } | null>(null);
  const hasUploadedRecordingRef = useRef(false);
  const recordingUploadPromiseRef = useRef<Promise<void> | null>(null);
  const executeRecordingUploadRef = useRef<
    ((blob: Blob, transcriptToSend: string) => Promise<unknown>) | null
  >(null);
  const isSpeechStoppedRef = useRef(false);
  const accumulatedSpeechRef = useRef("");
  // SHIVM NEW CHANGE END

  useEffect(() => {
    if (!activeSessionId) {
      sessionRef.current = null;
      return;
    }

    let isMounted = true;
    // SHIVM NEW CHANGE START
    // Jab tak initializeCall khatam na ho, purane "ended" snapshots ignore honge
    let initReady = false;
    // SHIVM NEW CHANGE END
    hasTriggeredEndRef.current = false;
    isEndingCallRef.current = false;
    // SHIVM NEW CHANGE START
    pendingRecordingRef.current = null;
    hasUploadedRecordingRef.current = false;
    recordingUploadPromiseRef.current = null;
    isSpeechStoppedRef.current = false;
    accumulatedSpeechRef.current = "";
    // SHIVM NEW CHANGE END

    const callDocRef = doc(db, "video_session_calls", activeSessionId);
    sessionRef.current = callDocRef;

    const initializeCall = async () => {
      try {
        await runTransaction(db, async (transaction) => {
          const snapshot = await transaction.get(callDocRef);

          if (!snapshot.exists()) {
            const therapistId =
              parsedUser?.user?.id || videoCallSession?.therapist_uid || "";

            transaction.set(callDocRef, {
              status: "ongoing",
              ...(therapistId ? { therapist_id: String(therapistId) } : {}),
              createdAt: serverTimestamp(),
            });
            // SHIVM NEW CHANGE START
          } else if (
            snapshot.data()?.status === "ended" &&
            !hasTherapistEnded(activeSessionId)
          ) {
            // Therapist ne khud end nahi kiya -> call ko wapas ongoing karo
            transaction.update(callDocRef, {
              status: "ongoing",
              updatedAt: serverTimestamp(),
            });
            // SHIVM NEW CHANGE END
          }
        });
      } catch (error) {
        console.error("Firestore initialization failed:", error);
      } finally {
        initReady = true;
      }
    };

    initializeCall();

    const unsubscribe = onSnapshot(
      callDocRef,
      (snapshot) => {
        if (!isMounted || !snapshot.exists()) return;

        const status = snapshot.data()?.status;

        if (status === "ended") {
          // SHIVM NEW CHANGE START
          // Sirf shuruaat ke purane "ended" status ko ignore karo.
          // Init ke baad aane wala "ended" (kahin se bhi) pehle ki tarah kaam karega.
          if (!initReady && !hasTherapistEnded(activeSessionId)) {
            return;
          }
          // SHIVM NEW CHANGE END

          setCallStatus("ended");
          if (suppressOnEndCallRedirectRef.current) {
            return;
          }
          setIsCallEnded(true);
          setIsEndingCall(false);
          isEndingCallRef.current = true;

          if (!hasTriggeredEndRef.current) {
            hasTriggeredEndRef.current = true;
            onEndCall?.();
          }
        } else if (status === "ongoing") {
          setCallStatus("ongoing");
        }
      },
      (error) => {
        console.error("Firestore listener error:", error);
      }
    );

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [activeSessionId]);

  const recognitionRef = useRef<any>(null);

  const cleanupAudioMix = useCallback(() => {
    try {
      if (localAudioSourceRef.current) {
        try {
          localAudioSourceRef.current.disconnect();
        } catch (e) { }
        localAudioSourceRef.current = null;
      }

      remoteAudioSourcesRef.current.forEach((source) => {
        try {
          source.disconnect();
        } catch (e) { }
      });
      remoteAudioSourcesRef.current.clear();

      remoteAudioElementsRef.current.forEach((audioEl) => {
        try {
          audioEl.pause();
          audioEl.srcObject = null;
        } catch (e) { }
      });
      remoteAudioElementsRef.current.clear();
      connectedRemoteAudioIdsRef.current.clear();

      if (audioStreamRef.current) {
        audioStreamRef.current.getTracks().forEach((track) => {
          if (track.readyState !== "ended") track.stop();
        });
        audioStreamRef.current = null;
      }

      if (localMicStreamRef.current) {
        localMicStreamRef.current.getTracks().forEach((track) => {
          if (track.readyState !== "ended") track.stop();
        });
        localMicStreamRef.current = null;
      }

      const context = mixAudioContextRef.current;
      mixAudioContextRef.current = null;
      mixDestinationRef.current = null;
      if (context && context.state !== "closed") {
        void context.close().catch(() => { });
      }
    } catch (err) {
      console.error("Audio mix cleanup failed:", err);
    }
  }, []);

  const connectRemoteUsersToMix = useCallback((users: typeof remoteUsers) => {
    const audioCtx = mixAudioContextRef.current;
    const destination = mixDestinationRef.current;
    if (!audioCtx || !destination || audioCtx.state === "closed") return;

    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => { });
    }

    users.forEach((user) => {
      const track = user.audioTrack?.getMediaStreamTrack?.();
      if (!track || track.readyState !== "live") return;
      const trackKey = `${user.uid}_${track.id}`;
      if (!connectedRemoteAudioIdsRef.current.has(trackKey)) {
        try {
          const remoteStream = new MediaStream([track]);

          // Force Chromium WebRTC audio decoder to pump frames into MediaStreamAudioSourceNode
          const hiddenSink = new Audio();
          hiddenSink.srcObject = remoteStream;
          hiddenSink.muted = true;
          hiddenSink.autoplay = true;
          void hiddenSink.play().catch(() => { });
          remoteAudioElementsRef.current.set(trackKey, hiddenSink);

          const remoteSource = audioCtx.createMediaStreamSource(remoteStream);
          const remoteGain = audioCtx.createGain();
          remoteGain.gain.value = 1.5;
          remoteSource.connect(remoteGain);
          remoteGain.connect(destination);

          remoteAudioSourcesRef.current.set(trackKey, remoteSource);
          connectedRemoteAudioIdsRef.current.add(trackKey);
          console.log("🔊 Connected remote user audio to mix:", {
            trackKey,
            muted: track.muted,
            enabled: track.enabled,
            readyState: track.readyState,
            audioCtxState: audioCtx.state,
          });
        } catch (err) {
          console.warn("Failed to connect remote audio track:", err);
        }
      }
    });
  }, []);

  const startAudioAndTranscriptCapture = useCallback(
    async (isCancelled?: () => boolean) => {
      try {
        if (
          typeof window === "undefined" ||
          !navigator.mediaDevices?.getUserMedia ||
          typeof MediaRecorder === "undefined"
        ) {
          return;
        }
        if (mediaRecorderRef.current?.state === "recording") return;

        cleanupAudioMix();

        // 1. Local Mic access lo (fallback to Agora's mic track if getUserMedia fails)
        let localStream: MediaStream;
        let micSource = "getUserMedia";
        try {
          localStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        } catch (micErr) {
          console.warn("getUserMedia failed, trying Agora mic track:", micErr);
          const agoraTrack = localMicTrackRef.current?.getMediaStreamTrack?.();
          if (!agoraTrack || agoraTrack.readyState !== "live") {
            throw micErr;
          }
          micSource = "agoraTrack.clone";
          localStream = new MediaStream([agoraTrack.clone()]);
        }
        if (isCancelled?.()) {
          localStream.getTracks().forEach((track) => track.stop());
          return;
        }
        localMicStreamRef.current = localStream;
        console.log("🎙️ Recording mic stream ready:", {
          micSource,
          tracks: localStream.getAudioTracks().map((t) => ({
            label: t.label,
            enabled: t.enabled,
            muted: t.muted,
            readyState: t.readyState,
          })),
        });

        // 2. AudioContext setup karo (Local + Remote two-way mixing ke liye)
        let recordStream: MediaStream = localStream;
        try {
          const AudioCtx =
            window.AudioContext || (window as any).webkitAudioContext;
          if (AudioCtx) {
            const audioCtx = new AudioCtx();
            if (audioCtx.state === "suspended") {
              await audioCtx.resume().catch(() => { });
            }
            const destination = audioCtx.createMediaStreamDestination();
            const localSource = audioCtx.createMediaStreamSource(localStream);
            localSource.connect(destination);
            localAudioSourceRef.current = localSource;

            mixAudioContextRef.current = audioCtx;
            mixDestinationRef.current = destination;
            connectedRemoteAudioIdsRef.current.clear();
            remoteAudioSourcesRef.current.clear();

            // Connect any remote users already in the call
            connectRemoteUsersToMix(remoteUsersRef.current);
            recordStream = destination.stream;
          }
        } catch (mixErr) {
          console.warn(
            "AudioContext mixing failed, falling back to localStream:",
            mixErr
          );
          recordStream = localStream;
        }
        audioStreamRef.current = recordStream;

        // 3. Mixed stream ko MediaRecorder mein pass karo
        const supportedMimeTypes = [
          "audio/webm;codecs=opus",
          "audio/webm",
          "audio/mp4",
        ];
        const selectedMimeType = supportedMimeTypes.find((mimeType) =>
          MediaRecorder.isTypeSupported(mimeType)
        );
        const mediaRecorder = selectedMimeType
          ? new MediaRecorder(recordStream, { mimeType: selectedMimeType })
          : new MediaRecorder(recordStream);
        mediaRecorderRef.current = mediaRecorder;
        audioChunksRef.current = [];
        console.log("🔴 MediaRecorder initialized:", {
          mimeType: mediaRecorder.mimeType,
          state: mediaRecorder.state,
          mixedTracks: recordStream.getAudioTracks().length,
        });

        mediaRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            audioChunksRef.current.push(e.data);
            console.log("Chunk aaya:", e.data.size, "bytes");
          }
        };

        mediaRecorder.onerror = (event: any) => {
          console.error("MediaRecorder error:", event?.error || event);
        };

        mediaRecorder.onstop = () => {
          const mimeType = mediaRecorder.mimeType || "audio/webm";
          const finalBlob = new Blob(audioChunksRef.current, {
            type: mimeType,
          });
          setAudioBlob(finalBlob);
          console.log(
            "✅ Final Audio Blob:",
            finalBlob.size,
            "bytes, chunks:",
            audioChunksRef.current.length,
            "type:",
            finalBlob.type
          );
          cleanupAudioMix();
        };

        mediaRecorder.start(1000); // Har 1 sec me chunk capture karega

        // 4. Live Speech-to-Text (Sirf local mic ke liye kaam karega)
        const SpeechRecognition =
          (window as any).SpeechRecognition ||
          (window as any).webkitSpeechRecognition;

        if (SpeechRecognition) {
          // SHIVM NEW CHANGE START
          isSpeechStoppedRef.current = false;
          const recognition = new SpeechRecognition();
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.lang = "en-US";

          recognition.onresult = (event: any) => {
            let interimText = "";
            let finalizedChunk = "";
            for (let i = event.resultIndex; i < event.results.length; i++) {
              const phrase = event.results[i][0].transcript;
              if (event.results[i].isFinal) {
                finalizedChunk += phrase + " ";
              } else {
                interimText += phrase;
              }
            }
            if (finalizedChunk) {
              accumulatedSpeechRef.current = `${accumulatedSpeechRef.current} ${finalizedChunk}`.trim();
            }
            const combined = `${accumulatedSpeechRef.current} ${interimText}`.trim();
            if (combined) {
              transcriptTextRef.current = combined;
              finalTranscriptRef.current = combined;
              setTranscriptText(combined);
            }
          };

          recognition.onerror = (err: any) => {
            console.warn("Speech error:", err?.error);
          };

          recognition.onend = () => {
            if (!isCancelled?.() && !isSpeechStoppedRef.current && !isEndingCallRef.current) {
              try {
                recognition.start();
              } catch {
                // Ignore if already started or browser disallowed restart
              }
            }
          };

          recognition.start();
          recognitionRef.current = recognition;
          // SHIVM NEW CHANGE END
        }
      } catch (err) {
        console.error("Mic / Audio Mix Error:", err);
        cleanupAudioMix();
      }
    },
    [cleanupAudioMix, connectRemoteUsersToMix]
  );

  // Connect remote users' audio tracks dynamically whenever they join or publish audio
  useEffect(() => {
    connectRemoteUsersToMix(remoteUsers);
  }, [remoteUsers, connectRemoteUsersToMix]);

  // Poll remoteUsers every 500ms while recording so late Agora audioTracks are never missed
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      if (mediaRecorderRef.current?.state === "recording") {
        connectRemoteUsersToMix(remoteUsersRef.current);
      }
    }, 500);
    return () => window.clearInterval(intervalId);
  }, [connectRemoteUsersToMix]);

  // Ensure suspended AudioContext resumes on first user interaction
  useEffect(() => {
    const resumeCtx = () => {
      if (mixAudioContextRef.current?.state === "suspended") {
        mixAudioContextRef.current.resume().catch(() => { });
      }
    };
    window.addEventListener("pointerdown", resumeCtx);
    window.addEventListener("keydown", resumeCtx);
    return () => {
      window.removeEventListener("pointerdown", resumeCtx);
      window.removeEventListener("keydown", resumeCtx);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void startAudioAndTranscriptCapture(() => cancelled);

    return () => {
      cancelled = true;
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        try {
          mediaRecorderRef.current.stop();
        } catch (e) { }
      }
      // SHIVM NEW CHANGE START
      isSpeechStoppedRef.current = true;
      // SHIVM NEW CHANGE END
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch (e) { }
      }
      if (audioStreamRef.current) {
        audioStreamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, [startAudioAndTranscriptCapture]);

  // Retry starting audio capture once Agora mic track is ready if initial mount attempt failed
  useEffect(() => {
    if (
      localMicrophoneTrack &&
      !isCallEnded &&
      mediaRecorderRef.current?.state !== "recording"
    ) {
      void startAudioAndTranscriptCapture();
    }
  }, [localMicrophoneTrack, isCallEnded, startAudioAndTranscriptCapture]);

  const getRecordingData = useCallback(async (): Promise<{
    blob: Blob;
    transcript: string;
  }> => {
    // SHIVM NEW CHANGE START
    isSpeechStoppedRef.current = true;
    // SHIVM NEW CHANGE END
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (e) { }
    }

    let finalBlob: Blob;

    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      const recorder = mediaRecorderRef.current;
      finalBlob = await new Promise<Blob>((resolve) => {
        let resolved = false;
        const finish = () => {
          if (resolved) return;
          resolved = true;
          if (audioStreamRef.current) {
            audioStreamRef.current.getTracks().forEach((track) => track.stop());
          }
          const mimeType = recorder.mimeType || "audio/webm";
          const blob = new Blob(audioChunksRef.current, { type: mimeType });
          console.log(
            "getRecordingData finalBlob:",
            blob.size,
            "bytes, chunks:",
            audioChunksRef.current.length,
            "type:",
            blob.type
          );
          setAudioBlob(blob);
          resolve(blob);
        };

        recorder.addEventListener("stop", finish, { once: true });
        setTimeout(finish, 3000);

        try {
          recorder.stop();
        } catch (e) {
          finish();
        }
      });
    } else {
      finalBlob =
        audioBlob || new Blob(audioChunksRef.current, { type: "audio/webm" });
      console.log(
        "getRecordingData (already inactive) blob:",
        finalBlob.size,
        "bytes, chunks:",
        audioChunksRef.current.length
      );
    }

    const finalText = (
      transcriptTextRef.current ||
      finalTranscriptRef.current ||
      transcriptText ||
      ""
    ).trim();

    return {
      blob: finalBlob,
      transcript: finalText || "Session audio recording transcript.",
    };
  }, [audioBlob, transcriptText]);

  // Expose getRecordingData globally so Header's EndSession modal can also fetch active recording
  useEffect(() => {
    if (typeof window !== "undefined") {
      (window as any).__onybaGetRecordingData = getRecordingData;
    }
    return () => {
      if (typeof window !== "undefined") {
        delete (window as any).__onybaGetRecordingData;
      }
    };
  }, [getRecordingData]);

  // Private Notes State & Rich Text Editor Handlers
  const [privateNotesText, setPrivateNotesText] = useState<string>("");
  const [isSubmittingPrivateNotes, setIsSubmittingPrivateNotes] =
    useState<boolean>(false);
  const [isNotesExpanded, setIsNotesExpanded] = useState<boolean>(false);
  const [isVideoZoomed, setIsVideoZoomed] = useState<boolean>(false);
  const videoPanelRef = useRef<HTMLDivElement>(null);
  const privateNotesEditorRef = useRef<HTMLDivElement>(null);

  const toggleZoomScreen = useCallback(() => {
    setIsVideoZoomed((prev) => {
      const next = !prev;
      if (next) {
        const elem = videoPanelRef.current;
        if (elem) {
          if (elem.requestFullscreen) {
            elem.requestFullscreen().catch(() => { });
          } else if ((elem as any).webkitRequestFullscreen) {
            (elem as any).webkitRequestFullscreen();
          } else if ((elem as any).msRequestFullscreen) {
            (elem as any).msRequestFullscreen();
          }
        }
      } else if (
        typeof document !== "undefined" &&
        (document.fullscreenElement ||
          (document as any).webkitFullscreenElement)
      ) {
        if (document.exitFullscreen) {
          document.exitFullscreen().catch(() => { });
        } else if ((document as any).webkitExitFullscreen) {
          (document as any).webkitExitFullscreen();
        }
      }

      setTimeout(() => {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("resize"));
        }
      }, 150);
      return next;
    });
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const isFull = Boolean(
        document.fullscreenElement || (document as any).webkitFullscreenElement
      );
      setIsVideoZoomed(isFull);
      setTimeout(() => {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("resize"));
        }
      }, 150);
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isVideoZoomed) {
        toggleZoomScreen();
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener(
        "webkitfullscreenchange",
        handleFullscreenChange
      );
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isVideoZoomed, toggleZoomScreen]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (isVideoZoomed) {
      document.body.classList.add("video-zoomed-active");
    } else {
      document.body.classList.remove("video-zoomed-active");
    }
    return () => {
      document.body.classList.remove("video-zoomed-active");
    };
  }, [isVideoZoomed]);

  const execNotesCommand = (command: string, value?: string) => {
    document.execCommand(command, false, value);
    if (privateNotesEditorRef.current) {
      privateNotesEditorRef.current.focus();
      setPrivateNotesText(privateNotesEditorRef.current.innerHTML);
    }
  };

  const clearPrivateNotes = () => {
    setPrivateNotesText("");
    if (privateNotesEditorRef.current) {
      privateNotesEditorRef.current.innerHTML = "";
    }
  };

  const handleSavePrivateNotes = async () => {
    if (!rawSessionId) {
      toast.error("Session ID is required to save notes.");
      return;
    }

    setIsSubmittingPrivateNotes(true);
    try {
      const payload = {
        session_id: String(rawSessionId),
        type: "private",
        notes: privateNotesText,
      };

      const response = await requestApi({
        endpoint: "/api/submit-notes",
        method: "POST",
        data: payload,
        isFormData: false,
      });

      if (response && (response.success || response.status)) {
        toast.success("Private notes submitted successfully!");
      } else {
        toast.error(response?.message || "Failed to submit private notes.");
      }
    } catch (err: any) {
      console.error("Error submitting private notes:", err);
      toast.error(
        err?.response?.data?.message ||
        err?.message ||
        "Error submitting private notes"
      );
    } finally {
      setIsSubmittingPrivateNotes(false);
    }
  };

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
        const notes =
          data.therapist_private_notes ||
          data.private_notes ||
          data.therapist_notes ||
          data.notes ||
          "";
        if (notes) {
          setPrivateNotesText(notes);
          if (privateNotesEditorRef.current) {
            privateNotesEditorRef.current.innerHTML = notes;
          }
        }
      }
    } catch (err) {
      console.error("Error fetching session details in VideoConfrence:", err);
    }
  }, [rawSessionId]);

  useEffect(() => {
    fetchSessionDetails();
  }, [fetchSessionDetails]);

  useEffect(() => {
    if (
      privateNotesEditorRef.current &&
      privateNotesText &&
      !privateNotesEditorRef.current.innerHTML
    ) {
      privateNotesEditorRef.current.innerHTML = privateNotesText;
    }
  }, [privateNotesText]);

  // Documents & Attachments States
  const [docTab, setDocTab] = useState<"therapist" | "patient">("therapist");
  const [therapistDocuments, setTherapistDocuments] = useState<any[]>([]);
  const [patientDocuments, setPatientDocuments] = useState<any[]>([]);
  const [isUploadingDoc, setIsUploadingDoc] = useState<boolean>(false);
  const [isFetchingDocs, setIsFetchingDocs] = useState<boolean>(false);
  const docFileInputRef = useRef<HTMLInputElement>(null);

  const fetchSessionDocuments = useCallback(async () => {
    const sessionId =
      therapySessionId ||
      videoCallSession?.therapy_session_id ||
      searchParams.get("therapy_session_id") ||
      searchParams.get("session_id") ||
      searchParams.get("id");

    if (!sessionId) return;

    setIsFetchingDocs(true);
    try {
      const response = await requestApi({
        endpoint: `get-session-documents/${sessionId}`,
        method: "POST",
      });

      const docData =
        response?.data?.documents ||
        response?.data ||
        response?.documents ||
        response;
      if (docData) {
        const therapistDocs = getDocList(
          docData.therapist_document ||
          docData.shared_by_therapist ||
          docData.therapist_documents
        );
        const patientDocs = getDocList(
          docData.patient_document ||
          docData.shared_by_patient ||
          docData.patient_documents
        );
        setTherapistDocuments(therapistDocs);
        setPatientDocuments(patientDocs);
      }
    } catch (err) {
      console.error("Error fetching session documents in VideoConfrence:", err);
    } finally {
      setIsFetchingDocs(false);
    }
  }, [therapySessionId, videoCallSession, searchParams]);

  useEffect(() => {
    fetchSessionDocuments();
  }, [fetchSessionDocuments]);

  const handleDocumentUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || !rawSessionId) return;

    setIsUploadingDoc(true);
    try {
      const parsedSessionId = parseInt(String(rawSessionId), 10);
      const formData = new FormData();
      formData.append("session_id", parsedSessionId.toString());
      formData.append("type", "therapist");
      formData.append("document", file);

      let authToken: string | undefined;
      try {
        const savedDetails = localStorage.getItem("loginUser");
        const parsed = savedDetails ? JSON.parse(savedDetails) : null;
        authToken = parsed?.token;
      } catch (err) {
        console.error("Error reading token:", err);
      }

      const res = await axios.post("/api/upload-session-documents", formData, {
        headers: {
          Accept: "*/*",
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
      });

      const response = res.data;

      if (
        response &&
        (response.success || response.code === 200 || response.status)
      ) {
        toast.success("Document uploaded successfully!");
        const extMatch = file.name.match(/\.([a-zA-Z0-9]+)$/);

        const uploadedFilePath = Array.isArray(response?.data)
          ? response.data[0]
          : response?.data?.file_url ||
          response?.data?.url ||
          response?.data?.document;

        const uploadedDocObj = {
          id: Date.now(),
          file_name: file.name,
          file_type: extMatch ? extMatch[1].toUpperCase() : "DOC",
          file_url: uploadedFilePath || URL.createObjectURL(file),
        };

        setTherapistDocuments((prev) => [...prev, uploadedDocObj]);
        fetchSessionDocuments();
      } else {
        toast.error(response?.message || "Failed to upload document.");
      }
    } catch (err: any) {
      console.error("Error uploading document in VideoConference:", err);
      toast.error(
        err?.response?.data?.message ||
        err?.message ||
        "Error uploading document"
      );
    } finally {
      setIsUploadingDoc(false);
      if (e.target) e.target.value = "";
    }
  };

  const chatChannelName = `session_${rawSessionId}`;

  const getMsgTime = (msg: FirebaseChatMessage): number => {
    const extractMs = (val: any): number => {
      if (val === null || val === undefined) return 0;

      if (typeof val?.toMillis === "function") {
        try {
          const res = val.toMillis();
          if (typeof res === "number" && !isNaN(res) && res > 0) return res;
        } catch (e) { }
      }
      if (typeof val?.toDate === "function") {
        try {
          const d = val.toDate();
          if (d && !isNaN(d.getTime())) return d.getTime();
        } catch (e) { }
      }

      if (
        typeof val?.seconds === "number" &&
        !isNaN(val.seconds) &&
        val.seconds > 0
      ) {
        return val.seconds * 1000;
      }

      if (typeof val === "number" && !isNaN(val) && val > 0) {
        if (val < 1e11) return val * 1000;
        return val;
      }

      if (typeof val === "string" && val.trim() !== "") {
        const parsed = new Date(val).getTime();
        if (
          !isNaN(parsed) &&
          parsed > 0 &&
          new Date(parsed).getFullYear() > 1970
        ) {
          return parsed;
        }
      }

      return 0;
    };

    const candidateFields = [
      msg.timestamp,
      msg.created_at,
      (msg as any).createdAt,
      (msg as any).time,
      (msg as any).date,
      (msg as any).sentAt,
    ];

    for (const field of candidateFields) {
      const ms = extractMs(field);
      if (ms > 0) return ms;
    }

    return 0;
  };

  useEffect(() => {
    if (!db || !chatChannelName) return;

    const messagesCollection = collection(
      db,
      "chats",
      chatChannelName,
      "messages"
    );

    const unsubscribe = onSnapshot(
      messagesCollection,
      (snapshot) => {
        const msgs: FirebaseChatMessage[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          msgs.push({ id: docSnap.id, ...data });

          const isPatientSender =
            data.senderId?.startsWith("patient") ||
            data.sender_type === "patient" ||
            data.sender_type === "client";

          if (isPatientSender && data.seen === false && docSnap.id) {
            try {
              updateDoc(
                doc(db, "chats", chatChannelName, "messages", docSnap.id),
                { seen: true }
              );
            } catch (err) {
              console.error("Error updating seen status:", err);
            }
          }
        });

        msgs.sort((a, b) => getMsgTime(a) - getMsgTime(b));
        setChatMessages(msgs);
      },
      (err) => {
        console.error("Firebase chat snapshot listener error:", err);
      }
    );

    return () => unsubscribe();
  }, [chatChannelName]);

  useEffect(() => {
    if (chatTimelineRef.current) {
      chatTimelineRef.current.scrollTop = chatTimelineRef.current.scrollHeight;
    }
  }, [chatMessages]);

  const handleSendChatMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const textToSend = chatInputText.trim();
    if (!textToSend || !db || !chatChannelName) return;

    try {
      const messagesCollection = collection(
        db,
        "chats",
        chatChannelName,
        "messages"
      );
      setChatInputText("");
      const therapistId = parsedUser?.user?.id || videoCallSession?.uid || "";
      const currentSenderId = therapistId
        ? `therapist_${therapistId}`
        : "therapist";

      await addDoc(messagesCollection, {
        message: textToSend,
        text: textToSend,
        senderId: currentSenderId,
        receiverId: "patient",
        seen: false,
        timestamp: Date.now(),
        sender: doctorFullName || "Doctor",
        sender_name: doctorFullName || "Doctor",
        sender_type: "therapist",
        sender_id: therapistId || "therapist",
        created_at: new Date().toISOString(),
      });
    } catch (err) {
      console.error("Error sending message to Firebase Firestore:", err);
    }
  };

  const formatChatTime = (msg: FirebaseChatMessage): string => {
    const ms = getMsgTime(msg);

    if (ms > 0) {
      const d = new Date(ms);

      if (!isNaN(d.getTime()) && d.getFullYear() > 1970) {
        return d.toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        });
      }
    }

    const candidateFields = [
      msg.timestamp,
      msg.created_at,
      (msg as any).createdAt,
      (msg as any).time,
      (msg as any).date,
    ];

    for (const field of candidateFields) {
      if (typeof field === "string") {
        const value = field.trim();

        const match = value.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?$/i);

        if (match) {
          let hour = Number(match[1]);
          const minute = match[2];
          const second = match[3] || "00";
          const period = match[4]?.toUpperCase();

          if (period) {
            if (hour < 1 || hour > 12) continue;
            if (period === "PM" && hour !== 12) hour += 12;
            if (period === "AM" && hour === 12) hour = 0;
          } else if (hour > 23) {
            continue;
          }

          return `${String(hour).padStart(2, "0")}:${minute}:${second}`;
        }
      }
    }

    return "";
  };

  useEffect(() => {
    const notifyCallJoined = async () => {
      try {
        const sessionId =
          therapySessionId || videoCallSession.therapy_session_id || "";

        if (!sessionId) return;

        const res = await requestApi({
          endpoint: "therapist-call-joined",
          method: "POST",
          data: { therapy_session_id: sessionId },
          isFormData: false,
        });
        if (res && (res.success || res.code === 200) && res.data) {
          setJoinedCallData(res.data);
          if (typeof window !== "undefined") {
            window.localStorage.setItem(
              `call_joined_${sessionId}`,
              JSON.stringify(res.data)
            );
            window.dispatchEvent(
              new CustomEvent("callJoinedUpdated", { detail: res.data })
            );
          }
        }
      } catch (err) {
        console.error("therapist-call-joined API call error:", err);
      }
    };

    notifyCallJoined();
  }, [therapySessionId, videoCallSession]);

  useEffect(() => {
    const getFullImgUrl = (
      imgRelPath: unknown,
      fallback: string = DEFAULT_PROFILE_IMAGE
    ) => {
      let trimmed = "";
      if (typeof imgRelPath === "string") {
        trimmed = imgRelPath.trim();
      } else if (imgRelPath && typeof imgRelPath === "object") {
        const image = imgRelPath as Record<string, unknown>;
        const source = image.url || image.src;
        trimmed = typeof source === "string" ? source.trim() : "";
      }

      if (!trimmed) return fallback;
      if (
        trimmed.startsWith("http://") ||
        trimmed.startsWith("https://") ||
        trimmed.startsWith("data:")
      ) {
        return trimmed;
      }
      return `${Base_image_url.replace(/\/+$/, "")}/${trimmed.replace(
        /^\/+/,
        ""
      )}`;
    };

    const therapistData = joinedCallData?.therapist;
    const patientData = joinedCallData?.patient;

    const tName = therapistData?.name
      ? `Dr. ${therapistData.name} ${therapistData.surname_one || ""}`.trim() +
      " (Host)"
      : `${doctorFullName} (Host)`;

    const tImg = therapistData?.profile_image
      ? getFullImgUrl(therapistData.profile_image, doctorProfileImgUrl)
      : doctorProfileImgUrl;

    const pName = patientData?.name
      ? `${patientData.name} ${patientData.surname_one || ""}`.trim()
      : dynamicPatientName || "Patient";

    const pImg = patientData?.profile_image
      ? getFullImgUrl(
        patientData.profile_image,
        DEFAULT_PROFILE_IMAGE
      )
      : DEFAULT_PROFILE_IMAGE;

    setTherapistDisplayName(tName);
    setTherapistImgUrl(tImg);
    setPatientDisplayName(pName);
    setPatientImgUrl(pImg);
  }, [joinedCallData, doctorFullName, doctorProfileImgUrl, dynamicPatientName]);

  // Join Agora Channel
  useJoin({
    appid: appIdToUse,
    channel: channel_name,
    token: token || null,
    uid: videoCallSession.uid ? Number(videoCallSession.uid) : null,
  });

  // Publish Audio & Video Tracks independently
  usePublish([localMicrophoneTrack], Boolean(localMicrophoneTrack));
  usePublish(
    [localCameraTrack],
    Boolean(localCameraTrack && hasCameraDevice && cameraActive)
  );

  const executeRecordingUpload = async (
    blob: Blob,
    transcriptToSend: string
  ) => {
    const sessionId =
      activeSessionId ||
      rawSessionId ||
      therapySessionId ||
      videoCallSession.therapy_session_id ||
      searchParams.get("therapy_session_id") ||
      searchParams.get("session_id") ||
      searchParams.get("id") ||
      "";

    if (!blob || blob.size === 0) {
      throw new Error("Recorded audio blob is empty (0 bytes)");
    }

    const audioFile = new File(
      [blob],
      `session_recording_${sessionId}_${Date.now()}.webm`,
      {
        type: "audio/webm",
      }
    );

    const textToSend = (
      transcriptToSend || "Session audio recording transcript."
    ).trim();

    const formData = new FormData();
    formData.append("therapy_session_id", String(sessionId));
    formData.append("session_recording_url", audioFile);
    // SHIVM NEW CHANGE START
    formData.append("session_recording_text", textToSend);
    // SHIVM NEW CHANGE END
    formData.append("transcript", textToSend);

    let authToken: string | undefined;
    try {
      const savedDetails = localStorage.getItem("loginUser");
      const parsed = savedDetails ? JSON.parse(savedDetails) : null;
      authToken = parsed?.token;
    } catch (err) {
      console.error("Error reading token:", err);
    }

    const uploadUrl = "/api/store-session-recording";
    const blobUrl = URL.createObjectURL(blob);

    try {
      console.log("📤 [VideoConfrence] Uploading recording:", {
        url: uploadUrl,
        therapy_session_id: String(sessionId),
        fileName: audioFile.name,
        fileSizeBytes: audioFile.size,
        fileType: audioFile.type,
        blobUrl,
        transcript: textToSend,
        hasAuthToken: Boolean(authToken),
      });

      const res = await axios.post(uploadUrl, formData, {
        headers: {
          Accept: "*/*",
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
      });
      console.log("✅ [VideoConfrence] Upload response:", res.status, res.data);

      return res.data;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  };

  // SHIVM NEW CHANGE START
  const resolveCurrentSessionId = useCallback(
    () =>
      activeSessionId ||
      rawSessionId ||
      therapySessionId ||
      videoCallSession.therapy_session_id ||
      searchParams.get("therapy_session_id") ||
      searchParams.get("session_id") ||
      searchParams.get("id") ||
      "",
    [
      activeSessionId,
      rawSessionId,
      therapySessionId,
      videoCallSession.therapy_session_id,
      searchParams,
    ]
  );

  const stopLocalAgoraTracks = useCallback(() => {
    try {
      if (localMicrophoneTrack) {
        localMicrophoneTrack.stop();
        localMicrophoneTrack.close();
      }
      if (localCameraTrack) {
        localCameraTrack.stop();
        localCameraTrack.close();
      }
    } catch (trackError) {
      console.warn("Error stopping local Agora tracks:", trackError);
    }
  }, [localMicrophoneTrack, localCameraTrack]);

  // End Call locally without invoking therapist-end-call or uploading recording yet
  const endCallLocally = useCallback(async () => {
    const sessionId = resolveCurrentSessionId();
    // Therapist ne khud End Call kiya -> flag set
    if (sessionId) markTherapistEnded(String(sessionId));

    try {
      if (!pendingRecordingRef.current) {
        pendingRecordingRef.current = await getRecordingData();
      }
    } catch (recErr) {
      console.warn("Could not capture recording data on End Call:", recErr);
    }

    if (sessionId) {
      suppressOnEndCallRedirectRef.current = true;
      try {
        const callDocRef = doc(db, "video_session_calls", String(sessionId));
        await setDoc(
          callDocRef,
          { status: "ended", updatedAt: serverTimestamp() },
          { merge: true }
        );
      } catch (firebaseErr) {
        console.error("End Call -> Firebase status update error:", firebaseErr);
      }
    }

    stopLocalAgoraTracks();

    setCallStatus("ended");
    setIsCallEndedView(true);
    if (typeof window !== "undefined") {
      (
        window as unknown as { __onybaCallAlreadyEnded?: boolean }
      ).__onybaCallAlreadyEnded = true;
      window.dispatchEvent(
        new CustomEvent("therapistEndCallCompleted", {
          detail: { ended: true },
        })
      );
      window.dispatchEvent(
        new CustomEvent("sessionFormLocked", { detail: { locked: true } })
      );
    }
  }, [resolveCurrentSessionId, getRecordingData, stopLocalAgoraTracks]);

  // Executed from EndSession popup's End Session button: recording upload + Agora/Firebase/state cleanup
  const prepareVideoEndSessionCleanup = useCallback(async () => {
    const sessionId = resolveCurrentSessionId();
    setIsEndingVideoCall(true);
    // Therapist ne khud End Session kiya -> flag set
    if (sessionId) markTherapistEnded(String(sessionId));

    try {
      if (!hasUploadedRecordingRef.current) {
        if (!recordingUploadPromiseRef.current) {
          recordingUploadPromiseRef.current = (async () => {
            try {
              const recordingData =
                pendingRecordingRef.current || (await getRecordingData());
              pendingRecordingRef.current = recordingData;
              const recordedBlob = recordingData?.blob;
              const transcriptToUpload =
                recordingData?.transcript ||
                transcriptTextRef.current ||
                finalTranscriptRef.current ||
                "Session audio recording transcript.";

              if (sessionId && recordedBlob && recordedBlob.size > 0) {
                const uploadFn = executeRecordingUploadRef.current;
                const uploadRes = uploadFn
                  ? await uploadFn(recordedBlob, transcriptToUpload)
                  : null;
                console.log(
                  "End Session -> store-session-recording response:",
                  uploadRes
                );
              } else {
                console.warn("End Session -> skipping empty recording upload", {
                  sessionId,
                  size: recordedBlob?.size || 0,
                });
              }
              hasUploadedRecordingRef.current = true;
            } catch (uploadErr: unknown) {
              const err = uploadErr as {
                response?: { status?: number; data?: unknown };
                message?: string;
              };
              console.error("❌ [VideoConfrence] Upload failed:", {
                status: err?.response?.status,
                data: err?.response?.data,
                message: err?.message,
              });
              toast.error("Recording could not be uploaded. Ending the session anyway.");
            } finally {
              recordingUploadPromiseRef.current = null;
            }
          })();
        }
        await recordingUploadPromiseRef.current;
      }

      if (sessionId) {
        suppressOnEndCallRedirectRef.current = true;
        try {
          const callDocRef = doc(db, "video_session_calls", String(sessionId));
          await setDoc(
            callDocRef,
            { status: "ended", updatedAt: serverTimestamp() },
            { merge: true }
          );
        } catch (firebaseErr) {
          console.error("End Session -> Firebase status update error:", firebaseErr);
        }
      }

      stopLocalAgoraTracks();

      skipBeforeUnloadRef.current = true;
      suppressOnEndCallRedirectRef.current = true;
      hasTriggeredEndRef.current = true;
      isEndingCallRef.current = true;
      setCallStatus("ended");
      setIsCallEnded(true);
      setIsCallEndedView(true);

      if (typeof window !== "undefined") {
        (
          window as unknown as { __onybaCallAlreadyEnded?: boolean }
        ).__onybaCallAlreadyEnded = true;
        window.dispatchEvent(
          new CustomEvent("therapistEndCallCompleted", {
            detail: { ended: true },
          })
        );
        window.dispatchEvent(
          new CustomEvent("sessionFormLocked", { detail: { locked: true } })
        );
      }
    } finally {
      setIsEndingVideoCall(false);
    }
  }, [resolveCurrentSessionId, getRecordingData, stopLocalAgoraTracks]);

  useEffect(() => {
    executeRecordingUploadRef.current = executeRecordingUpload;
  });

  useEffect(() => {
    if (typeof window !== "undefined") {
      (
        window as unknown as {
          __onybaVideoEndSessionCleanup?: () => Promise<void>;
        }
      ).__onybaVideoEndSessionCleanup = prepareVideoEndSessionCleanup;
    }
    return () => {
      if (typeof window !== "undefined") {
        delete (
          window as unknown as {
            __onybaVideoEndSessionCleanup?: () => Promise<void>;
          }
        ).__onybaVideoEndSessionCleanup;
      }
    };
  }, [prepareVideoEndSessionCleanup]);

  const handleConfirmLeaveAndEndSession = async () => {
    pendingDestinationRef.current = null;
    setShowLeavePopup(false);
    await handleVideoEndCallClick();
  };
  // SHIVM NEW CHANGE END

  const handleCancelLeave = () => {
    setShowLeavePopup(false);
    pendingDestinationRef.current = null;
  };

  // Intercept navigation clicks outside the conference area while therapist and patient are in the call
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleClickCapture = (e: MouseEvent) => {
      if (!isCallActive) return;

      const target = e.target as HTMLElement | null;
      if (!target) return;

      if (
        target.closest("#sessionLeaveConfirmModal") ||
        target.closest(".ps-leave-session-overlay") ||
        target.closest("#endSessionModal") ||
        target.closest("#videoEndSessionModal") ||
        target.closest("#aiSummaryModal") ||
        target.closest(".modal") ||
        target.closest(".modal-backdrop")
      ) {
        return;
      }

      if (
        target.closest('[data-bs-target="#endSessionModal"]') ||
        target.closest('[data-bs-target="#videoEndSessionModal"]') ||
        target.closest(".ps-session-dock-btn-end") ||
        target.closest(".action-btn-outline")
      ) {
        return;
      }

      if (
        target.closest('a[target="_blank"]') ||
        (target.closest("button") &&
          target.textContent?.includes("View Filled Form"))
      ) {
        return;
      }

      const isInsideConference = Boolean(
        target.closest(".ps-session-conference-main")
      );
      if (isInsideConference) {
        return;
      }

      const anchor = target.closest("a");
      const href = anchor?.getAttribute("href");
      const isNavigationClick =
        Boolean(href && href !== "#" && !href.startsWith("javascript:")) ||
        Boolean(
          target.closest(
            ".gl-header-panel-title, .gl-brand-block, .gl-menu-item"
          )
        );
      if (!isNavigationClick) return;

      let destination: string = "/dashboard";
      if (anchor) {
        if (href && href !== "#" && !href.startsWith("javascript:")) {
          destination = href;
        }
      } else if (target.closest(".gl-header-panel-title")) {
        destination = "/back-to-calendar";
      } else if (target.closest(".gl-brand-block")) {
        destination = "/dashboard";
      } else if (target.closest(".gl-menu-item")) {
        const a = target.closest(".gl-menu-item")?.querySelector("a");
        const href = a?.getAttribute("href");
        if (href && href !== "#") {
          destination = href;
        }
      }

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      pendingDestinationRef.current = destination;
      setShowLeavePopup(true);
    };

    window.addEventListener("click", handleClickCapture, true);

    const handlePopState = () => {
      if (!isCallActive) return;
      window.history.pushState(null, "", window.location.href);
      pendingDestinationRef.current = "back";
      setShowLeavePopup(true);
    };

    window.history.pushState(null, "", window.location.href);
    window.addEventListener("popstate", handlePopState);

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isCallActive || skipBeforeUnloadRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.removeEventListener("click", handleClickCapture, true);
      window.removeEventListener("popstate", handlePopState);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isCallActive]);

  const handleEndCall = useCallback(async () => {
    if (isEndingCallRef.current || isCallEnded) return;

    isEndingCallRef.current = true;
    setIsEndingCall(true);

    const sessionId =
      activeSessionId ||
      rawSessionId ||
      therapySessionId ||
      videoCallSession.therapy_session_id ||
      searchParams.get("therapy_session_id") ||
      searchParams.get("session_id") ||
      searchParams.get("id") ||
      "";

    // SHIVM NEW CHANGE START
    // Therapist ne khud End Call kiya -> flag set
    if (sessionId) markTherapistEnded(String(sessionId));
    // SHIVM NEW CHANGE END

    try {
      if (sessionId) {
        const callDocRef = doc(db, "video_session_calls", String(sessionId));
        await setDoc(
          callDocRef,
          {
            status: "ended",
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );

        const payload = {
          therapy_session_id: String(sessionId),
        };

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

          await requestApi({
            endpoint: "session-end",
            method: "POST",
            data: payload,
            isFormData: false,
          });
        } catch (endApiErr) {
          console.error("Error calling end-session APIs on leave:", endApiErr);
        }
      }

      hasTriggeredEndRef.current = true;
      setCallStatus("ended");
      setIsCallEnded(true);

      try {
        sessionStorage.removeItem("start_session_data");
        if (sessionId) {
          localStorage.removeItem(`call_joined_${sessionId}`);
        }
        window.dispatchEvent(
          new CustomEvent("callJoinedUpdated", { detail: null })
        );
      } catch (storageError) {
        console.warn("Could not clear call storage:", storageError);
      }

      try {
        if (localMicrophoneTrack) {
          localMicrophoneTrack.stop();
          localMicrophoneTrack.close();
        }
        if (localCameraTrack) {
          localCameraTrack.stop();
          localCameraTrack.close();
        }
      } catch (trackError) {
        console.warn("Error stopping local Agora tracks:", trackError);
      }

      setShowLeavePopup(false);
      setIsEndingCall(false);
      onEndCall?.();
    } catch (error) {
      console.error("Error updating Firebase call status:", error);
      isEndingCallRef.current = false;
      setIsEndingCall(false);
      toast.error("Could not end the call. Please try again.");
    }
  }, [
    activeSessionId,
    rawSessionId,
    therapySessionId,
    videoCallSession,
    searchParams,
    onEndCall,
    isCallEnded,
    localMicrophoneTrack,
    localCameraTrack,
  ]);

  // SHIVM NEW CHANGE START
  // End Call button opens the EndSession modal directly instead of calling therapist-end-call or Close Session modal
  const handleVideoEndCallClick = useCallback(async () => {
    if (isEndingVideoCall || isCallEndedView) return;

    // Exit browser fullscreen if active so EndSession modal is always visible
    if (typeof document !== "undefined" && document.fullscreenElement) {
      await document.exitFullscreen().catch(() => { });
      setIsVideoZoomed(false);
    }

    if (typeof window !== "undefined") {
      const modalEl = document.getElementById("videoEndSessionModal");
      const bootstrapModal = (
        window as unknown as {
          bootstrap?: {
            Modal?: {
              getOrCreateInstance?: (el: HTMLElement) => { show?: () => void };
            };
          };
        }
      )?.bootstrap?.Modal;

      if (modalEl && bootstrapModal?.getOrCreateInstance) {
        bootstrapModal.getOrCreateInstance(modalEl).show?.();
      } else if (modalEl) {
        modalEl.classList.add("show");
        modalEl.style.display = "block";
        modalEl.removeAttribute("aria-hidden");
      }
    }
  }, [isEndingVideoCall, isCallEndedView]);
  // SHIVM NEW CHANGE END

  // LocalStorage time monitor: 5 min warning toast & auto handleEndCall()
  const warningShownRef = useRef<boolean>(false);
  const endCallTriggeredRef = useRef<boolean>(false);

  useEffect(() => {
    if (!rawSessionId || typeof window === "undefined") return;

    warningShownRef.current = false;
    endCallTriggeredRef.current = false;

    const getCallDataFromStorage = () => {
      try {
        const stored = localStorage.getItem(`call_joined_${rawSessionId}`);
        if (stored) {
          const parsed = JSON.parse(stored);
          setJoinedCallData((prev: any) => prev || parsed);
          return parsed;
        }
      } catch (e) { }
      return null;
    };

    let currentCallData = getCallDataFromStorage();

    const handleCallJoinedUpdate = (e: any) => {
      if (e?.detail) {
        currentCallData = e.detail;
        setJoinedCallData(e.detail);
      } else {
        currentCallData = getCallDataFromStorage();
      }
    };

    window.addEventListener("callJoinedUpdated", handleCallJoinedUpdate);

    const checkSessionTimer = () => {
      if (!currentCallData) {
        currentCallData = getCallDataFromStorage();
      }
      if (!currentCallData?.started_at) return;

      const startTimeMs = new Date(currentCallData.started_at).getTime();
      if (isNaN(startTimeMs) || startTimeMs <= 0) return;

      const maxDurationSec =
        Number(
          currentCallData?.patient?.ai_chat_duration ||
          currentCallData?.ai_chat_duration ||
          currentCallData?.duration ||
          1800
        ) || 1800;

      const warningThresholdSec = Math.max(0, maxDurationSec - 300);
      const elapsedSec = Math.floor((Date.now() - startTimeMs) / 1000);

      if (
        !warningShownRef.current &&
        elapsedSec >= warningThresholdSec &&
        elapsedSec < maxDurationSec
      ) {
        warningShownRef.current = true;
        toast("Call will end in 5 minutes", {
          icon: "⏳",
          duration: 5000,
        });
      }

      if (!endCallTriggeredRef.current && elapsedSec >= maxDurationSec) {
        endCallTriggeredRef.current = true;
        clearInterval(intervalId);
        if (
          mediaRecorderRef.current &&
          mediaRecorderRef.current.state === "recording"
        ) {
          try {
            mediaRecorderRef.current.stop();
          } catch (e) { }
        }
        handleEndCall();
      }
    };

    const intervalId = window.setInterval(checkSessionTimer, 1000);
    checkSessionTimer();

    return () => {
      clearInterval(intervalId);
      window.removeEventListener("callJoinedUpdated", handleCallJoinedUpdate);
    };
  }, [rawSessionId, handleEndCall]);

  // Toggle Controls
  const toggleMic = async () => {
    const nextState = !micActive;
    if (localMicrophoneTrack) {
      try {
        await localMicrophoneTrack.setEnabled(nextState);
      } catch (err) {
        console.error("Error toggling mic track:", err);
      }
    }
    setMicActive(nextState);
  };

  const toggleCamera = async () => {
    if (!hasCameraDevice) {
      toast.error("No camera device detected on your system.");
      return;
    }
    const nextState = !cameraActive;
    if (localCameraTrack) {
      try {
        await localCameraTrack.setEnabled(nextState);
      } catch (err) {
        console.error("Error toggling camera track:", err);
      }
    }
    setCameraActive(nextState);
  };

  return (
    <main className="gl-content-body ps-session-conference-main">
      <style>{`
        .ps-session-conference-main {
          min-height: calc(100vh - 79px);
          overflow-y: auto !important;
          padding: 20px 30px;
        }
        .ps-session-page-grid {
          display: grid;
          grid-template-columns: 1.4fr 1fr;
          gap: 20px;
          max-width: 1400px;
          margin: 0 auto;
          height: calc(100vh - 120px) !important;
          min-height: 520px;
          overflow: visible !important;
        }
        body.video-zoomed-active {
          overflow: hidden !important;
        }
        body.video-zoomed-active .gl-sidebar,
        body.video-zoomed-active .gl-header,
        body.video-zoomed-active .ps-session-right-sidebar {
          display: none !important;
        }
        body.video-zoomed-active .gl-dashboard-layout {
          padding: 0 !important;
          margin: 0 !important;
          background: #000000 !important;
        }
        body.video-zoomed-active .gl-main-content-wrapper {
          width: 100vw !important;
          max-width: 100vw !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #000000 !important;
        }
        body.video-zoomed-active .ps-session-conference-main {
          padding: 0 !important;
          margin: 0 !important;
          width: 100vw !important;
          height: 100vh !important;
          min-height: 100vh !important;
          max-height: 100vh !important;
          overflow: hidden !important;
          background: #000000 !important;
        }
        body.video-zoomed-active .ps-session-page-grid {
          display: block !important;
          width: 100vw !important;
          height: 100vh !important;
          max-width: 100vw !important;
          max-height: 100vh !important;
          margin: 0 !important;
          padding: 0 !important;
          overflow: hidden !important;
        }
        .ps-session-video-panel {
          display: flex !important;
          flex-direction: column !important;
          background-color: #000000;
          border-radius: 28px;
          overflow: hidden !important;
          height: 100% !important;
          min-height: 480px;
          position: relative;
          transition: border-radius 0.2s ease;
        }
        .ps-session-video-panel.is-fullscreen {
          position: fixed !important;
          top: 0 !important;
          left: 0 !important;
          right: 0 !important;
          bottom: 0 !important;
          width: 100vw !important;
          height: 100vh !important;
          max-width: 100vw !important;
          max-height: 100vh !important;
          border-radius: 0 !important;
          z-index: 9999999 !important;
          margin: 0 !important;
          background-color: #000000 !important;
        }
        .ps-session-video-panel:fullscreen,
        .ps-session-video-panel:-webkit-full-screen {
          width: 100vw !important;
          height: 100vh !important;
          border-radius: 0 !important;
          background-color: #000000 !important;
        }
        .ps-session-zoom-top-btn {
          position: absolute;
          top: 16px;
          right: 16px;
          z-index: 20;
          display: flex;
          align-items: center;
          gap: 6px;
          background-color: rgba(0, 0, 0, 0.6);
          color: #ffffff;
          border: 1px solid rgba(255, 255, 255, 0.25);
          border-radius: 20px;
          padding: 6px 14px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          backdrop-filter: blur(6px);
          transition: all 0.2s ease;
        }
        .ps-session-zoom-top-btn:hover {
          background-color: rgba(0, 0, 0, 0.85);
          border-color: rgba(255, 255, 255, 0.45);
          transform: scale(1.03);
        }
        .ps-session-video-viewport {
          flex: 1 1 0 !important;
          min-height: 0 !important;
          background-color: #e5c5b5;
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
          overflow: hidden;
        }
        .ps-session-camera-off-card {
          position: absolute;
          inset: 0;
          z-index: 2;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 14px;
          padding: 24px;
          background: #000000;
          color: #ffffff;
          text-align: center;
          pointer-events: none;
        }
        .ps-session-camera-off-avatar {
          width: 96px;
          height: 96px;
          border: 2px solid rgba(255, 255, 255, 0.3);
          border-radius: 50%;
          object-fit: cover;
        }
        .ps-session-camera-off-card p {
          margin: 0;
          font-size: 16px;
          font-weight: 500;
        }
        .ps-session-camera-off-audio {
          font-size: 13px;
          color: rgba(255, 255, 255, 0.78);
        }
        .ps-session-audio-muted-notice {
          position: absolute;
          bottom: 20px;
          left: 50%;
          z-index: 11;
          display: flex;
          align-items: center;
          gap: 8px;
          max-width: calc(100% - 32px);
          padding: 8px 14px;
          border-radius: 24px;
          background: rgba(0, 0, 0, 0.72);
          color: #ffffff;
          font-size: 13px;
          transform: translateX(-50%);
          white-space: nowrap;
        }
        .ps-session-audio-muted-avatar {
          width: 28px;
          height: 28px;
          flex: 0 0 28px;
          border-radius: 50%;
          object-fit: cover;
        }
        .ps-session-audio-muted-name {
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .ps-session-video-controls-dock {
          flex-shrink: 0 !important;
          background-color: #000000;
          padding: 14px 24px !important;
          display: flex;
          justify-content: center;
          align-items: center;
          gap: 28px;
          position: relative;
          z-index: 15;
        }
        .ps-session-right-sidebar {
          display: flex;
          flex-direction: column;
          gap: 20px;
          height: 100% !important;
          max-height: calc(100vh - 120px) !important;
          overflow-y: auto !important;
          padding-right: 8px;
        }
        @media (max-width: 1024px) {
          .ps-session-page-grid {
            grid-template-columns: 1fr !important;
            height: auto !important;
            min-height: auto !important;
            overflow: visible !important;
          }
          .ps-session-video-panel {
            height: 60vh !important;
            min-height: 400px !important;
            max-height: 580px !important;
            margin-bottom: 20px;
          }
          .ps-session-right-sidebar {
            height: auto !important;
            max-height: none !important;
            overflow-y: visible !important;
          }
        }
      `}</style>
      <div className="ps-session-page-grid">
        <div
          ref={videoPanelRef}
          className={`ps-session-video-panel${isVideoZoomed ? " is-fullscreen" : ""
            }`}
        >
          {/* Main Video Viewport */}
          <div className="ps-session-video-viewport">
            {isCallEndedView ? (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "14px",
                  height: "100%",
                  width: "100%",
                  color: "#ffffff",
                  textAlign: "center",
                  padding: "24px",
                }}
              >
                <div
                  style={{
                    width: "76px",
                    height: "76px",
                    borderRadius: "50%",
                    backgroundColor: "rgba(255, 77, 79, 0.18)",
                    border: "2px solid rgba(255, 77, 79, 0.55)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <img
                    src="/images/call-cut.svg"
                    alt="Call Ended"
                    style={{ width: "36px", height: "36px" }}
                  />
                </div>
                <h4 style={{ margin: 0, fontSize: "22px", fontWeight: 600 }}>
                  Call Ended
                </h4>
                <p
                  style={{
                    margin: 0,
                    fontSize: "14px",
                    color: "rgba(255, 255, 255, 0.78)",
                    maxWidth: "320px",
                  }}
                >
                  The video call has ended. Click &ldquo;End Session&rdquo; in
                  the header to close this session.
                </p>
              </div>
            ) : primaryRemoteUser ? (
              <>
                <RemoteUser
                  user={primaryRemoteUser}
                  playAudio={true}
                  playVideo={true}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
                {!primaryRemoteUser.hasVideo && (
                  <div className="ps-session-camera-off-card">
                    <img
                      className="ps-session-camera-off-avatar"
                      src={
                        patientImgUrl ||
                        DEFAULT_PROFILE_IMAGE
                      }
                      alt={`${patientDisplayName || dynamicPatientName} profile`}
                      onError={handlePatientProfileImageError}
                    />
                    <p>
                      {patientDisplayName || dynamicPatientName || "Patient"} has
                      switched off their camera
                    </p>
                    {!primaryRemoteUser.hasAudio && (
                      <span className="ps-session-camera-off-audio">
                        Audio muted
                      </span>
                    )}
                  </div>
                )}
                {primaryRemoteUser.hasVideo && !primaryRemoteUser.hasAudio && (
                  <div className="ps-session-audio-muted-notice" role="status">
                    <img
                      className="ps-session-audio-muted-avatar"
                      src={
                        patientImgUrl ||
                        DEFAULT_PROFILE_IMAGE
                      }
                      alt=""
                      onError={handlePatientProfileImageError}
                    />
                    <span className="ps-session-audio-muted-name">
                      {patientDisplayName || dynamicPatientName || "Patient"}
                    </span>
                    <span>Audio muted</span>
                  </div>
                )}
              </>
            ) : (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "14px",
                  height: "100%",
                  width: "100%",
                  color: "#fff",
                  textAlign: "center",
                }}
              >
                {patientImgUrl ? (
                  <img
                    src={patientImgUrl.replace(/\\\//g, "/").trim()}
                    alt={
                      patientDisplayName || dynamicPatientName || "Participant"
                    }
                    onError={handlePatientProfileImageError}
                    style={{
                      width: "84px",
                      height: "84px",
                      borderRadius: "50%",
                      objectFit: "cover",
                      border: "2px solid rgba(255, 255, 255, 0.3)",
                    }}
                  />
                ) : (
                  <div
                    style={{
                      width: "84px",
                      height: "84px",
                      borderRadius: "50%",
                      backgroundColor: "rgba(255, 255, 255, 0.15)",
                      border: "2px solid rgba(255, 255, 255, 0.3)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "28px",
                      fontWeight: 600,
                      color: "#ffffff",
                    }}
                  >
                    {(patientDisplayName || dynamicPatientName || "P")
                      .trim()
                      .charAt(0)
                      .toUpperCase()}
                  </div>
                )}

                <p
                  style={{
                    fontSize: "16px",
                    color: "#ffffff",
                    fontWeight: 500,
                    margin: 0,
                  }}
                >
                  Waiting for{" "}
                  {patientDisplayName || dynamicPatientName || "participant"} to
                  join...
                </p>
              </div>
            )}

            {/* Remote User Top Left Olive Badge */}
            <div
              className="ps-session-overlay-badge-top"
              style={{
                position: "absolute",
                top: "16px",
                left: "16px",
                backgroundColor: "rgba(105, 114, 76, 0.88)",
                backdropFilter: "blur(4px)",
                padding: "6px 14px",
                borderRadius: "20px",
                color: "#ffffff",
                fontSize: "12px",
                fontWeight: 500,
                display: "flex",
                alignItems: "center",
                gap: "8px",
                zIndex: 10,
              }}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ display: "block" }}
              >
                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                <path d="M19 10v1a7 7 0 0 1-14 0v-1" />
                <line x1="12" y1="19" x2="12" y2="22" />
              </svg>
              <span>{patientDisplayName || dynamicPatientName}</span>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "flex-end",
                  gap: "2px",
                  height: "12px",
                  marginLeft: "2px",
                }}
              >
                <span
                  style={{
                    width: "2px",
                    height: "4px",
                    backgroundColor: "#52c41a",
                    borderRadius: "1px",
                  }}
                />
                <span
                  style={{
                    width: "2px",
                    height: "7px",
                    backgroundColor: "#52c41a",
                    borderRadius: "1px",
                  }}
                />
                <span
                  style={{
                    width: "2px",
                    height: "10px",
                    backgroundColor: "#52c41a",
                    borderRadius: "1px",
                  }}
                />
                <span
                  style={{
                    width: "2px",
                    height: "12px",
                    backgroundColor: "#52c41a",
                    borderRadius: "1px",
                  }}
                />
              </span>
            </div>

            {/* Left Side Vertical Volume Slider Capsule */}
            <div
              className="ps-session-volume-slider-container"
              style={{
                position: "absolute",
                left: "20px",
                top: "110px",
                backgroundColor: "rgba(110, 78, 91, 0.88)",
                borderRadius: "24px",
                padding: "16px 8px",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: "12px",
                width: "36px",
                backdropFilter: "blur(4px)",
                zIndex: 10,
              }}
            >
              <div
                className="ps-session-volume-track"
                style={{
                  width: "4px",
                  height: "120px",
                  backgroundColor: "rgba(255, 255, 255, 0.3)",
                  borderRadius: "2px",
                  position: "relative",
                }}
              >
                <div
                  className="ps-session-volume-fill"
                  style={{
                    width: "100%",
                    height: "65%",
                    backgroundColor: "#ffffff",
                    borderRadius: "2px",
                    position: "absolute",
                    bottom: 0,
                  }}
                />
                <div
                  className="ps-session-volume-handle"
                  style={{
                    width: "10px",
                    height: "10px",
                    backgroundColor: "#ffffff",
                    borderRadius: "50%",
                    position: "absolute",
                    bottom: "65%",
                    left: "-3px",
                  }}
                />
              </div>
              <svg
                className="ps-session-volume-icon"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2"
                viewBox="0 0 24 24"
                style={{ width: "16px", height: "16px" }}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15.536 8.464a5 5 0 010 7.072M18.364 5.636a9 9 0 010 12.728M12 18.75V5.25L7.75 9.5H4.5v5h3.25L12 18.75z"
                />
              </svg>
            </div>

            {/* Local Stream PIP Box */}
            <div
              className="ps-session-pip-doctor-box"
              style={{
                position: "absolute",
                bottom: "16px",
                right: "16px",
                width: "230px",
                height: "135px",
                borderRadius: "16px",
                overflow: "hidden",
                border: "2.5px solid #ffffff",
                boxShadow: "0 8px 24px rgba(0, 0, 0, 0.25)",
                zIndex: 10,
              }}
            >
              <LocalUser
                audioTrack={localMicrophoneTrack}
                videoTrack={
                  hasCameraDevice && cameraActive ? localCameraTrack : undefined
                }
                cameraOn={
                  hasCameraDevice && cameraActive && Boolean(localCameraTrack)
                }
                micOn={micActive}
                playAudio={false}
                cover={doctorProfileImgUrl || DEFAULT_PROFILE_IMAGE}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  display: "block",
                }}
              />

              {/* Name Pill Badge inside PIP (Bottom Left) */}
              <div
                className="ps-session-pip-label"
                style={{
                  position: "absolute",
                  bottom: "10px",
                  left: "10px",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  backgroundColor: "rgba(105, 114, 76, 0.88)",
                  backdropFilter: "blur(4px)",
                  padding: "6px 12px",
                  borderRadius: "20px",
                  color: "#ffffff",
                  zIndex: 12,
                  boxShadow: "0 2px 6px rgba(0, 0, 0, 0.15)",
                }}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{ display: "block" }}
                >
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                  <path d="M19 10v1a7 7 0 0 1-14 0v-1" />
                  <line x1="12" y1="19" x2="12" y2="22" />
                </svg>

                <span
                  style={{
                    color: "#ffffff",
                    fontSize: "12px",
                    fontWeight: 500,
                    lineHeight: 1,
                    whiteSpace: "nowrap",
                  }}
                >
                  You ({doctorFullName})
                </span>

                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "flex-end",
                    gap: "2px",
                    height: "12px",
                    marginLeft: "2px",
                  }}
                >
                  <span
                    style={{
                      width: "2px",
                      height: "4px",
                      backgroundColor: "#52c41a",
                      borderRadius: "1px",
                    }}
                  />
                  <span
                    style={{
                      width: "2px",
                      height: "7px",
                      backgroundColor: "#52c41a",
                      borderRadius: "1px",
                    }}
                  />
                  <span
                    style={{
                      width: "2px",
                      height: "10px",
                      backgroundColor: "#52c41a",
                      borderRadius: "1px",
                    }}
                  />
                  <span
                    style={{
                      width: "2px",
                      height: "12px",
                      backgroundColor: "#52c41a",
                      borderRadius: "1px",
                    }}
                  />
                </span>
              </div>
            </div>
          </div>

          {/* Action Control Dock */}
          {!isCallEndedView && (
            <div className="ps-session-video-controls-dock">
              <button className="ps-session-dock-btn" onClick={toggleMic}>
                <div
                  className="ps-session-dock-icon-circle"
                  style={{
                    backgroundColor: !micActive ? "#ff4d4f" : undefined,
                    color: !micActive ? "#fff" : undefined,
                  }}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    {micActive ? (
                      <>
                        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                        <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 19v4M8 23h8" />
                      </>
                    ) : (
                      <>
                        <line x1="1" y1="1" x2="23" y2="23"></line>
                        <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                      </>
                    )}
                  </svg>
                </div>
                {micActive ? "Mute" : "Unmute"}
              </button>

              <button className="ps-session-dock-btn" onClick={toggleCamera}>
                <div
                  className="ps-session-dock-icon-circle"
                  style={{
                    backgroundColor: !cameraActive ? "#ff4d4f" : undefined,
                    color: !cameraActive ? "#fff" : undefined,
                  }}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M23 7a2 2 0 0 0-2.45-1.45L16 7V5a2 2 0 0 0-2-2H2a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2l4.55 1.45A2 2 0 0 0 23 17V7z" />
                  </svg>
                </div>
                {cameraActive ? "Camera Off" : "Camera On"}
              </button>

              <button
                type="button"
                className="ps-session-dock-btn"
                onClick={toggleZoomScreen}
                title={
                  isVideoZoomed ? "Small Screen (Exit Zoom)" : "Zoom Full Screen"
                }
              >
                <div
                  className="ps-session-dock-icon-circle"
                  style={{
                    backgroundColor: isVideoZoomed ? "#603741" : undefined,
                    color: isVideoZoomed ? "#fff" : undefined,
                  }}
                >
                  {isVideoZoomed ? (
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ width: "20px", height: "20px" }}
                    >
                      <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
                    </svg>
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ width: "20px", height: "20px" }}
                    >
                      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                    </svg>
                  )}
                </div>
                {isVideoZoomed ? "Small Screen" : "Zoom Screen"}
              </button>

              <button
                type="button"
                className="ps-session-dock-btn ps-session-dock-btn-end"
                onClick={handleVideoEndCallClick}
                disabled={isEndingVideoCall}
                style={
                  isEndingVideoCall
                    ? { opacity: 0.6, cursor: "not-allowed" }
                    : undefined
                }
              >
                <div className="ps-session-dock-icon-circle">
                  <img src="/images/endCallicon.png" alt="endCallicon" />
                </div>
                {isEndingVideoCall ? "Ending..." : "End Call"}
              </button>
            </div>
          )}
        </div>

        {/* Sidebar Cards */}
        <div
          ref={rightSidebarRef}
          className="ps-session-right-sidebar"
          aria-disabled={isCallEndedView}
          style={
            isCallEndedView
              ? {
                pointerEvents: "none",
                opacity: 0.5,
                userSelect: "none",
              }
              : undefined
          }
        >
          {/* Notes Card */}
          <div className="ps-session-module-card">
            <div className="ps-session-card-head">
              <h3 className="ps-session-card-title">
                <svg
                  className="ps-session-head-icon-plum"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M12 11c1.657 0 3-1.343 3-3S13.657 5 12 5 9 6.343 9 8s1.343 3 3 3Z" />
                  <path d="M12 14c-4.418 0-8 2.239-8 5v2h16v-2c0-2.761-3.582-5-8-5Z" />
                </svg>
                Private Notes{" "}
                <span className="ps-session-title-aside">(Only you)</span>
              </h3>
              <button
                type="button"
                className="ps-session-btn-clear"
                onClick={clearPrivateNotes}
              >
                Clear
              </button>
            </div>

            <div
              ref={privateNotesEditorRef}
              className="ps-session-notes-textarea"
              contentEditable={true}
              suppressContentEditableWarning={true}
              data-placeholder="Write your private observation during the session..."
              onInput={(e) => setPrivateNotesText(e.currentTarget.innerHTML)}
              style={{
                minHeight: "120px",
                maxHeight: isNotesExpanded ? "400px" : "180px",
                overflowY: "auto",
                outline: "none",
                padding: "10px",
                backgroundColor: "#ffffff",
                border: "1px solid #e2e8f0",
                borderRadius: "8px 8px 0 0",
              }}
            />

            <div
              className="ps-session-notes-toolbar"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "6px 12px",
                backgroundColor: "#f8fafc",
                border: "1px solid #e2e8f0",
                borderTop: "none",
                borderRadius: "0 0 8px 8px",
                gap: "8px",
                flexWrap: "wrap",
              }}
            >
              <div
                className="ps-session-toolbar-left-items"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  flexWrap: "wrap",
                }}
              >
                <span
                  style={{
                    cursor: "pointer",
                    position: "relative",
                    fontSize: "13px",
                  }}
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
                    }}
                    onChange={(e) =>
                      execNotesCommand("fontSize", e.target.value)
                    }
                    defaultValue="3"
                  >
                    <option value="1">10</option>
                    <option value="2">12</option>
                    <option value="3">14</option>
                    <option value="4">18</option>
                    <option value="5">24</option>
                    <option value="6">32</option>
                  </select>
                </span>

                <span
                  style={{
                    cursor: "pointer",
                    position: "relative",
                    fontSize: "14px",
                  }}
                >
                  ⚫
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
                      execNotesCommand("foreColor", e.target.value)
                    }
                  />
                </span>

                <strong
                  style={{
                    cursor: "pointer",
                    padding: "2px 6px",
                    userSelect: "none",
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    execNotesCommand("bold");
                  }}
                >
                  B
                </strong>

                <em
                  style={{
                    cursor: "pointer",
                    padding: "2px 6px",
                    userSelect: "none",
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    execNotesCommand("italic");
                  }}
                >
                  I
                </em>

                <span
                  style={{
                    textDecoration: "underline",
                    cursor: "pointer",
                    padding: "2px 6px",
                    userSelect: "none",
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    execNotesCommand("underline");
                  }}
                >
                  U
                </span>

                <span
                  style={{
                    textDecoration: "line-through",
                    cursor: "pointer",
                    padding: "2px 6px",
                    userSelect: "none",
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    execNotesCommand("strikeThrough");
                  }}
                >
                  S
                </span>

                <svg
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                  style={{ cursor: "pointer" }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    execNotesCommand("justifyLeft");
                  }}
                >
                  <path d="M4 6h16M4 12h10M4 18h16" />
                </svg>

                <svg
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                  style={{ cursor: "pointer" }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    execNotesCommand("justifyCenter");
                  }}
                >
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>

                <svg
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                  style={{ cursor: "pointer" }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    execNotesCommand("justifyRight");
                  }}
                >
                  <path d="M4 6h16M10 12h10M4 18h16" />
                </svg>

                <svg
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                  style={{ cursor: "pointer" }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    execNotesCommand("insertUnorderedList");
                  }}
                >
                  <line x1="8" y1="6" x2="21" y2="6"></line>
                  <line x1="8" y1="12" x2="21" y2="12"></line>
                  <line x1="8" y1="18" x2="21" y2="18"></line>
                  <line x1="3" y1="6" x2="3.01" y2="6"></line>
                  <line x1="3" y1="12" x2="3.01" y2="12"></line>
                  <line x1="3" y1="18" x2="3.01" y2="18"></line>
                </svg>

                <svg
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                  style={{ cursor: "pointer" }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    execNotesCommand("insertOrderedList");
                  }}
                >
                  <line x1="10" y1="6" x2="21" y2="6"></line>
                  <line x1="10" y1="12" x2="21" y2="12"></line>
                  <line x1="10" y1="18" x2="21" y2="18"></line>
                  <path d="M4 6h1v4"></path>
                  <path d="M4 10h2"></path>
                  <path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"></path>
                </svg>
              </div>

              <svg
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                viewBox="0 0 24 24"
                style={{ cursor: "pointer" }}
                onClick={() => setIsNotesExpanded(!isNotesExpanded)}
              >
                <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
              </svg>
            </div>

            <button
              type="button"
              className="ps-session-btn-save-note"
              onClick={handleSavePrivateNotes}
              disabled={isSubmittingPrivateNotes}
              style={{ marginTop: "12px" }}
            >
              {isSubmittingPrivateNotes ? "Saving..." : "Save Notes"}
            </button>
          </div>

          {/* Live Chat Card */}
          <div className="ps-session-module-card">
            <div className="ps-session-card-head">
              <h3 className="ps-session-card-title">
                <svg
                  className="ps-session-head-icon-plum"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
                Live Chat
              </h3>
            </div>
            <div className="ps-session-chat-timeline" ref={chatTimelineRef}>
              <div className="ps-session-chat-day-label">Today</div>
              {chatMessages.length === 0 ? (
                <p
                  style={{
                    textAlign: "center",
                    fontSize: "12px",
                    color: "#a3a3a3",
                    marginTop: "12px",
                  }}
                >
                  No messages yet. Send a message to start chatting.
                </p>
              ) : (
                chatMessages.map((msg, index) => {
                  const msgText = msg.text || msg.message || "";
                  const isDoctorMsg =
                    msg.sender_type === "therapist" ||
                    msg.sender_type === "doctor" ||
                    msg.sender === doctorFullName ||
                    String(msg.sender_id) === String(parsedUser?.user?.id) ||
                    (typeof msg.senderId === "string" &&
                      (msg.senderId.startsWith("therapist") ||
                        msg.senderId.startsWith("doctor") ||
                        msg.senderId === String(parsedUser?.user?.id)));

                  const rawFileUrl =
                    msg.fileUrl ||
                    (msg as any).file_url ||
                    (msg as any).url ||
                    "";
                  const rawFileName =
                    msg.fileName ||
                    (msg as any).file_name ||
                    (msg as any).name ||
                    "";
                  const rawFileType = (
                    msg.fileType ||
                    (msg as any).file_type ||
                    ""
                  ).toLowerCase();

                  const isRawImageUrl =
                    !rawFileUrl &&
                    typeof msgText === "string" &&
                    /^https?:\/\/.+\.(jpg|jpeg|png|gif|webp|svg|bmp)(\?.*)?$/i.test(
                      msgText.trim()
                    );

                  const effectiveFileUrl =
                    rawFileUrl || (isRawImageUrl ? msgText.trim() : "");
                  const effectiveFileName =
                    rawFileName ||
                    (effectiveFileUrl
                      ? effectiveFileUrl.split("/").pop()?.split("?")[0]
                      : "");

                  const isImg =
                    Boolean(effectiveFileUrl) &&
                    (rawFileType === "image" ||
                      rawFileType.startsWith("image/") ||
                      /\.(jpg|jpeg|png|gif|webp|svg|bmp|heic)(\?.*)?$/i.test(
                        (effectiveFileName || effectiveFileUrl).toLowerCase()
                      ));

                  const displayText =
                    effectiveFileUrl &&
                      msgText.trim() === effectiveFileUrl.trim()
                      ? ""
                      : msgText;

                  return (
                    <div
                      key={msg.id || index}
                      className={`ps-session-chat-msg-bubble-line ${isDoctorMsg ? "ps-session-msg-row-user" : ""
                        }`}
                    >
                      <div className="ps-session-chat-sender-avatar">
                        <img
                          src={
                            isDoctorMsg
                              ? therapistImgUrl || doctorProfileImgUrl
                              : patientImgUrl || DEFAULT_PROFILE_IMAGE
                          }
                          alt="Avatar"
                          onError={
                            isDoctorMsg
                              ? handleTherapistProfileImageError
                              : handlePatientProfileImageError
                          }
                          style={{
                            width: "25px",
                            height: "25px",
                            borderRadius: "50%",
                            objectFit: "cover",
                            overflow: "hidden",
                          }}
                        />
                      </div>
                      <div className="ps-session-msg-wrapper-inner">
                        <div
                          className="ps-session-msg-text-bubble"
                          style={
                            isImg && !displayText
                              ? {
                                padding: "4px",
                                backgroundColor: "transparent",
                              }
                              : undefined
                          }
                        >
                          {effectiveFileUrl && isImg && (
                            <a
                              href={effectiveFileUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                display: "block",
                                textDecoration: "none",
                              }}
                            >
                              <img
                                src={effectiveFileUrl}
                                alt={effectiveFileName || "Image"}
                                style={{
                                  maxWidth: "100%",
                                  maxHeight: "220px",
                                  borderRadius: "10px",
                                  objectFit: "cover",
                                  display: "block",
                                  cursor: "pointer",
                                  marginBottom: displayText ? "6px" : "0",
                                }}
                                loading="lazy"
                              />
                            </a>
                          )}

                          {effectiveFileUrl && !isImg && (
                            <a
                              href={effectiveFileUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "8px",
                                padding: "6px 10px",
                                borderRadius: "8px",
                                backgroundColor: isDoctorMsg
                                  ? "rgba(255, 255, 255, 0.18)"
                                  : "rgba(0, 0, 0, 0.05)",
                                color: "inherit",
                                textDecoration: "none",
                                marginBottom: displayText ? "6px" : "0",
                              }}
                            >
                              <svg
                                width="20"
                                height="20"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                style={{ flexShrink: 0 }}
                              >
                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                <polyline points="14 2 14 8 20 8" />
                                <line x1="16" y1="13" x2="8" y2="13" />
                                <line x1="16" y1="17" x2="8" y2="17" />
                              </svg>
                              <span
                                style={{
                                  fontSize: "12px",
                                  fontWeight: 500,
                                  wordBreak: "break-all",
                                  flexGrow: 1,
                                }}
                              >
                                {effectiveFileName || "View File"}
                              </span>
                              <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                style={{ flexShrink: 0 }}
                              >
                                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                                <polyline points="15 3 21 3 21 9" />
                                <line x1="10" y1="14" x2="21" y2="3" />
                              </svg>
                            </a>
                          )}

                          {displayText
                            ? displayText
                            : !effectiveFileUrl
                              ? msgText
                              : null}
                        </div>
                        <span
                          className="ps-session-chat-time-text"
                          style={{ textAlign: isDoctorMsg ? "right" : "left" }}
                        >
                          {formatChatTime(msg)}
                          {isDoctorMsg && (
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke={msg.seen ? "#1890ff" : "#52c41a"}
                              strokeWidth="2.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              style={{
                                display: "inline-block",
                                verticalAlign: "middle",
                                marginLeft: "4px",
                              }}
                            >
                              <path d="M18 6L7 17l-5-5" />
                              <path d="M22 10l-7.5 7.5L13 16" />
                            </svg>
                          )}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            <form
              onSubmit={handleSendChatMessage}
              className="ps-session-chat-input-row"
            >
              <input
                type="text"
                className="ps-session-chat-text-input"
                placeholder="Type a message..."
                value={chatInputText}
                onChange={(e) => setChatInputText(e.target.value)}
              />
              <button type="submit" className="ps-session-chat-btn-send">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <line x1="22" y1="2" x2="11" y2="13"></line>
                  <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
                </svg>
              </button>
            </form>
          </div>

          {/* Documents Card */}
          <div className="ps-session-module-card">
            <div className="ps-session-card-head">
              <h3 className="ps-session-card-title">
                <svg
                  className="ps-session-head-icon-plum"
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

            <div className="ps-session-tabs-row">
              <div
                className={`ps-session-tab ${docTab === "therapist" ? "ps-session-active-tab" : ""
                  }`}
                style={{ cursor: "pointer" }}
                onClick={() => setDocTab("therapist")}
              >
                Shared by you{" "}
                <span className="ps-session-badge-count">
                  {therapistDocuments.length}
                </span>
              </div>
              <div
                className={`ps-session-tab ${docTab === "patient" ? "ps-session-active-tab" : ""
                  }`}
                style={{ cursor: "pointer" }}
                onClick={() => setDocTab("patient")}
              >
                Shared by Patient{" "}
                <span className="ps-session-badge-count">
                  {patientDocuments.length}
                </span>
              </div>
            </div>

            {isFetchingDocs ? (
              <div
                style={{
                  textAlign: "center",
                  padding: "12px",
                  fontSize: "12px",
                  color: "#8c8c8c",
                }}
              >
                Loading documents...
              </div>
            ) : (docTab === "therapist" ? therapistDocuments : patientDocuments)
              .length === 0 ? (
              <div
                style={{
                  textAlign: "center",
                  padding: "12px",
                  fontSize: "12px",
                  color: "#8c8c8c",
                }}
              >
                No documents found.
              </div>
            ) : (
              (docTab === "therapist"
                ? therapistDocuments
                : patientDocuments
              ).map((docItem, idx) => (
                <div
                  className="ps-session-file-attachment-row"
                  key={docItem.id || idx}
                >
                  <div>
                    <div className="ps-session-file-title">
                      {docItem.file_name}
                    </div>
                    <div className="ps-session-file-meta">
                      {docItem.file_type
                        ? `${docItem.file_type} File`
                        : "Document"}
                    </div>
                  </div>
                  {docItem.file_url ? (
                    <a
                      href={docItem.file_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ps-session-view-link"
                    >
                      View ▾
                    </a>
                  ) : null}
                </div>
              ))
            )}

            <input
              type="file"
              ref={docFileInputRef}
              style={{ display: "none" }}
              onChange={handleDocumentUpload}
              accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
            />

            {docTab === "therapist" && (
              <div
                className="ps-session-upload-dashed-dropzone"
                style={{ cursor: isUploadingDoc ? "not-allowed" : "pointer" }}
                onClick={() => {
                  if (!isUploadingDoc) docFileInputRef.current?.click();
                }}
              >
                <p className="ps-session-upload-main-text">
                  {isUploadingDoc ? "Uploading Document..." : "Upload Document"}
                </p>
                <p className="ps-session-upload-sub-text">
                  Allowed: PDF, DOC, DOCX, JPG, PNG (Max: 10MB)
                </p>
              </div>
            )}
          </div>

          {/* Dynamic Participants Card */}
          {(() => {
            const patientData = joinedCallData?.patient;
            const expectedPatientUid =
              videoCallSession?.patient_uid ||
              patientData?.uid ||
              patientData?.id;

            const patientRemoteUser =
              remoteUsers.find(
                (u) =>
                  expectedPatientUid &&
                  String(u.uid) === String(expectedPatientUid)
              ) ||
              (remoteUsers.length === 1 && patientData
                ? remoteUsers[0]
                : undefined);

            const extraRemoteUsers = remoteUsers.filter(
              (u) =>
                !patientRemoteUser ||
                String(u.uid) !== String(patientRemoteUser.uid)
            );

            const hasPatient = Boolean(patientData || patientRemoteUser);
            const totalParticipantsCount =
              1 + (hasPatient ? 1 : 0) + extraRemoteUsers.length;

            const isPatientMicOn = patientRemoteUser
              ? patientRemoteUser.hasAudio
              : true;

            return (
              <div className="ps-session-module-card">
                <div className="ps-session-card-head">
                  <h3 className="ps-session-card-title">
                    <svg
                      className="ps-session-head-icon-plum"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm14 14v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
                    </svg>
                    Participants{" "}
                    <span className="ps-session-title-aside">
                      ({totalParticipantsCount})
                    </span>
                  </h3>
                </div>
                <div className="ps-session-participants-list-holder">
                  {/* Therapist (Host) */}
                  <div className="ps-session-participant-line">
                    <div className="ps-session-participant-meta">
                      <div className="ps-session-chat-sender-avatar">
                        <img
                          src={
                            therapistImgUrl ||
                            doctorProfileImgUrl ||
                            DEFAULT_PROFILE_IMAGE
                          }
                          alt="Therapist Profile"
                          onError={handleTherapistProfileImageError}
                          style={{
                            width: "25px",
                            height: "25px",
                            borderRadius: "50%",
                            objectFit: "cover",
                            overflow: "hidden",
                          }}
                        />
                      </div>
                      <span>
                        {therapistDisplayName || `${doctorFullName} (Host)`}
                      </span>
                    </div>
                    <svg
                      className={`ps-session-status-icon-right ${micActive ? "ps-session-mic-on" : "ps-session-mic-off"
                        }`}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      {micActive ? (
                        <>
                          <rect x="4" y="9" width="3" height="6" rx="1.5" />
                          <rect x="10" y="5" width="3" height="14" rx="1.5" />
                          <rect x="16" y="7" width="3" height="10" rx="1.5" />
                        </>
                      ) : (
                        <>
                          <line x1="1" y1="1" x2="23" y2="23"></line>
                          <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                        </>
                      )}
                    </svg>
                  </div>

                  {/* Patient Participant */}
                  {hasPatient && (
                    <div className="ps-session-participant-line">
                      <div className="ps-session-participant-meta">
                        <div className="ps-session-chat-sender-avatar">
                          <img
                            src={
                              patientImgUrl || DEFAULT_PROFILE_IMAGE
                            }
                            alt="Patient Profile"
                            onError={handlePatientProfileImageError}
                            style={{
                              width: "25px",
                              height: "25px",
                              borderRadius: "50%",
                              objectFit: "cover",
                              overflow: "hidden",
                            }}
                          />
                        </div>
                        <span>
                          {patientDisplayName ||
                            dynamicPatientName ||
                            (patientRemoteUser
                              ? `Participant (${patientRemoteUser.uid})`
                              : "Patient")}
                        </span>
                      </div>
                      <svg
                        className={`ps-session-status-icon-right ${isPatientMicOn
                          ? "ps-session-mic-on"
                          : "ps-session-mic-off"
                          }`}
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        {isPatientMicOn ? (
                          <>
                            <rect x="4" y="9" width="3" height="6" rx="1.5" />
                            <rect x="10" y="5" width="3" height="14" rx="1.5" />
                            <rect x="16" y="7" width="3" height="10" rx="1.5" />
                          </>
                        ) : (
                          <>
                            <line x1="1" y1="1" x2="23" y2="23"></line>
                            <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                          </>
                        )}
                      </svg>
                    </div>
                  )}

                  {/* Extra Remote Users */}
                  {extraRemoteUsers.map((user) => (
                    <div className="ps-session-participant-line" key={user.uid}>
                      <div className="ps-session-participant-meta">
                        <div className="ps-session-chat-sender-avatar">
                          <img
                            src={DEFAULT_PROFILE_IMAGE}
                            alt="User Profile"
                            style={{
                              width: "25px",
                              height: "25px",
                              borderRadius: "50%",
                              objectFit: "cover",
                              overflow: "hidden",
                            }}
                          />
                        </div>
                        <span>Participant ({user.uid})</span>
                      </div>
                      <svg
                        className={`ps-session-status-icon-right ${user.hasAudio
                          ? "ps-session-mic-on"
                          : "ps-session-mic-off"
                          }`}
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        {user.hasAudio ? (
                          <>
                            <rect x="4" y="9" width="3" height="6" rx="1.5" />
                            <rect x="10" y="5" width="3" height="14" rx="1.5" />
                            <rect x="16" y="7" width="3" height="10" rx="1.5" />
                          </>
                        ) : (
                          <>
                            <line x1="1" y1="1" x2="23" y2="23"></line>
                            <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                          </>
                        )}
                      </svg>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      <EndSession
        sessionId={rawSessionId || undefined}
        modalId="videoEndSessionModal"
        audioBlob={audioBlob}
        transcript={transcriptText || transcriptTextRef.current}
        getRecordingData={getRecordingData}
        onConfirmEnd={handleEndCall}
      />

      {/* SHIVM NEW CHANGE START: Removed showCloseSessionModal / closeSessionConfirmModal rendering */}
      {/* SHIVM NEW CHANGE END */}

      {/* Leave Session Confirmation Modal */}
      {showLeavePopup && (
        <div
          className="modal fade show"
          id="sessionLeaveConfirmModal"
          tabIndex={-1}
          style={{
            display: "block",
            position: "fixed",
            top: 0,
            left: 0,
            // width: "100vw",
            height: "112vh",
            backgroundColor: "rgba(0, 0, 0, 0.65)",
            opacity: 1,
            zIndex: 999999,
          }}
          aria-modal="true"
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered onyba-end-dialog">
            <div className="modal-content onyba-end-content">
              <button
                type="button"
                className="onyba-end-close-cross"
                onClick={handleCancelLeave}
                disabled={isEndingCall}
                aria-label="Close"
              >
                <img src="/images/close-btn-popup.svg" alt="&times;" />
              </button>

              <div className="modal-body onyba-end-body">
                <div className="onyba-end-icon-circle">
                  <img src="/images/call-cut.svg" alt="End Call" />
                </div>

                <h5 className="onyba-end-title">End Call?</h5>

                <p className="onyba-end-desc">
                  You are currently in an active call with the patient.
                  <br />
                  Ending the call will save your recording and enable End
                  Session.
                </p>

                <div className="onyba-end-info-panel">
                  <div className="onyba-end-log-row">
                    <span className="onyba-end-check-icon">
                      <img src="/images/check-icon-popup.svg" alt="" />
                    </span>
                    <p>Video call will be ended</p>
                  </div>
                  <div className="onyba-end-log-row">
                    <span className="onyba-end-check-icon">
                      <img src="/images/check-icon-popup.svg" alt="" />
                    </span>
                    <p>Audio recording will be saved</p>
                  </div>
                  <div className="onyba-end-log-row">
                    <span className="onyba-end-check-icon">
                      <img src="/images/check-icon-popup.svg" alt="" />
                    </span>
                    <p>End Session button will be enabled</p>
                  </div>
                </div>

                <div className="onyba-end-actions-row">
                  <button
                    type="button"
                    className="onyba-end-btn-cancel"
                    onClick={handleCancelLeave}
                    disabled={isEndingCall}
                  >
                    No, Stay
                  </button>
                  <button
                    type="button"
                    className="onyba-end-btn-confirm"
                    onClick={handleConfirmLeaveAndEndSession}
                    disabled={isEndingCall}
                  >
                    {isEndingCall ? "Ending Call..." : "Yes, End Call"}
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

// 2. Exported Parent Wrapper providing the Agora RTC Client
const VideoConfrence: React.FC<VideoConferenceProps> = (props) => {
  const [client] = useState(() =>
    AgoraRTC.createClient({ mode: "rtc", codec: "vp8" })
  );

  return (
    <AgoraRTCProvider client={client}>
      <VideoRoomInner {...props} />
    </AgoraRTCProvider>
  );
};

export default VideoConfrence;






// "use client";

// import React, { useState, useEffect, useRef, useCallback } from "react";
// // SHIVM NEW CHANGE START
// import { useSearchParams } from "next/navigation";
// // SHIVM NEW CHANGE END
// import toast from "react-hot-toast";
// import EndSession from "@/src/component/meetingmodal/EndSession";
// import AgoraRTC, {
//   AgoraRTCProvider,
//   useLocalMicrophoneTrack,
//   useLocalCameraTrack,
//   usePublish,
//   useJoin,
//   useRemoteUsers,
//   LocalUser,
//   RemoteUser,
// } from "agora-rtc-react";
// import { requestApi } from "@/src/utils/api";
// import { Base_image_url } from "@/src/config";
// import { db } from "@/src/utils/firebaseConfig";
// import {
//   collection,
//   addDoc,
//   updateDoc,
//   doc,
//   onSnapshot,
//   serverTimestamp,
//   setDoc,
//   DocumentReference,
//   runTransaction,
// } from "firebase/firestore";
// import axios from "axios";

// export interface FirebaseChatMessage {
//   id?: string;
//   message?: string;
//   text?: string;
//   senderId?: string;
//   receiverId?: string;
//   seen?: boolean;
//   timestamp?: any;
//   sender?: string;
//   sender_name?: string;
//   sender_type?: string;
//   sender_id?: string | number;
//   created_at?: any;
//   fileUrl?: string;
//   fileName?: string;
//   fileType?: string;
//   file_url?: string;
//   file_name?: string;
//   file_type?: string;
// }

// export interface VideoCallSession {
//   APP_ID: string;
//   security: string;
//   channel_name: string;
//   token: string;
//   call_id?: number | string;
//   uid?: number | string;
//   patient_uid?: number | string;
//   therapist_uid?: number | string;
//   expires_in?: string;
//   therapy_session_id?: string;
//   patient_name?: string;
// }

// export interface VideoConferenceProps {
//   videoCallSession: VideoCallSession;
//   therapySessionId?: string;
//   patientName?: string;
//   onEndCall?: () => void;
// }

// const getDocList = (docData: any) => {
//   if (!docData) return [];

//   const processSingleDoc = (item: any, idx: number) => {
//     if (!item) return null;
//     if (typeof item === "string") {
//       const trimmed = item.trim();
//       if (!trimmed) return null;
//       const parts = trimmed.split("/");
//       const fileName = parts[parts.length - 1] || trimmed;
//       const extMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
//       const ext = extMatch ? extMatch[1].toUpperCase() : "DOC";
//       const fullUrl =
//         trimmed.startsWith("http://") ||
//           trimmed.startsWith("https://") ||
//           trimmed.startsWith("data:")
//           ? trimmed
//           : `${Base_image_url.replace(/\/+$/, "")}/${trimmed.replace(
//             /^\/+/,
//             ""
//           )}`;
//       return {
//         id: idx,
//         file_name: fileName,
//         file_type: ext,
//         file_url: fullUrl,
//       };
//     }
//     if (typeof item === "object") {
//       const rawUrl =
//         item.file_url || item.url || item.path || item.file_name || "";
//       const fullUrl = rawUrl
//         ? rawUrl.startsWith("http://") ||
//           rawUrl.startsWith("https://") ||
//           rawUrl.startsWith("data:")
//           ? rawUrl
//           : `${Base_image_url.replace(/\/+$/, "")}/${rawUrl.replace(
//             /^\/+/,
//             ""
//           )}`
//         : "";
//       const fileName =
//         item.file_name ||
//         item.name ||
//         (rawUrl ? rawUrl.split("/").pop() : `Document_${idx + 1}`);
//       const extMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
//       const fileType =
//         item.file_type ||
//         item.ext ||
//         (extMatch ? extMatch[1].toUpperCase() : "PDF");

//       return {
//         ...item,
//         id: item.id || idx,
//         file_name: fileName,
//         file_type: fileType,
//         file_url: fullUrl,
//       };
//     }
//     return null;
//   };

//   if (typeof docData === "string") {
//     const paths = docData
//       .split(",")
//       .map((s) => s.trim())
//       .filter(Boolean);
//     return paths
//       .map((path, idx) => processSingleDoc(path, idx))
//       .filter(Boolean);
//   }

//   if (Array.isArray(docData)) {
//     return docData
//       .map((item, idx) => processSingleDoc(item, idx))
//       .filter(Boolean);
//   }

//   if (typeof docData === "object") {
//     const docItem = processSingleDoc(docData, 0);
//     return docItem ? [docItem] : [];
//   }

//   return [];
// };

// // 1. Inner Room Component containing all Agora Hooks & UI
// const VideoRoomInner: React.FC<VideoConferenceProps> = ({
//   videoCallSession,
//   therapySessionId,
//   patientName,
//   onEndCall,
// }) => {
//   const searchParams = useSearchParams();
//   // SHIVM NEW CHANGE START
//   // Removed unused router after replacing closeSessionConfirmModal with EndSession modal
//   // SHIVM NEW CHANGE END
//   const appIdToUse = videoCallSession.APP_ID;
//   const { channel_name, token } = videoCallSession;
//   const loginUserData =
//     typeof window !== "undefined" ? localStorage.getItem("loginUser") : null;
//   const parsedUser = (() => {
//     try {
//       return loginUserData ? JSON.parse(loginUserData) : null;
//     } catch (error) {
//       console.error("Invalid loginUser data in localStorage:", error);
//       return null;
//     }
//   })();

//   // Get the full name with Dr. prefix
//   const doctorFirstName = parsedUser?.user?.name || "Doctor";
//   const doctorLastName = parsedUser?.user?.surname_one || "";
//   const doctorFullName = `Dr. ${doctorFirstName} ${doctorLastName}`.trim();

//   // Get profile picture from localStorage loginUser
//   const rawDoctorImg =
//     parsedUser?.user?.profile_image || parsedUser?.profile_image;
//   const doctorProfileImgUrl = rawDoctorImg
//     ? rawDoctorImg.startsWith("http") ||
//       rawDoctorImg.startsWith("data:") ||
//       rawDoctorImg.startsWith("/")
//       ? rawDoctorImg
//       : `${Base_image_url}${rawDoctorImg.startsWith("/") ? "" : "/"
//       }${rawDoctorImg}`
//     : "/images/dash-user-icon.svg";

//   // Camera Device Presence Detection
//   const [hasCameraDevice, setHasCameraDevice] = useState<boolean>(false);
//   const [micActive, setMicActive] = useState<boolean>(true);
//   const [cameraActive, setCameraActive] = useState<boolean>(false);

//   useEffect(() => {
//     let isMounted = true;
//     AgoraRTC.getCameras()
//       .then((cams) => {
//         if (isMounted) {
//           const available = Boolean(cams && cams.length > 0);
//           setHasCameraDevice(available);
//           setCameraActive(available);
//         }
//       })
//       .catch((err) => {
//         console.warn("Could not check camera devices:", err);
//         if (isMounted) {
//           setHasCameraDevice(false);
//           setCameraActive(false);
//         }
//       });

//     const handleDeviceChange = async () => {
//       try {
//         const cams = await AgoraRTC.getCameras();
//         if (isMounted) {
//           const available = Boolean(cams && cams.length > 0);
//           setHasCameraDevice(available);
//           if (!available) {
//             setCameraActive(false);
//           }
//         }
//       } catch (e) {
//         console.warn("Error checking camera devices on change:", e);
//       }
//     };

//     AgoraRTC.onCameraChanged = handleDeviceChange;
//     return () => {
//       isMounted = false;
//       AgoraRTC.onCameraChanged = undefined;
//     };
//   }, []);

//   // Agora Hooks (Audio always initialized; Camera initialized ONLY when camera device exists and is active)
//   const { localMicrophoneTrack } = useLocalMicrophoneTrack(true);
//   const localMicTrackRef = useRef(localMicrophoneTrack);
//   useEffect(() => {
//     localMicTrackRef.current = localMicrophoneTrack;
//   }, [localMicrophoneTrack]);

//   const { localCameraTrack, error: cameraError } = useLocalCameraTrack(
//     hasCameraDevice && cameraActive
//   );

//   useEffect(() => {
//     if (cameraError) {
//       console.warn("Camera track error:", cameraError);
//       setHasCameraDevice(false);
//       setCameraActive(false);
//     }
//   }, [cameraError]);

//   const remoteUsers = useRemoteUsers();
//   const remoteUsersRef = useRef(remoteUsers);
//   useEffect(() => {
//     remoteUsersRef.current = remoteUsers;
//   }, [remoteUsers]);
//   const primaryRemoteUser = remoteUsers[0];

//   // Dynamic Patient Name detection
//   const dynamicPatientName =
//     patientName ||
//     videoCallSession?.patient_name ||
//     searchParams.get("patient_name") ||
//     searchParams.get("patient") ||
//     searchParams.get("name") ||
//     (primaryRemoteUser ? `Patient (${primaryRemoteUser.uid})` : "John Carter");
//   const [joinedCallData, setJoinedCallData] = useState<any>(null);

//   // Global Profile Image & Display Name States
//   const [therapistImgUrl, setTherapistImgUrl] = useState<string>("");
//   const [therapistDisplayName, setTherapistDisplayName] = useState<string>("");
//   const [patientImgUrl, setPatientImgUrl] = useState<string>("");
//   const [patientDisplayName, setPatientDisplayName] = useState<string>("");

//   // Firebase Real-time Chat States
//   const [chatMessages, setChatMessages] = useState<FirebaseChatMessage[]>([]);
//   const [chatInputText, setChatInputText] = useState<string>("");
//   const chatTimelineRef = useRef<HTMLDivElement>(null);

//   // Call Leave / End States
//   const [showLeavePopup, setShowLeavePopup] = useState<boolean>(false);
//   const [isEndingCall, setIsEndingCall] = useState<boolean>(false);
//   const [isCallEnded, setIsCallEnded] = useState<boolean>(false);
//   const pendingDestinationRef = useRef<string | null>(null);
//   const isCallActive = Boolean(!isCallEnded);

//   // Extract raw session ID
//   const rawSessionId =
//     therapySessionId ||
//     videoCallSession?.therapy_session_id ||
//     searchParams.get("therapy_session_id") ||
//     searchParams.get("session_id") ||
//     searchParams.get("id");

//   // Audio recording & Speech recognition for ongoing video call transcript
//   const mediaRecorderRef = useRef<MediaRecorder | null>(null);
//   const audioChunksRef = useRef<Blob[]>([]);
//   const audioStreamRef = useRef<MediaStream | null>(null);
//   const localMicStreamRef = useRef<MediaStream | null>(null);
//   const transcriptTextRef = useRef<string>("");
//   const finalTranscriptRef = useRef<string>("");
//   const [transcriptText, setTranscriptText] = useState<string>(
//     "Session audio recording transcript."
//   );
//   const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
//   const mixAudioContextRef = useRef<AudioContext | null>(null);
//   const mixDestinationRef = useRef<MediaStreamAudioDestinationNode | null>(null);
//   const localAudioSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
//   const remoteAudioSourcesRef = useRef<Map<string, MediaStreamAudioSourceNode>>(
//     new Map()
//   );
//   const remoteAudioElementsRef = useRef<Map<string, HTMLAudioElement>>(
//     new Map()
//   );
//   const connectedRemoteAudioIdsRef = useRef<Set<string>>(new Set());

//   // Initialize Call Status in Firestore
//   const activeSessionId = String(
//     rawSessionId ??
//     therapySessionId ??
//     videoCallSession?.therapy_session_id ??
//     searchParams.get("therapy_session_id") ??
//     searchParams.get("session_id") ??
//     searchParams.get("id") ??
//     ""
//   ).trim();
//   const [callStatus, setCallStatus] = useState<"ongoing" | "ended">("ongoing");
//   const [isEndingVideoCall, setIsEndingVideoCall] = useState(false);
//   // SHIVM NEW CHANGE START
//   const [isCallEndedView, setIsCallEndedView] = useState(false);
//   // SHIVM NEW CHANGE END
//   const rightSidebarRef = useRef<HTMLDivElement | null>(null);

//   useEffect(() => {
//     if (rightSidebarRef.current) {
//       (rightSidebarRef.current as any).inert = isCallEndedView;
//     }
//   }, [isCallEndedView]);

//   useEffect(() => {
//     if (typeof window !== "undefined") {
//       (window as any).__onybaCallAlreadyEnded = false;
//     }
//     return () => {
//       if (typeof window !== "undefined") {
//         delete (window as any).__onybaCallAlreadyEnded;
//       }
//     };
//   }, []);

//   const sessionRef = useRef<DocumentReference | null>(null);
//   const hasTriggeredEndRef = useRef(false);
//   const isEndingCallRef = useRef(false);
//   const suppressOnEndCallRedirectRef = useRef(false);
//   const skipBeforeUnloadRef = useRef(false);
//   // SHIVM NEW CHANGE START
//   const pendingRecordingRef = useRef<{ blob: Blob; transcript: string } | null>(null);
//   const hasUploadedRecordingRef = useRef(false);
//   const recordingUploadPromiseRef = useRef<Promise<void> | null>(null);
//   const executeRecordingUploadRef = useRef<
//     ((blob: Blob, transcriptToSend: string) => Promise<unknown>) | null
//   >(null);
//   const isSpeechStoppedRef = useRef(false);
//   const accumulatedSpeechRef = useRef("");
//   // SHIVM NEW CHANGE END

//   useEffect(() => {
//     if (!activeSessionId) {
//       sessionRef.current = null;
//       return;
//     }

//     let isMounted = true;
//     hasTriggeredEndRef.current = false;
//     isEndingCallRef.current = false;
//     // SHIVM NEW CHANGE START
//     pendingRecordingRef.current = null;
//     hasUploadedRecordingRef.current = false;
//     recordingUploadPromiseRef.current = null;
//     isSpeechStoppedRef.current = false;
//     accumulatedSpeechRef.current = "";
//     // SHIVM NEW CHANGE END

//     const callDocRef = doc(db, "video_session_calls", activeSessionId);
//     sessionRef.current = callDocRef;

//     const initializeCall = async () => {
//       try {
//         await runTransaction(db, async (transaction) => {
//           const snapshot = await transaction.get(callDocRef);

//           if (!snapshot.exists()) {
//             const therapistId =
//               parsedUser?.user?.id || videoCallSession?.therapist_uid || "";

//             transaction.set(callDocRef, {
//               status: "ongoing",
//               ...(therapistId ? { therapist_id: String(therapistId) } : {}),
//               createdAt: serverTimestamp(),
//             });
//           }
//         });
//       } catch (error) {
//         console.error("Firestore initialization failed:", error);
//       }
//     };

//     initializeCall();

//     const unsubscribe = onSnapshot(
//       callDocRef,
//       (snapshot) => {
//         if (!isMounted || !snapshot.exists()) return;

//         const status = snapshot.data()?.status;

//         if (status === "ended") {
//           setCallStatus("ended");
//           if (suppressOnEndCallRedirectRef.current) {
//             return;
//           }
//           setIsCallEnded(true);
//           setIsEndingCall(false);
//           isEndingCallRef.current = true;

//           if (!hasTriggeredEndRef.current) {
//             hasTriggeredEndRef.current = true;
//             onEndCall?.();
//           }
//         } else if (status === "ongoing") {
//           setCallStatus("ongoing");
//         }
//       },
//       (error) => {
//         console.error("Firestore listener error:", error);
//       }
//     );

//     return () => {
//       isMounted = false;
//       unsubscribe();
//     };
//   }, [activeSessionId]);

//   const recognitionRef = useRef<any>(null);

//   const cleanupAudioMix = useCallback(() => {
//     try {
//       if (localAudioSourceRef.current) {
//         try {
//           localAudioSourceRef.current.disconnect();
//         } catch (e) { }
//         localAudioSourceRef.current = null;
//       }

//       remoteAudioSourcesRef.current.forEach((source) => {
//         try {
//           source.disconnect();
//         } catch (e) { }
//       });
//       remoteAudioSourcesRef.current.clear();

//       remoteAudioElementsRef.current.forEach((audioEl) => {
//         try {
//           audioEl.pause();
//           audioEl.srcObject = null;
//         } catch (e) { }
//       });
//       remoteAudioElementsRef.current.clear();
//       connectedRemoteAudioIdsRef.current.clear();

//       if (audioStreamRef.current) {
//         audioStreamRef.current.getTracks().forEach((track) => {
//           if (track.readyState !== "ended") track.stop();
//         });
//         audioStreamRef.current = null;
//       }

//       if (localMicStreamRef.current) {
//         localMicStreamRef.current.getTracks().forEach((track) => {
//           if (track.readyState !== "ended") track.stop();
//         });
//         localMicStreamRef.current = null;
//       }

//       const context = mixAudioContextRef.current;
//       mixAudioContextRef.current = null;
//       mixDestinationRef.current = null;
//       if (context && context.state !== "closed") {
//         void context.close().catch(() => { });
//       }
//     } catch (err) {
//       console.error("Audio mix cleanup failed:", err);
//     }
//   }, []);

//   const connectRemoteUsersToMix = useCallback((users: typeof remoteUsers) => {
//     const audioCtx = mixAudioContextRef.current;
//     const destination = mixDestinationRef.current;
//     if (!audioCtx || !destination || audioCtx.state === "closed") return;

//     if (audioCtx.state === "suspended") {
//       audioCtx.resume().catch(() => { });
//     }

//     users.forEach((user) => {
//       const track = user.audioTrack?.getMediaStreamTrack?.();
//       if (!track || track.readyState !== "live") return;
//       const trackKey = `${user.uid}_${track.id}`;
//       if (!connectedRemoteAudioIdsRef.current.has(trackKey)) {
//         try {
//           const remoteStream = new MediaStream([track]);

//           // Force Chromium WebRTC audio decoder to pump frames into MediaStreamAudioSourceNode
//           const hiddenSink = new Audio();
//           hiddenSink.srcObject = remoteStream;
//           hiddenSink.muted = true;
//           hiddenSink.autoplay = true;
//           void hiddenSink.play().catch(() => { });
//           remoteAudioElementsRef.current.set(trackKey, hiddenSink);

//           const remoteSource = audioCtx.createMediaStreamSource(remoteStream);
//           const remoteGain = audioCtx.createGain();
//           remoteGain.gain.value = 1.5;
//           remoteSource.connect(remoteGain);
//           remoteGain.connect(destination);

//           remoteAudioSourcesRef.current.set(trackKey, remoteSource);
//           connectedRemoteAudioIdsRef.current.add(trackKey);
//           console.log("🔊 Connected remote user audio to mix:", {
//             trackKey,
//             muted: track.muted,
//             enabled: track.enabled,
//             readyState: track.readyState,
//             audioCtxState: audioCtx.state,
//           });
//         } catch (err) {
//           console.warn("Failed to connect remote audio track:", err);
//         }
//       }
//     });
//   }, []);

//   const startAudioAndTranscriptCapture = useCallback(
//     async (isCancelled?: () => boolean) => {
//       try {
//         if (
//           typeof window === "undefined" ||
//           !navigator.mediaDevices?.getUserMedia ||
//           typeof MediaRecorder === "undefined"
//         ) {
//           return;
//         }
//         if (mediaRecorderRef.current?.state === "recording") return;

//         cleanupAudioMix();

//         // 1. Local Mic access lo (fallback to Agora's mic track if getUserMedia fails)
//         let localStream: MediaStream;
//         let micSource = "getUserMedia";
//         try {
//           localStream = await navigator.mediaDevices.getUserMedia({
//             audio: {
//               echoCancellation: true,
//               noiseSuppression: true,
//               autoGainControl: true,
//             },
//           });
//         } catch (micErr) {
//           console.warn("getUserMedia failed, trying Agora mic track:", micErr);
//           const agoraTrack = localMicTrackRef.current?.getMediaStreamTrack?.();
//           if (!agoraTrack || agoraTrack.readyState !== "live") {
//             throw micErr;
//           }
//           micSource = "agoraTrack.clone";
//           localStream = new MediaStream([agoraTrack.clone()]);
//         }
//         if (isCancelled?.()) {
//           localStream.getTracks().forEach((track) => track.stop());
//           return;
//         }
//         localMicStreamRef.current = localStream;
//         console.log("🎙️ Recording mic stream ready:", {
//           micSource,
//           tracks: localStream.getAudioTracks().map((t) => ({
//             label: t.label,
//             enabled: t.enabled,
//             muted: t.muted,
//             readyState: t.readyState,
//           })),
//         });

//         // 2. AudioContext setup karo (Local + Remote two-way mixing ke liye)
//         let recordStream: MediaStream = localStream;
//         try {
//           const AudioCtx =
//             window.AudioContext || (window as any).webkitAudioContext;
//           if (AudioCtx) {
//             const audioCtx = new AudioCtx();
//             if (audioCtx.state === "suspended") {
//               await audioCtx.resume().catch(() => { });
//             }
//             const destination = audioCtx.createMediaStreamDestination();
//             const localSource = audioCtx.createMediaStreamSource(localStream);
//             localSource.connect(destination);
//             localAudioSourceRef.current = localSource;

//             mixAudioContextRef.current = audioCtx;
//             mixDestinationRef.current = destination;
//             connectedRemoteAudioIdsRef.current.clear();
//             remoteAudioSourcesRef.current.clear();

//             // Connect any remote users already in the call
//             connectRemoteUsersToMix(remoteUsersRef.current);
//             recordStream = destination.stream;
//           }
//         } catch (mixErr) {
//           console.warn(
//             "AudioContext mixing failed, falling back to localStream:",
//             mixErr
//           );
//           recordStream = localStream;
//         }
//         audioStreamRef.current = recordStream;

//         // 3. Mixed stream ko MediaRecorder mein pass karo
//         const supportedMimeTypes = [
//           "audio/webm;codecs=opus",
//           "audio/webm",
//           "audio/mp4",
//         ];
//         const selectedMimeType = supportedMimeTypes.find((mimeType) =>
//           MediaRecorder.isTypeSupported(mimeType)
//         );
//         const mediaRecorder = selectedMimeType
//           ? new MediaRecorder(recordStream, { mimeType: selectedMimeType })
//           : new MediaRecorder(recordStream);
//         mediaRecorderRef.current = mediaRecorder;
//         audioChunksRef.current = [];
//         console.log("🔴 MediaRecorder initialized:", {
//           mimeType: mediaRecorder.mimeType,
//           state: mediaRecorder.state,
//           mixedTracks: recordStream.getAudioTracks().length,
//         });

//         mediaRecorder.ondataavailable = (e) => {
//           if (e.data && e.data.size > 0) {
//             audioChunksRef.current.push(e.data);
//             console.log("Chunk aaya:", e.data.size, "bytes");
//           }
//         };

//         mediaRecorder.onerror = (event: any) => {
//           console.error("MediaRecorder error:", event?.error || event);
//         };

//         mediaRecorder.onstop = () => {
//           const mimeType = mediaRecorder.mimeType || "audio/webm";
//           const finalBlob = new Blob(audioChunksRef.current, {
//             type: mimeType,
//           });
//           setAudioBlob(finalBlob);
//           console.log(
//             "✅ Final Audio Blob:",
//             finalBlob.size,
//             "bytes, chunks:",
//             audioChunksRef.current.length,
//             "type:",
//             finalBlob.type
//           );
//           cleanupAudioMix();
//         };

//         mediaRecorder.start(1000); // Har 1 sec me chunk capture karega

//         // 4. Live Speech-to-Text (Sirf local mic ke liye kaam karega)
//         const SpeechRecognition =
//           (window as any).SpeechRecognition ||
//           (window as any).webkitSpeechRecognition;

//         if (SpeechRecognition) {
//           // SHIVM NEW CHANGE START
//           isSpeechStoppedRef.current = false;
//           const recognition = new SpeechRecognition();
//           recognition.continuous = true;
//           recognition.interimResults = true;
//           recognition.lang = "en-US";

//           recognition.onresult = (event: any) => {
//             let interimText = "";
//             let finalizedChunk = "";
//             for (let i = event.resultIndex; i < event.results.length; i++) {
//               const phrase = event.results[i][0].transcript;
//               if (event.results[i].isFinal) {
//                 finalizedChunk += phrase + " ";
//               } else {
//                 interimText += phrase;
//               }
//             }
//             if (finalizedChunk) {
//               accumulatedSpeechRef.current = `${accumulatedSpeechRef.current} ${finalizedChunk}`.trim();
//             }
//             const combined = `${accumulatedSpeechRef.current} ${interimText}`.trim();
//             if (combined) {
//               transcriptTextRef.current = combined;
//               finalTranscriptRef.current = combined;
//               setTranscriptText(combined);
//             }
//           };

//           recognition.onerror = (err: any) => {
//             console.warn("Speech error:", err?.error);
//           };

//           recognition.onend = () => {
//             if (!isCancelled?.() && !isSpeechStoppedRef.current && !isEndingCallRef.current) {
//               try {
//                 recognition.start();
//               } catch {
//                 // Ignore if already started or browser disallowed restart
//               }
//             }
//           };

//           recognition.start();
//           recognitionRef.current = recognition;
//           // SHIVM NEW CHANGE END
//         }
//       } catch (err) {
//         console.error("Mic / Audio Mix Error:", err);
//         cleanupAudioMix();
//       }
//     },
//     [cleanupAudioMix, connectRemoteUsersToMix]
//   );

//   // Connect remote users' audio tracks dynamically whenever they join or publish audio
//   useEffect(() => {
//     connectRemoteUsersToMix(remoteUsers);
//   }, [remoteUsers, connectRemoteUsersToMix]);

//   // Poll remoteUsers every 500ms while recording so late Agora audioTracks are never missed
//   useEffect(() => {
//     const intervalId = window.setInterval(() => {
//       if (mediaRecorderRef.current?.state === "recording") {
//         connectRemoteUsersToMix(remoteUsersRef.current);
//       }
//     }, 500);
//     return () => window.clearInterval(intervalId);
//   }, [connectRemoteUsersToMix]);

//   // Ensure suspended AudioContext resumes on first user interaction
//   useEffect(() => {
//     const resumeCtx = () => {
//       if (mixAudioContextRef.current?.state === "suspended") {
//         mixAudioContextRef.current.resume().catch(() => { });
//       }
//     };
//     window.addEventListener("pointerdown", resumeCtx);
//     window.addEventListener("keydown", resumeCtx);
//     return () => {
//       window.removeEventListener("pointerdown", resumeCtx);
//       window.removeEventListener("keydown", resumeCtx);
//     };
//   }, []);

//   useEffect(() => {
//     let cancelled = false;
//     void startAudioAndTranscriptCapture(() => cancelled);

//     return () => {
//       cancelled = true;
//       if (
//         mediaRecorderRef.current &&
//         mediaRecorderRef.current.state !== "inactive"
//       ) {
//         try {
//           mediaRecorderRef.current.stop();
//         } catch (e) { }
//       }
//       // SHIVM NEW CHANGE START
//       isSpeechStoppedRef.current = true;
//       // SHIVM NEW CHANGE END
//       if (recognitionRef.current) {
//         try {
//           recognitionRef.current.stop();
//         } catch (e) { }
//       }
//       if (audioStreamRef.current) {
//         audioStreamRef.current.getTracks().forEach((track) => track.stop());
//       }
//     };
//   }, [startAudioAndTranscriptCapture]);

//   // Retry starting audio capture once Agora mic track is ready if initial mount attempt failed
//   useEffect(() => {
//     if (
//       localMicrophoneTrack &&
//       !isCallEnded &&
//       mediaRecorderRef.current?.state !== "recording"
//     ) {
//       void startAudioAndTranscriptCapture();
//     }
//   }, [localMicrophoneTrack, isCallEnded, startAudioAndTranscriptCapture]);

//   const getRecordingData = useCallback(async (): Promise<{
//     blob: Blob;
//     transcript: string;
//   }> => {
//     // SHIVM NEW CHANGE START
//     isSpeechStoppedRef.current = true;
//     // SHIVM NEW CHANGE END
//     if (recognitionRef.current) {
//       try {
//         recognitionRef.current.stop();
//       } catch (e) { }
//     }

//     let finalBlob: Blob;

//     if (
//       mediaRecorderRef.current &&
//       mediaRecorderRef.current.state !== "inactive"
//     ) {
//       const recorder = mediaRecorderRef.current;
//       finalBlob = await new Promise<Blob>((resolve) => {
//         let resolved = false;
//         const finish = () => {
//           if (resolved) return;
//           resolved = true;
//           if (audioStreamRef.current) {
//             audioStreamRef.current.getTracks().forEach((track) => track.stop());
//           }
//           const mimeType = recorder.mimeType || "audio/webm";
//           const blob = new Blob(audioChunksRef.current, { type: mimeType });
//           console.log(
//             "getRecordingData finalBlob:",
//             blob.size,
//             "bytes, chunks:",
//             audioChunksRef.current.length,
//             "type:",
//             blob.type
//           );
//           setAudioBlob(blob);
//           resolve(blob);
//         };

//         recorder.addEventListener("stop", finish, { once: true });
//         setTimeout(finish, 3000);

//         try {
//           recorder.stop();
//         } catch (e) {
//           finish();
//         }
//       });
//     } else {
//       finalBlob =
//         audioBlob || new Blob(audioChunksRef.current, { type: "audio/webm" });
//       console.log(
//         "getRecordingData (already inactive) blob:",
//         finalBlob.size,
//         "bytes, chunks:",
//         audioChunksRef.current.length
//       );
//     }

//     const finalText = (
//       transcriptTextRef.current ||
//       finalTranscriptRef.current ||
//       transcriptText ||
//       ""
//     ).trim();

//     return {
//       blob: finalBlob,
//       transcript: finalText || "Session audio recording transcript.",
//     };
//   }, [audioBlob, transcriptText]);

//   // Expose getRecordingData globally so Header's EndSession modal can also fetch active recording
//   useEffect(() => {
//     if (typeof window !== "undefined") {
//       (window as any).__onybaGetRecordingData = getRecordingData;
//     }
//     return () => {
//       if (typeof window !== "undefined") {
//         delete (window as any).__onybaGetRecordingData;
//       }
//     };
//   }, [getRecordingData]);

//   // Private Notes State & Rich Text Editor Handlers
//   const [privateNotesText, setPrivateNotesText] = useState<string>("");
//   const [isSubmittingPrivateNotes, setIsSubmittingPrivateNotes] =
//     useState<boolean>(false);
//   const [isNotesExpanded, setIsNotesExpanded] = useState<boolean>(false);
//   const [isVideoZoomed, setIsVideoZoomed] = useState<boolean>(false);
//   const videoPanelRef = useRef<HTMLDivElement>(null);
//   const privateNotesEditorRef = useRef<HTMLDivElement>(null);

//   const toggleZoomScreen = useCallback(() => {
//     setIsVideoZoomed((prev) => {
//       const next = !prev;
//       if (next) {
//         const elem = videoPanelRef.current;
//         if (elem) {
//           if (elem.requestFullscreen) {
//             elem.requestFullscreen().catch(() => { });
//           } else if ((elem as any).webkitRequestFullscreen) {
//             (elem as any).webkitRequestFullscreen();
//           } else if ((elem as any).msRequestFullscreen) {
//             (elem as any).msRequestFullscreen();
//           }
//         }
//       } else if (
//         typeof document !== "undefined" &&
//         (document.fullscreenElement ||
//           (document as any).webkitFullscreenElement)
//       ) {
//         if (document.exitFullscreen) {
//           document.exitFullscreen().catch(() => { });
//         } else if ((document as any).webkitExitFullscreen) {
//           (document as any).webkitExitFullscreen();
//         }
//       }

//       setTimeout(() => {
//         if (typeof window !== "undefined") {
//           window.dispatchEvent(new Event("resize"));
//         }
//       }, 150);
//       return next;
//     });
//   }, []);

//   useEffect(() => {
//     const handleFullscreenChange = () => {
//       const isFull = Boolean(
//         document.fullscreenElement || (document as any).webkitFullscreenElement
//       );
//       setIsVideoZoomed(isFull);
//       setTimeout(() => {
//         if (typeof window !== "undefined") {
//           window.dispatchEvent(new Event("resize"));
//         }
//       }, 150);
//     };

//     document.addEventListener("fullscreenchange", handleFullscreenChange);
//     document.addEventListener("webkitfullscreenchange", handleFullscreenChange);

//     const handleKeyDown = (e: KeyboardEvent) => {
//       if (e.key === "Escape" && isVideoZoomed) {
//         toggleZoomScreen();
//       }
//     };
//     window.addEventListener("keydown", handleKeyDown);

//     return () => {
//       document.removeEventListener("fullscreenchange", handleFullscreenChange);
//       document.removeEventListener(
//         "webkitfullscreenchange",
//         handleFullscreenChange
//       );
//       window.removeEventListener("keydown", handleKeyDown);
//     };
//   }, [isVideoZoomed, toggleZoomScreen]);

//   useEffect(() => {
//     if (typeof document === "undefined") return;
//     if (isVideoZoomed) {
//       document.body.classList.add("video-zoomed-active");
//     } else {
//       document.body.classList.remove("video-zoomed-active");
//     }
//     return () => {
//       document.body.classList.remove("video-zoomed-active");
//     };
//   }, [isVideoZoomed]);

//   const execNotesCommand = (command: string, value?: string) => {
//     document.execCommand(command, false, value);
//     if (privateNotesEditorRef.current) {
//       privateNotesEditorRef.current.focus();
//       setPrivateNotesText(privateNotesEditorRef.current.innerHTML);
//     }
//   };

//   const clearPrivateNotes = () => {
//     setPrivateNotesText("");
//     if (privateNotesEditorRef.current) {
//       privateNotesEditorRef.current.innerHTML = "";
//     }
//   };

//   const handleSavePrivateNotes = async () => {
//     if (!rawSessionId) {
//       toast.error("Session ID is required to save notes.");
//       return;
//     }

//     setIsSubmittingPrivateNotes(true);
//     try {
//       const payload = {
//         session_id: String(rawSessionId),
//         type: "private",
//         notes: privateNotesText,
//       };

//       const response = await requestApi({
//         endpoint: "/api/submit-notes",
//         method: "POST",
//         data: payload,
//         isFormData: false,
//       });

//       if (response && (response.success || response.status)) {
//         toast.success("Private notes submitted successfully!");
//       } else {
//         toast.error(response?.message || "Failed to submit private notes.");
//       }
//     } catch (err: any) {
//       console.error("Error submitting private notes:", err);
//       toast.error(
//         err?.response?.data?.message ||
//         err?.message ||
//         "Error submitting private notes"
//       );
//     } finally {
//       setIsSubmittingPrivateNotes(false);
//     }
//   };

//   const fetchSessionDetails = useCallback(async () => {
//     if (!rawSessionId) return;
//     try {
//       const response = await requestApi({
//         endpoint: `get-session-details/${rawSessionId}`,
//         method: "POST",
//         data: {
//           therapy_session_id: String(rawSessionId),
//         },
//       });

//       if (response && (response.success || response.status || response.data)) {
//         const data = response.data || response;
//         const notes =
//           data.therapist_private_notes ||
//           data.private_notes ||
//           data.therapist_notes ||
//           data.notes ||
//           "";
//         if (notes) {
//           setPrivateNotesText(notes);
//           if (privateNotesEditorRef.current) {
//             privateNotesEditorRef.current.innerHTML = notes;
//           }
//         }
//       }
//     } catch (err) {
//       console.error("Error fetching session details in VideoConfrence:", err);
//     }
//   }, [rawSessionId]);

//   useEffect(() => {
//     fetchSessionDetails();
//   }, [fetchSessionDetails]);

//   useEffect(() => {
//     if (
//       privateNotesEditorRef.current &&
//       privateNotesText &&
//       !privateNotesEditorRef.current.innerHTML
//     ) {
//       privateNotesEditorRef.current.innerHTML = privateNotesText;
//     }
//   }, [privateNotesText]);

//   // Documents & Attachments States
//   const [docTab, setDocTab] = useState<"therapist" | "patient">("therapist");
//   const [therapistDocuments, setTherapistDocuments] = useState<any[]>([]);
//   const [patientDocuments, setPatientDocuments] = useState<any[]>([]);
//   const [isUploadingDoc, setIsUploadingDoc] = useState<boolean>(false);
//   const [isFetchingDocs, setIsFetchingDocs] = useState<boolean>(false);
//   const docFileInputRef = useRef<HTMLInputElement>(null);

//   const fetchSessionDocuments = useCallback(async () => {
//     const sessionId =
//       therapySessionId ||
//       videoCallSession?.therapy_session_id ||
//       searchParams.get("therapy_session_id") ||
//       searchParams.get("session_id") ||
//       searchParams.get("id");

//     if (!sessionId) return;

//     setIsFetchingDocs(true);
//     try {
//       const response = await requestApi({
//         endpoint: `get-session-documents/${sessionId}`,
//         method: "POST",
//       });

//       const docData =
//         response?.data?.documents ||
//         response?.data ||
//         response?.documents ||
//         response;
//       if (docData) {
//         const therapistDocs = getDocList(
//           docData.therapist_document ||
//           docData.shared_by_therapist ||
//           docData.therapist_documents
//         );
//         const patientDocs = getDocList(
//           docData.patient_document ||
//           docData.shared_by_patient ||
//           docData.patient_documents
//         );
//         setTherapistDocuments(therapistDocs);
//         setPatientDocuments(patientDocs);
//       }
//     } catch (err) {
//       console.error("Error fetching session documents in VideoConfrence:", err);
//     } finally {
//       setIsFetchingDocs(false);
//     }
//   }, [therapySessionId, videoCallSession, searchParams]);

//   useEffect(() => {
//     fetchSessionDocuments();
//   }, [fetchSessionDocuments]);

//   const handleDocumentUpload = async (
//     e: React.ChangeEvent<HTMLInputElement>
//   ) => {
//     const file = e.target.files?.[0];
//     if (!file || !rawSessionId) return;

//     setIsUploadingDoc(true);
//     try {
//       const parsedSessionId = parseInt(String(rawSessionId), 10);
//       const formData = new FormData();
//       formData.append("session_id", parsedSessionId.toString());
//       formData.append("type", "therapist");
//       formData.append("document", file);

//       let authToken: string | undefined;
//       try {
//         const savedDetails = localStorage.getItem("loginUser");
//         const parsed = savedDetails ? JSON.parse(savedDetails) : null;
//         authToken = parsed?.token;
//       } catch (err) {
//         console.error("Error reading token:", err);
//       }

//       const res = await axios.post("/api/upload-session-documents", formData, {
//         headers: {
//           Accept: "*/*",
//           ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
//         },
//       });

//       const response = res.data;

//       if (
//         response &&
//         (response.success || response.code === 200 || response.status)
//       ) {
//         toast.success("Document uploaded successfully!");
//         const extMatch = file.name.match(/\.([a-zA-Z0-9]+)$/);

//         const uploadedFilePath = Array.isArray(response?.data)
//           ? response.data[0]
//           : response?.data?.file_url ||
//           response?.data?.url ||
//           response?.data?.document;

//         const uploadedDocObj = {
//           id: Date.now(),
//           file_name: file.name,
//           file_type: extMatch ? extMatch[1].toUpperCase() : "DOC",
//           file_url: uploadedFilePath || URL.createObjectURL(file),
//         };

//         setTherapistDocuments((prev) => [...prev, uploadedDocObj]);
//         fetchSessionDocuments();
//       } else {
//         toast.error(response?.message || "Failed to upload document.");
//       }
//     } catch (err: any) {
//       console.error("Error uploading document in VideoConference:", err);
//       toast.error(
//         err?.response?.data?.message ||
//         err?.message ||
//         "Error uploading document"
//       );
//     } finally {
//       setIsUploadingDoc(false);
//       if (e.target) e.target.value = "";
//     }
//   };

//   const chatChannelName = `session_${rawSessionId}`;

//   const getMsgTime = (msg: FirebaseChatMessage): number => {
//     const extractMs = (val: any): number => {
//       if (val === null || val === undefined) return 0;

//       if (typeof val?.toMillis === "function") {
//         try {
//           const res = val.toMillis();
//           if (typeof res === "number" && !isNaN(res) && res > 0) return res;
//         } catch (e) { }
//       }
//       if (typeof val?.toDate === "function") {
//         try {
//           const d = val.toDate();
//           if (d && !isNaN(d.getTime())) return d.getTime();
//         } catch (e) { }
//       }

//       if (
//         typeof val?.seconds === "number" &&
//         !isNaN(val.seconds) &&
//         val.seconds > 0
//       ) {
//         return val.seconds * 1000;
//       }

//       if (typeof val === "number" && !isNaN(val) && val > 0) {
//         if (val < 1e11) return val * 1000;
//         return val;
//       }

//       if (typeof val === "string" && val.trim() !== "") {
//         const parsed = new Date(val).getTime();
//         if (
//           !isNaN(parsed) &&
//           parsed > 0 &&
//           new Date(parsed).getFullYear() > 1970
//         ) {
//           return parsed;
//         }
//       }

//       return 0;
//     };

//     const candidateFields = [
//       msg.timestamp,
//       msg.created_at,
//       (msg as any).createdAt,
//       (msg as any).time,
//       (msg as any).date,
//       (msg as any).sentAt,
//     ];

//     for (const field of candidateFields) {
//       const ms = extractMs(field);
//       if (ms > 0) return ms;
//     }

//     return 0;
//   };

//   useEffect(() => {
//     if (!db || !chatChannelName) return;

//     const messagesCollection = collection(
//       db,
//       "chats",
//       chatChannelName,
//       "messages"
//     );

//     const unsubscribe = onSnapshot(
//       messagesCollection,
//       (snapshot) => {
//         const msgs: FirebaseChatMessage[] = [];
//         snapshot.forEach((docSnap) => {
//           const data = docSnap.data();
//           msgs.push({ id: docSnap.id, ...data });

//           const isPatientSender =
//             data.senderId?.startsWith("patient") ||
//             data.sender_type === "patient" ||
//             data.sender_type === "client";

//           if (isPatientSender && data.seen === false && docSnap.id) {
//             try {
//               updateDoc(
//                 doc(db, "chats", chatChannelName, "messages", docSnap.id),
//                 { seen: true }
//               );
//             } catch (err) {
//               console.error("Error updating seen status:", err);
//             }
//           }
//         });

//         msgs.sort((a, b) => getMsgTime(a) - getMsgTime(b));
//         setChatMessages(msgs);
//       },
//       (err) => {
//         console.error("Firebase chat snapshot listener error:", err);
//       }
//     );

//     return () => unsubscribe();
//   }, [chatChannelName]);

//   useEffect(() => {
//     if (chatTimelineRef.current) {
//       chatTimelineRef.current.scrollTop = chatTimelineRef.current.scrollHeight;
//     }
//   }, [chatMessages]);

//   const handleSendChatMessage = async (e?: React.FormEvent) => {
//     if (e) e.preventDefault();
//     const textToSend = chatInputText.trim();
//     if (!textToSend || !db || !chatChannelName) return;

//     try {
//       const messagesCollection = collection(
//         db,
//         "chats",
//         chatChannelName,
//         "messages"
//       );
//       setChatInputText("");
//       const therapistId = parsedUser?.user?.id || videoCallSession?.uid || "";
//       const currentSenderId = therapistId
//         ? `therapist_${therapistId}`
//         : "therapist";

//       await addDoc(messagesCollection, {
//         message: textToSend,
//         text: textToSend,
//         senderId: currentSenderId,
//         receiverId: "patient",
//         seen: false,
//         timestamp: Date.now(),
//         sender: doctorFullName || "Doctor",
//         sender_name: doctorFullName || "Doctor",
//         sender_type: "therapist",
//         sender_id: therapistId || "therapist",
//         created_at: new Date().toISOString(),
//       });
//     } catch (err) {
//       console.error("Error sending message to Firebase Firestore:", err);
//     }
//   };

//   const formatChatTime = (msg: FirebaseChatMessage): string => {
//     const ms = getMsgTime(msg);

//     if (ms > 0) {
//       const d = new Date(ms);

//       if (!isNaN(d.getTime()) && d.getFullYear() > 1970) {
//         return d.toLocaleTimeString("en-GB", {
//           hour: "2-digit",
//           minute: "2-digit",
//           second: "2-digit",
//           hour12: false,
//         });
//       }
//     }

//     const candidateFields = [
//       msg.timestamp,
//       msg.created_at,
//       (msg as any).createdAt,
//       (msg as any).time,
//       (msg as any).date,
//     ];

//     for (const field of candidateFields) {
//       if (typeof field === "string") {
//         const value = field.trim();

//         const match = value.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?$/i);

//         if (match) {
//           let hour = Number(match[1]);
//           const minute = match[2];
//           const second = match[3] || "00";
//           const period = match[4]?.toUpperCase();

//           if (period) {
//             if (hour < 1 || hour > 12) continue;
//             if (period === "PM" && hour !== 12) hour += 12;
//             if (period === "AM" && hour === 12) hour = 0;
//           } else if (hour > 23) {
//             continue;
//           }

//           return `${String(hour).padStart(2, "0")}:${minute}:${second}`;
//         }
//       }
//     }

//     return "";
//   };

//   useEffect(() => {
//     const notifyCallJoined = async () => {
//       try {
//         const sessionId =
//           therapySessionId || videoCallSession.therapy_session_id || "";

//         if (!sessionId) return;

//         const res = await requestApi({
//           endpoint: "therapist-call-joined",
//           method: "POST",
//           data: { therapy_session_id: sessionId },
//           isFormData: false,
//         });
//         if (res && (res.success || res.code === 200) && res.data) {
//           setJoinedCallData(res.data);
//           if (typeof window !== "undefined") {
//             window.localStorage.setItem(
//               `call_joined_${sessionId}`,
//               JSON.stringify(res.data)
//             );
//             window.dispatchEvent(
//               new CustomEvent("callJoinedUpdated", { detail: res.data })
//             );
//           }
//         }
//       } catch (err) {
//         console.error("therapist-call-joined API call error:", err);
//       }
//     };

//     notifyCallJoined();
//   }, [therapySessionId, videoCallSession]);

//   useEffect(() => {
//     const getFullImgUrl = (
//       imgRelPath?: string,
//       fallback: string = "/images/header-user-right-profile.svg"
//     ) => {
//       if (!imgRelPath) return fallback;
//       const trimmed = imgRelPath.trim();
//       if (!trimmed) return fallback;
//       if (
//         trimmed.startsWith("http://") ||
//         trimmed.startsWith("https://") ||
//         trimmed.startsWith("data:")
//       ) {
//         return trimmed;
//       }
//       return `${Base_image_url.replace(/\/+$/, "")}/${trimmed.replace(
//         /^\/+/,
//         ""
//       )}`;
//     };

//     const therapistData = joinedCallData?.therapist;
//     const patientData = joinedCallData?.patient;

//     const tName = therapistData?.name
//       ? `Dr. ${therapistData.name} ${therapistData.surname_one || ""}`.trim() +
//       " (Host)"
//       : `${doctorFullName} (Host)`;

//     const tImg = therapistData?.profile_image
//       ? getFullImgUrl(therapistData.profile_image, doctorProfileImgUrl)
//       : doctorProfileImgUrl;

//     const pName = patientData?.name
//       ? `${patientData.name} ${patientData.surname_one || ""}`.trim()
//       : dynamicPatientName || "Patient";

//     const pImg = patientData?.profile_image
//       ? getFullImgUrl(
//         patientData.profile_image,
//         "/images/header-user-right-profile.svg"
//       )
//       : "/images/header-user-right-profile.svg";

//     setTherapistDisplayName(tName);
//     setTherapistImgUrl(tImg);
//     setPatientDisplayName(pName);
//     setPatientImgUrl(pImg);
//   }, [joinedCallData, doctorFullName, doctorProfileImgUrl, dynamicPatientName]);

//   // Join Agora Channel
//   useJoin({
//     appid: appIdToUse,
//     channel: channel_name,
//     token: token || null,
//     uid: videoCallSession.uid ? Number(videoCallSession.uid) : null,
//   });

//   // Publish Audio & Video Tracks independently
//   usePublish([localMicrophoneTrack], Boolean(localMicrophoneTrack));
//   usePublish(
//     [localCameraTrack],
//     Boolean(localCameraTrack && hasCameraDevice && cameraActive)
//   );

//   const executeRecordingUpload = async (
//     blob: Blob,
//     transcriptToSend: string
//   ) => {
//     const sessionId =
//       activeSessionId ||
//       rawSessionId ||
//       therapySessionId ||
//       videoCallSession.therapy_session_id ||
//       searchParams.get("therapy_session_id") ||
//       searchParams.get("session_id") ||
//       searchParams.get("id") ||
//       "";

//     if (!blob || blob.size === 0) {
//       throw new Error("Recorded audio blob is empty (0 bytes)");
//     }

//     const audioFile = new File(
//       [blob],
//       `session_recording_${sessionId}_${Date.now()}.webm`,
//       {
//         type: "audio/webm",
//       }
//     );

//     const textToSend = (
//       transcriptToSend || "Session audio recording transcript."
//     ).trim();

//     const formData = new FormData();
//     formData.append("therapy_session_id", String(sessionId));
//     formData.append("session_recording_url", audioFile);
//     // SHIVM NEW CHANGE START
//     formData.append("session_recording_text", textToSend);
//     // SHIVM NEW CHANGE END
//     formData.append("transcript", textToSend);

//     let authToken: string | undefined;
//     try {
//       const savedDetails = localStorage.getItem("loginUser");
//       const parsed = savedDetails ? JSON.parse(savedDetails) : null;
//       authToken = parsed?.token;
//     } catch (err) {
//       console.error("Error reading token:", err);
//     }

//     const uploadUrl = "/api/store-session-recording";
//     const blobUrl = URL.createObjectURL(blob);

//     try {
//       console.log("📤 [VideoConfrence] Uploading recording:", {
//         url: uploadUrl,
//         therapy_session_id: String(sessionId),
//         fileName: audioFile.name,
//         fileSizeBytes: audioFile.size,
//         fileType: audioFile.type,
//         blobUrl,
//         transcript: textToSend,
//         hasAuthToken: Boolean(authToken),
//       });

//       const res = await axios.post(uploadUrl, formData, {
//         headers: {
//           Accept: "*/*",
//           ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
//         },
//       });
//       console.log("✅ [VideoConfrence] Upload response:", res.status, res.data);

//       return res.data;
//     } finally {
//       URL.revokeObjectURL(blobUrl);
//     }
//   };

//   // SHIVM NEW CHANGE START
//   const resolveCurrentSessionId = useCallback(
//     () =>
//       activeSessionId ||
//       rawSessionId ||
//       therapySessionId ||
//       videoCallSession.therapy_session_id ||
//       searchParams.get("therapy_session_id") ||
//       searchParams.get("session_id") ||
//       searchParams.get("id") ||
//       "",
//     [
//       activeSessionId,
//       rawSessionId,
//       therapySessionId,
//       videoCallSession.therapy_session_id,
//       searchParams,
//     ]
//   );

//   const stopLocalAgoraTracks = useCallback(() => {
//     try {
//       if (localMicrophoneTrack) {
//         localMicrophoneTrack.stop();
//         localMicrophoneTrack.close();
//       }
//       if (localCameraTrack) {
//         localCameraTrack.stop();
//         localCameraTrack.close();
//       }
//     } catch (trackError) {
//       console.warn("Error stopping local Agora tracks:", trackError);
//     }
//   }, [localMicrophoneTrack, localCameraTrack]);

//   // End Call locally without invoking therapist-end-call or uploading recording yet
//   const endCallLocally = useCallback(async () => {
//     const sessionId = resolveCurrentSessionId();

//     try {
//       if (!pendingRecordingRef.current) {
//         pendingRecordingRef.current = await getRecordingData();
//       }
//     } catch (recErr) {
//       console.warn("Could not capture recording data on End Call:", recErr);
//     }

//     if (sessionId) {
//       suppressOnEndCallRedirectRef.current = true;
//       try {
//         const callDocRef = doc(db, "video_session_calls", String(sessionId));
//         await setDoc(
//           callDocRef,
//           { status: "ended", updatedAt: serverTimestamp() },
//           { merge: true }
//         );
//       } catch (firebaseErr) {
//         console.error("End Call -> Firebase status update error:", firebaseErr);
//       }
//     }

//     stopLocalAgoraTracks();

//     setCallStatus("ended");
//     setIsCallEndedView(true);
//     if (typeof window !== "undefined") {
//       (
//         window as unknown as { __onybaCallAlreadyEnded?: boolean }
//       ).__onybaCallAlreadyEnded = true;
//       window.dispatchEvent(
//         new CustomEvent("therapistEndCallCompleted", {
//           detail: { ended: true },
//         })
//       );
//       window.dispatchEvent(
//         new CustomEvent("sessionFormLocked", { detail: { locked: true } })
//       );
//     }
//   }, [resolveCurrentSessionId, getRecordingData, stopLocalAgoraTracks]);

//   // Executed from EndSession popup's End Session button: recording upload + Agora/Firebase/state cleanup
//   const prepareVideoEndSessionCleanup = useCallback(async () => {
//     const sessionId = resolveCurrentSessionId();
//     setIsEndingVideoCall(true);

//     try {
//       if (!hasUploadedRecordingRef.current) {
//         if (!recordingUploadPromiseRef.current) {
//           recordingUploadPromiseRef.current = (async () => {
//             try {
//               const recordingData =
//                 pendingRecordingRef.current || (await getRecordingData());
//               pendingRecordingRef.current = recordingData;
//               const recordedBlob = recordingData?.blob;
//               const transcriptToUpload =
//                 recordingData?.transcript ||
//                 transcriptTextRef.current ||
//                 finalTranscriptRef.current ||
//                 "Session audio recording transcript.";

//               if (sessionId && recordedBlob && recordedBlob.size > 0) {
//                 const uploadFn = executeRecordingUploadRef.current;
//                 const uploadRes = uploadFn
//                   ? await uploadFn(recordedBlob, transcriptToUpload)
//                   : null;
//                 console.log(
//                   "End Session -> store-session-recording response:",
//                   uploadRes
//                 );
//               } else {
//                 console.warn("End Session -> skipping empty recording upload", {
//                   sessionId,
//                   size: recordedBlob?.size || 0,
//                 });
//               }
//               hasUploadedRecordingRef.current = true;
//             } catch (uploadErr: unknown) {
//               const err = uploadErr as {
//                 response?: { status?: number; data?: unknown };
//                 message?: string;
//               };
//               console.error("❌ [VideoConfrence] Upload failed:", {
//                 status: err?.response?.status,
//                 data: err?.response?.data,
//                 message: err?.message,
//               });
//               toast.error("Recording could not be uploaded. Ending the session anyway.");
//             } finally {
//               recordingUploadPromiseRef.current = null;
//             }
//           })();
//         }
//         await recordingUploadPromiseRef.current;
//       }

//       if (sessionId) {
//         suppressOnEndCallRedirectRef.current = true;
//         try {
//           const callDocRef = doc(db, "video_session_calls", String(sessionId));
//           await setDoc(
//             callDocRef,
//             { status: "ended", updatedAt: serverTimestamp() },
//             { merge: true }
//           );
//         } catch (firebaseErr) {
//           console.error("End Session -> Firebase status update error:", firebaseErr);
//         }
//       }

//       stopLocalAgoraTracks();

//       skipBeforeUnloadRef.current = true;
//       suppressOnEndCallRedirectRef.current = true;
//       hasTriggeredEndRef.current = true;
//       isEndingCallRef.current = true;
//       setCallStatus("ended");
//       setIsCallEnded(true);
//       setIsCallEndedView(true);

//       if (typeof window !== "undefined") {
//         (
//           window as unknown as { __onybaCallAlreadyEnded?: boolean }
//         ).__onybaCallAlreadyEnded = true;
//         window.dispatchEvent(
//           new CustomEvent("therapistEndCallCompleted", {
//             detail: { ended: true },
//           })
//         );
//         window.dispatchEvent(
//           new CustomEvent("sessionFormLocked", { detail: { locked: true } })
//         );
//       }
//     } finally {
//       setIsEndingVideoCall(false);
//     }
//   }, [resolveCurrentSessionId, getRecordingData, stopLocalAgoraTracks]);

//   useEffect(() => {
//     executeRecordingUploadRef.current = executeRecordingUpload;
//   });

//   useEffect(() => {
//     if (typeof window !== "undefined") {
//       (
//         window as unknown as {
//           __onybaVideoEndSessionCleanup?: () => Promise<void>;
//         }
//       ).__onybaVideoEndSessionCleanup = prepareVideoEndSessionCleanup;
//     }
//     return () => {
//       if (typeof window !== "undefined") {
//         delete (
//           window as unknown as {
//             __onybaVideoEndSessionCleanup?: () => Promise<void>;
//           }
//         ).__onybaVideoEndSessionCleanup;
//       }
//     };
//   }, [prepareVideoEndSessionCleanup]);

//   const handleConfirmLeaveAndEndSession = async () => {
//     if (isEndingCallRef.current || isCallEnded) return;
//     if (isCallEndedView) {
//       pendingDestinationRef.current = null;
//       setShowLeavePopup(false);
//       return;
//     }

//     isEndingCallRef.current = true;
//     setIsEndingCall(true);

//     try {
//       await endCallLocally();
//       pendingDestinationRef.current = null;
//       setShowLeavePopup(false);
//       toast.success("Call ended. Click End Session when ready.");
//     } catch (error) {
//       console.error("Error during end call:", error);
//       toast.error("Could not end the call. Please try again.");
//     } finally {
//       isEndingCallRef.current = false;
//       setIsEndingCall(false);
//     }
//   };
//   // SHIVM NEW CHANGE END

//   const handleCancelLeave = () => {
//     setShowLeavePopup(false);
//     pendingDestinationRef.current = null;
//   };

//   // Intercept navigation clicks outside the conference area while therapist and patient are in the call
//   useEffect(() => {
//     if (typeof window === "undefined") return;

//     const handleClickCapture = (e: MouseEvent) => {
//       if (!isCallActive) return;

//       const target = e.target as HTMLElement | null;
//       if (!target) return;

//       if (
//         target.closest("#sessionLeaveConfirmModal") ||
//         target.closest(".ps-leave-session-overlay") ||
//         target.closest("#endSessionModal") ||
//         target.closest("#videoEndSessionModal") ||
//         target.closest("#aiSummaryModal") ||
//         target.closest(".modal") ||
//         target.closest(".modal-backdrop")
//       ) {
//         return;
//       }

//       if (
//         target.closest('[data-bs-target="#endSessionModal"]') ||
//         target.closest('[data-bs-target="#videoEndSessionModal"]') ||
//         target.closest(".ps-session-dock-btn-end") ||
//         target.closest(".action-btn-outline")
//       ) {
//         return;
//       }

//       if (
//         target.closest('a[target="_blank"]') ||
//         (target.closest("button") &&
//           target.textContent?.includes("View Filled Form"))
//       ) {
//         return;
//       }

//       const isInsideConference = Boolean(
//         target.closest(".ps-session-conference-main")
//       );
//       if (isInsideConference) {
//         return;
//       }

//       let destination: string = "/dashboard";
//       const anchor = target.closest("a");
//       if (anchor) {
//         const href = anchor.getAttribute("href");
//         if (href && href !== "#" && !href.startsWith("javascript:")) {
//           destination = href;
//         }
//       } else if (target.closest(".gl-header-panel-title")) {
//         destination = "/back-to-calendar";
//       } else if (target.closest(".gl-brand-block")) {
//         destination = "/dashboard";
//       } else if (target.closest(".gl-menu-item")) {
//         const a = target.closest(".gl-menu-item")?.querySelector("a");
//         const href = a?.getAttribute("href");
//         if (href && href !== "#") {
//           destination = href;
//         }
//       }

//       e.preventDefault();
//       e.stopPropagation();
//       e.stopImmediatePropagation();

//       pendingDestinationRef.current = destination;
//       setShowLeavePopup(true);
//     };

//     window.addEventListener("click", handleClickCapture, true);

//     const handlePopState = () => {
//       if (!isCallActive) return;
//       window.history.pushState(null, "", window.location.href);
//       pendingDestinationRef.current = "back";
//       setShowLeavePopup(true);
//     };

//     window.history.pushState(null, "", window.location.href);
//     window.addEventListener("popstate", handlePopState);

//     const handleBeforeUnload = (e: BeforeUnloadEvent) => {
//       if (!isCallActive || skipBeforeUnloadRef.current) return;
//       e.preventDefault();
//       e.returnValue = "";
//     };

//     window.addEventListener("beforeunload", handleBeforeUnload);

//     return () => {
//       window.removeEventListener("click", handleClickCapture, true);
//       window.removeEventListener("popstate", handlePopState);
//       window.removeEventListener("beforeunload", handleBeforeUnload);
//     };
//   }, [isCallActive]);

//   const handleEndCall = useCallback(async () => {
//     if (isEndingCallRef.current || isCallEnded) return;

//     isEndingCallRef.current = true;
//     setIsEndingCall(true);

//     const sessionId =
//       activeSessionId ||
//       rawSessionId ||
//       therapySessionId ||
//       videoCallSession.therapy_session_id ||
//       searchParams.get("therapy_session_id") ||
//       searchParams.get("session_id") ||
//       searchParams.get("id") ||
//       "";

//     try {
//       if (sessionId) {
//         const callDocRef = doc(db, "video_session_calls", String(sessionId));
//         await setDoc(
//           callDocRef,
//           {
//             status: "ended",
//             updatedAt: serverTimestamp(),
//           },
//           { merge: true }
//         );

//         const payload = {
//           therapy_session_id: String(sessionId),
//         };

//         try {
//           await Promise.allSettled([
//             requestApi({
//               endpoint: "therapist-end-call",
//               method: "POST",
//               data: payload,
//               isFormData: false,
//             }),
//             requestApi({
//               endpoint: "therapist-refresh-token",
//               method: "POST",
//               data: payload,
//               isFormData: false,
//             }),
//           ]);

//           await requestApi({
//             endpoint: "session-end",
//             method: "POST",
//             data: payload,
//             isFormData: false,
//           });
//         } catch (endApiErr) {
//           console.error("Error calling end-session APIs on leave:", endApiErr);
//         }
//       }

//       hasTriggeredEndRef.current = true;
//       setCallStatus("ended");
//       setIsCallEnded(true);

//       try {
//         sessionStorage.removeItem("start_session_data");
//         if (sessionId) {
//           localStorage.removeItem(`call_joined_${sessionId}`);
//         }
//         window.dispatchEvent(
//           new CustomEvent("callJoinedUpdated", { detail: null })
//         );
//       } catch (storageError) {
//         console.warn("Could not clear call storage:", storageError);
//       }

//       try {
//         if (localMicrophoneTrack) {
//           localMicrophoneTrack.stop();
//           localMicrophoneTrack.close();
//         }
//         if (localCameraTrack) {
//           localCameraTrack.stop();
//           localCameraTrack.close();
//         }
//       } catch (trackError) {
//         console.warn("Error stopping local Agora tracks:", trackError);
//       }

//       setShowLeavePopup(false);
//       setIsEndingCall(false);
//       onEndCall?.();
//     } catch (error) {
//       console.error("Error updating Firebase call status:", error);
//       isEndingCallRef.current = false;
//       setIsEndingCall(false);
//       toast.error("Could not end the call. Please try again.");
//     }
//   }, [
//     activeSessionId,
//     rawSessionId,
//     therapySessionId,
//     videoCallSession,
//     searchParams,
//     onEndCall,
//     isCallEnded,
//     localMicrophoneTrack,
//     localCameraTrack,
//   ]);

//   // SHIVM NEW CHANGE START
//   // End Call button opens the EndSession modal directly instead of calling therapist-end-call or Close Session modal
//   const handleVideoEndCallClick = useCallback(async () => {
//     if (isEndingVideoCall || isCallEndedView) return;

//     // Exit browser fullscreen if active so EndSession modal is always visible
//     if (typeof document !== "undefined" && document.fullscreenElement) {
//       await document.exitFullscreen().catch(() => { });
//       setIsVideoZoomed(false);
//     }

//     if (typeof window !== "undefined") {
//       const modalEl = document.getElementById("videoEndSessionModal");
//       const bootstrapModal = (
//         window as unknown as {
//           bootstrap?: {
//             Modal?: {
//               getOrCreateInstance?: (el: HTMLElement) => { show?: () => void };
//             };
//           };
//         }
//       )?.bootstrap?.Modal;

//       if (modalEl && bootstrapModal?.getOrCreateInstance) {
//         bootstrapModal.getOrCreateInstance(modalEl).show?.();
//       } else if (modalEl) {
//         modalEl.classList.add("show");
//         modalEl.style.display = "block";
//         modalEl.removeAttribute("aria-hidden");
//       }
//     }
//   }, [isEndingVideoCall, isCallEndedView]);
//   // SHIVM NEW CHANGE END

//   // LocalStorage time monitor: 5 min warning toast & auto handleEndCall()
//   const warningShownRef = useRef<boolean>(false);
//   const endCallTriggeredRef = useRef<boolean>(false);

//   useEffect(() => {
//     if (!rawSessionId || typeof window === "undefined") return;

//     warningShownRef.current = false;
//     endCallTriggeredRef.current = false;

//     const getCallDataFromStorage = () => {
//       try {
//         const stored = localStorage.getItem(`call_joined_${rawSessionId}`);
//         if (stored) {
//           const parsed = JSON.parse(stored);
//           setJoinedCallData((prev: any) => prev || parsed);
//           return parsed;
//         }
//       } catch (e) { }
//       return null;
//     };

//     let currentCallData = getCallDataFromStorage();

//     const handleCallJoinedUpdate = (e: any) => {
//       if (e?.detail) {
//         currentCallData = e.detail;
//         setJoinedCallData(e.detail);
//       } else {
//         currentCallData = getCallDataFromStorage();
//       }
//     };

//     window.addEventListener("callJoinedUpdated", handleCallJoinedUpdate);

//     const checkSessionTimer = () => {
//       if (!currentCallData) {
//         currentCallData = getCallDataFromStorage();
//       }
//       if (!currentCallData?.started_at) return;

//       const startTimeMs = new Date(currentCallData.started_at).getTime();
//       if (isNaN(startTimeMs) || startTimeMs <= 0) return;

//       const maxDurationSec =
//         Number(
//           currentCallData?.patient?.ai_chat_duration ||
//           currentCallData?.ai_chat_duration ||
//           currentCallData?.duration ||
//           1800
//         ) || 1800;

//       const warningThresholdSec = Math.max(0, maxDurationSec - 300);
//       const elapsedSec = Math.floor((Date.now() - startTimeMs) / 1000);

//       if (
//         !warningShownRef.current &&
//         elapsedSec >= warningThresholdSec &&
//         elapsedSec < maxDurationSec
//       ) {
//         warningShownRef.current = true;
//         toast("Call will end in 5 minutes", {
//           icon: "⏳",
//           duration: 5000,
//         });
//       }

//       if (!endCallTriggeredRef.current && elapsedSec >= maxDurationSec) {
//         endCallTriggeredRef.current = true;
//         clearInterval(intervalId);
//         if (
//           mediaRecorderRef.current &&
//           mediaRecorderRef.current.state === "recording"
//         ) {
//           try {
//             mediaRecorderRef.current.stop();
//           } catch (e) { }
//         }
//         handleEndCall();
//       }
//     };

//     const intervalId = window.setInterval(checkSessionTimer, 1000);
//     checkSessionTimer();

//     return () => {
//       clearInterval(intervalId);
//       window.removeEventListener("callJoinedUpdated", handleCallJoinedUpdate);
//     };
//   }, [rawSessionId, handleEndCall]);

//   // Toggle Controls
//   const toggleMic = async () => {
//     const nextState = !micActive;
//     if (localMicrophoneTrack) {
//       try {
//         await localMicrophoneTrack.setEnabled(nextState);
//       } catch (err) {
//         console.error("Error toggling mic track:", err);
//       }
//     }
//     setMicActive(nextState);
//   };

//   const toggleCamera = async () => {
//     if (!hasCameraDevice) {
//       toast.error("No camera device detected on your system.");
//       return;
//     }
//     const nextState = !cameraActive;
//     if (localCameraTrack) {
//       try {
//         await localCameraTrack.setEnabled(nextState);
//       } catch (err) {
//         console.error("Error toggling camera track:", err);
//       }
//     }
//     setCameraActive(nextState);
//   };

//   return (
//     <main className="gl-content-body ps-session-conference-main">
//       <style>{`
//         .ps-session-conference-main {
//           min-height: calc(100vh - 79px);
//           overflow-y: auto !important;
//           padding: 20px 30px;
//         }
//         .ps-session-page-grid {
//           display: grid;
//           grid-template-columns: 1.4fr 1fr;
//           gap: 20px;
//           max-width: 1400px;
//           margin: 0 auto;
//           height: calc(100vh - 120px) !important;
//           min-height: 520px;
//           overflow: visible !important;
//         }
//         body.video-zoomed-active {
//           overflow: hidden !important;
//         }
//         body.video-zoomed-active .gl-sidebar,
//         body.video-zoomed-active .gl-header,
//         body.video-zoomed-active .ps-session-right-sidebar {
//           display: none !important;
//         }
//         body.video-zoomed-active .gl-dashboard-layout {
//           padding: 0 !important;
//           margin: 0 !important;
//           background: #000000 !important;
//         }
//         body.video-zoomed-active .gl-main-content-wrapper {
//           width: 100vw !important;
//           max-width: 100vw !important;
//           margin: 0 !important;
//           padding: 0 !important;
//           background: #000000 !important;
//         }
//         body.video-zoomed-active .ps-session-conference-main {
//           padding: 0 !important;
//           margin: 0 !important;
//           width: 100vw !important;
//           height: 100vh !important;
//           min-height: 100vh !important;
//           max-height: 100vh !important;
//           overflow: hidden !important;
//           background: #000000 !important;
//         }
//         body.video-zoomed-active .ps-session-page-grid {
//           display: block !important;
//           width: 100vw !important;
//           height: 100vh !important;
//           max-width: 100vw !important;
//           max-height: 100vh !important;
//           margin: 0 !important;
//           padding: 0 !important;
//           overflow: hidden !important;
//         }
//         .ps-session-video-panel {
//           display: flex !important;
//           flex-direction: column !important;
//           background-color: #000000;
//           border-radius: 28px;
//           overflow: hidden !important;
//           height: 100% !important;
//           min-height: 480px;
//           position: relative;
//           transition: border-radius 0.2s ease;
//         }
//         .ps-session-video-panel.is-fullscreen {
//           position: fixed !important;
//           top: 0 !important;
//           left: 0 !important;
//           right: 0 !important;
//           bottom: 0 !important;
//           width: 100vw !important;
//           height: 100vh !important;
//           max-width: 100vw !important;
//           max-height: 100vh !important;
//           border-radius: 0 !important;
//           z-index: 9999999 !important;
//           margin: 0 !important;
//           background-color: #000000 !important;
//         }
//         .ps-session-video-panel:fullscreen,
//         .ps-session-video-panel:-webkit-full-screen {
//           width: 100vw !important;
//           height: 100vh !important;
//           border-radius: 0 !important;
//           background-color: #000000 !important;
//         }
//         .ps-session-zoom-top-btn {
//           position: absolute;
//           top: 16px;
//           right: 16px;
//           z-index: 20;
//           display: flex;
//           align-items: center;
//           gap: 6px;
//           background-color: rgba(0, 0, 0, 0.6);
//           color: #ffffff;
//           border: 1px solid rgba(255, 255, 255, 0.25);
//           border-radius: 20px;
//           padding: 6px 14px;
//           font-size: 13px;
//           font-weight: 500;
//           cursor: pointer;
//           backdrop-filter: blur(6px);
//           transition: all 0.2s ease;
//         }
//         .ps-session-zoom-top-btn:hover {
//           background-color: rgba(0, 0, 0, 0.85);
//           border-color: rgba(255, 255, 255, 0.45);
//           transform: scale(1.03);
//         }
//         .ps-session-video-viewport {
//           flex: 1 1 0 !important;
//           min-height: 0 !important;
//           background-color: #e5c5b5;
//           position: relative;
//           display: flex;
//           align-items: center;
//           justify-content: center;
//           overflow: hidden;
//         }
//         .ps-session-video-controls-dock {
//           flex-shrink: 0 !important;
//           background-color: #000000;
//           padding: 14px 24px !important;
//           display: flex;
//           justify-content: center;
//           align-items: center;
//           gap: 28px;
//           position: relative;
//           z-index: 15;
//         }
//         .ps-session-right-sidebar {
//           display: flex;
//           flex-direction: column;
//           gap: 20px;
//           height: 100% !important;
//           max-height: calc(100vh - 120px) !important;
//           overflow-y: auto !important;
//           padding-right: 8px;
//         }
//         @media (max-width: 1024px) {
//           .ps-session-page-grid {
//             grid-template-columns: 1fr !important;
//             height: auto !important;
//             min-height: auto !important;
//             overflow: visible !important;
//           }
//           .ps-session-video-panel {
//             height: 60vh !important;
//             min-height: 400px !important;
//             max-height: 580px !important;
//             margin-bottom: 20px;
//           }
//           .ps-session-right-sidebar {
//             height: auto !important;
//             max-height: none !important;
//             overflow-y: visible !important;
//           }
//         }
//       `}</style>
//       <div className="ps-session-page-grid">
//         <div
//           ref={videoPanelRef}
//           className={`ps-session-video-panel${isVideoZoomed ? " is-fullscreen" : ""
//             }`}
//         >
//           {/* Main Video Viewport */}
//           <div className="ps-session-video-viewport">
//             {isCallEndedView ? (
//               <div
//                 style={{
//                   display: "flex",
//                   flexDirection: "column",
//                   alignItems: "center",
//                   justifyContent: "center",
//                   gap: "14px",
//                   height: "100%",
//                   width: "100%",
//                   color: "#ffffff",
//                   textAlign: "center",
//                   padding: "24px",
//                 }}
//               >
//                 <div
//                   style={{
//                     width: "76px",
//                     height: "76px",
//                     borderRadius: "50%",
//                     backgroundColor: "rgba(255, 77, 79, 0.18)",
//                     border: "2px solid rgba(255, 77, 79, 0.55)",
//                     display: "flex",
//                     alignItems: "center",
//                     justifyContent: "center",
//                   }}
//                 >
//                   <img
//                     src="/images/call-cut.svg"
//                     alt="Call Ended"
//                     style={{ width: "36px", height: "36px" }}
//                   />
//                 </div>
//                 <h4 style={{ margin: 0, fontSize: "22px", fontWeight: 600 }}>
//                   Call Ended
//                 </h4>
//                 <p
//                   style={{
//                     margin: 0,
//                     fontSize: "14px",
//                     color: "rgba(255, 255, 255, 0.78)",
//                     maxWidth: "320px",
//                   }}
//                 >
//                   The video call has ended. Click &ldquo;End Session&rdquo; in
//                   the header to close this session.
//                 </p>
//               </div>
//             ) : primaryRemoteUser ? (
//               <RemoteUser
//                 user={primaryRemoteUser}
//                 playAudio={true}
//                 playVideo={true}
//                 style={{ width: "100%", height: "100%", objectFit: "cover" }}
//               />
//             ) : (
//               <div
//                 style={{
//                   display: "flex",
//                   flexDirection: "column",
//                   alignItems: "center",
//                   justifyContent: "center",
//                   gap: "14px",
//                   height: "100%",
//                   width: "100%",
//                   color: "#fff",
//                   textAlign: "center",
//                 }}
//               >
//                 {typeof patientImgUrl === "string" &&
//                   patientImgUrl
//                     .replace(/\\\//g, "/")
//                     .trim()
//                     .startsWith("https://onyba.tgastaging.com/") ? (
//                   <img
//                     src={patientImgUrl.replace(/\\\//g, "/").trim()}
//                     alt={
//                       patientDisplayName || dynamicPatientName || "Participant"
//                     }
//                     onError={() => setPatientImgUrl("")}
//                     style={{
//                       width: "84px",
//                       height: "84px",
//                       borderRadius: "50%",
//                       objectFit: "cover",
//                       border: "2px solid rgba(255, 255, 255, 0.3)",
//                     }}
//                   />
//                 ) : (
//                   <div
//                     style={{
//                       width: "84px",
//                       height: "84px",
//                       borderRadius: "50%",
//                       backgroundColor: "rgba(255, 255, 255, 0.15)",
//                       border: "2px solid rgba(255, 255, 255, 0.3)",
//                       display: "flex",
//                       alignItems: "center",
//                       justifyContent: "center",
//                       fontSize: "28px",
//                       fontWeight: 600,
//                       color: "#ffffff",
//                     }}
//                   >
//                     {(patientDisplayName || dynamicPatientName || "P")
//                       .trim()
//                       .charAt(0)
//                       .toUpperCase()}
//                   </div>
//                 )}

//                 <p
//                   style={{
//                     fontSize: "16px",
//                     color: "#ffffff",
//                     fontWeight: 500,
//                     margin: 0,
//                   }}
//                 >
//                   Waiting for{" "}
//                   {patientDisplayName || dynamicPatientName || "participant"} to
//                   join...
//                 </p>
//               </div>
//             )}

//             {/* Remote User Top Left Olive Badge */}
//             <div
//               className="ps-session-overlay-badge-top"
//               style={{
//                 position: "absolute",
//                 top: "16px",
//                 left: "16px",
//                 backgroundColor: "rgba(105, 114, 76, 0.88)",
//                 backdropFilter: "blur(4px)",
//                 padding: "6px 14px",
//                 borderRadius: "20px",
//                 color: "#ffffff",
//                 fontSize: "12px",
//                 fontWeight: 500,
//                 display: "flex",
//                 alignItems: "center",
//                 gap: "8px",
//                 zIndex: 10,
//               }}
//             >
//               <svg
//                 width="13"
//                 height="13"
//                 viewBox="0 0 24 24"
//                 fill="none"
//                 stroke="#ffffff"
//                 strokeWidth="2"
//                 strokeLinecap="round"
//                 strokeLinejoin="round"
//                 style={{ display: "block" }}
//               >
//                 <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
//                 <path d="M19 10v1a7 7 0 0 1-14 0v-1" />
//                 <line x1="12" y1="19" x2="12" y2="22" />
//               </svg>
//               <span>{patientDisplayName || dynamicPatientName}</span>
//               <span
//                 style={{
//                   display: "inline-flex",
//                   alignItems: "flex-end",
//                   gap: "2px",
//                   height: "12px",
//                   marginLeft: "2px",
//                 }}
//               >
//                 <span
//                   style={{
//                     width: "2px",
//                     height: "4px",
//                     backgroundColor: "#52c41a",
//                     borderRadius: "1px",
//                   }}
//                 />
//                 <span
//                   style={{
//                     width: "2px",
//                     height: "7px",
//                     backgroundColor: "#52c41a",
//                     borderRadius: "1px",
//                   }}
//                 />
//                 <span
//                   style={{
//                     width: "2px",
//                     height: "10px",
//                     backgroundColor: "#52c41a",
//                     borderRadius: "1px",
//                   }}
//                 />
//                 <span
//                   style={{
//                     width: "2px",
//                     height: "12px",
//                     backgroundColor: "#52c41a",
//                     borderRadius: "1px",
//                   }}
//                 />
//               </span>
//             </div>

//             {/* Left Side Vertical Volume Slider Capsule */}
//             <div
//               className="ps-session-volume-slider-container"
//               style={{
//                 position: "absolute",
//                 left: "20px",
//                 top: "110px",
//                 backgroundColor: "rgba(110, 78, 91, 0.88)",
//                 borderRadius: "24px",
//                 padding: "16px 8px",
//                 display: "flex",
//                 flexDirection: "column",
//                 alignItems: "center",
//                 gap: "12px",
//                 width: "36px",
//                 backdropFilter: "blur(4px)",
//                 zIndex: 10,
//               }}
//             >
//               <div
//                 className="ps-session-volume-track"
//                 style={{
//                   width: "4px",
//                   height: "120px",
//                   backgroundColor: "rgba(255, 255, 255, 0.3)",
//                   borderRadius: "2px",
//                   position: "relative",
//                 }}
//               >
//                 <div
//                   className="ps-session-volume-fill"
//                   style={{
//                     width: "100%",
//                     height: "65%",
//                     backgroundColor: "#ffffff",
//                     borderRadius: "2px",
//                     position: "absolute",
//                     bottom: 0,
//                   }}
//                 />
//                 <div
//                   className="ps-session-volume-handle"
//                   style={{
//                     width: "10px",
//                     height: "10px",
//                     backgroundColor: "#ffffff",
//                     borderRadius: "50%",
//                     position: "absolute",
//                     bottom: "65%",
//                     left: "-3px",
//                   }}
//                 />
//               </div>
//               <svg
//                 className="ps-session-volume-icon"
//                 fill="none"
//                 stroke="#ffffff"
//                 strokeWidth="2"
//                 viewBox="0 0 24 24"
//                 style={{ width: "16px", height: "16px" }}
//               >
//                 <path
//                   strokeLinecap="round"
//                   strokeLinejoin="round"
//                   d="M15.536 8.464a5 5 0 010 7.072M18.364 5.636a9 9 0 010 12.728M12 18.75V5.25L7.75 9.5H4.5v5h3.25L12 18.75z"
//                 />
//               </svg>
//             </div>

//             {/* Local Stream PIP Box */}
//             <div
//               className="ps-session-pip-doctor-box"
//               style={{
//                 position: "absolute",
//                 bottom: "16px",
//                 right: "16px",
//                 width: "230px",
//                 height: "135px",
//                 borderRadius: "16px",
//                 overflow: "hidden",
//                 border: "2.5px solid #ffffff",
//                 boxShadow: "0 8px 24px rgba(0, 0, 0, 0.25)",
//                 zIndex: 10,
//               }}
//             >
//               <LocalUser
//                 audioTrack={localMicrophoneTrack}
//                 videoTrack={
//                   hasCameraDevice && cameraActive ? localCameraTrack : undefined
//                 }
//                 cameraOn={
//                   hasCameraDevice && cameraActive && Boolean(localCameraTrack)
//                 }
//                 micOn={micActive}
//                 playAudio={false}
//                 cover={doctorProfileImgUrl || "/images/dash-user-icon.svg"}
//                 style={{
//                   width: "100%",
//                   height: "100%",
//                   objectFit: "cover",
//                   display: "block",
//                 }}
//               />

//               {/* Name Pill Badge inside PIP (Bottom Left) */}
//               <div
//                 className="ps-session-pip-label"
//                 style={{
//                   position: "absolute",
//                   bottom: "10px",
//                   left: "10px",
//                   display: "flex",
//                   alignItems: "center",
//                   gap: "8px",
//                   backgroundColor: "rgba(105, 114, 76, 0.88)",
//                   backdropFilter: "blur(4px)",
//                   padding: "6px 12px",
//                   borderRadius: "20px",
//                   color: "#ffffff",
//                   zIndex: 12,
//                   boxShadow: "0 2px 6px rgba(0, 0, 0, 0.15)",
//                 }}
//               >
//                 <svg
//                   width="13"
//                   height="13"
//                   viewBox="0 0 24 24"
//                   fill="none"
//                   stroke="#ffffff"
//                   strokeWidth="2"
//                   strokeLinecap="round"
//                   strokeLinejoin="round"
//                   style={{ display: "block" }}
//                 >
//                   <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
//                   <path d="M19 10v1a7 7 0 0 1-14 0v-1" />
//                   <line x1="12" y1="19" x2="12" y2="22" />
//                 </svg>

//                 <span
//                   style={{
//                     color: "#ffffff",
//                     fontSize: "12px",
//                     fontWeight: 500,
//                     lineHeight: 1,
//                     whiteSpace: "nowrap",
//                   }}
//                 >
//                   You ({doctorFullName})
//                 </span>

//                 <span
//                   style={{
//                     display: "inline-flex",
//                     alignItems: "flex-end",
//                     gap: "2px",
//                     height: "12px",
//                     marginLeft: "2px",
//                   }}
//                 >
//                   <span
//                     style={{
//                       width: "2px",
//                       height: "4px",
//                       backgroundColor: "#52c41a",
//                       borderRadius: "1px",
//                     }}
//                   />
//                   <span
//                     style={{
//                       width: "2px",
//                       height: "7px",
//                       backgroundColor: "#52c41a",
//                       borderRadius: "1px",
//                     }}
//                   />
//                   <span
//                     style={{
//                       width: "2px",
//                       height: "10px",
//                       backgroundColor: "#52c41a",
//                       borderRadius: "1px",
//                     }}
//                   />
//                   <span
//                     style={{
//                       width: "2px",
//                       height: "12px",
//                       backgroundColor: "#52c41a",
//                       borderRadius: "1px",
//                     }}
//                   />
//                 </span>
//               </div>
//             </div>
//           </div>

//           {/* Action Control Dock */}
//           {!isCallEndedView && (
//             <div className="ps-session-video-controls-dock">
//               <button className="ps-session-dock-btn" onClick={toggleMic}>
//                 <div
//                   className="ps-session-dock-icon-circle"
//                   style={{
//                     backgroundColor: !micActive ? "#ff4d4f" : undefined,
//                     color: !micActive ? "#fff" : undefined,
//                   }}
//                 >
//                   <svg
//                     viewBox="0 0 24 24"
//                     fill="none"
//                     stroke="currentColor"
//                     strokeWidth="2"
//                   >
//                     {micActive ? (
//                       <>
//                         <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
//                         <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 19v4M8 23h8" />
//                       </>
//                     ) : (
//                       <>
//                         <line x1="1" y1="1" x2="23" y2="23"></line>
//                         <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
//                       </>
//                     )}
//                   </svg>
//                 </div>
//                 {micActive ? "Mute" : "Unmute"}
//               </button>

//               <button className="ps-session-dock-btn" onClick={toggleCamera}>
//                 <div
//                   className="ps-session-dock-icon-circle"
//                   style={{
//                     backgroundColor: !cameraActive ? "#ff4d4f" : undefined,
//                     color: !cameraActive ? "#fff" : undefined,
//                   }}
//                 >
//                   <svg
//                     viewBox="0 0 24 24"
//                     fill="none"
//                     stroke="currentColor"
//                     strokeWidth="2"
//                   >
//                     <path d="M23 7a2 2 0 0 0-2.45-1.45L16 7V5a2 2 0 0 0-2-2H2a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2l4.55 1.45A2 2 0 0 0 23 17V7z" />
//                   </svg>
//                 </div>
//                 {cameraActive ? "Camera Off" : "Camera On"}
//               </button>

//               <button
//                 type="button"
//                 className="ps-session-dock-btn"
//                 onClick={toggleZoomScreen}
//                 title={
//                   isVideoZoomed ? "Small Screen (Exit Zoom)" : "Zoom Full Screen"
//                 }
//               >
//                 <div
//                   className="ps-session-dock-icon-circle"
//                   style={{
//                     backgroundColor: isVideoZoomed ? "#603741" : undefined,
//                     color: isVideoZoomed ? "#fff" : undefined,
//                   }}
//                 >
//                   {isVideoZoomed ? (
//                     <svg
//                       viewBox="0 0 24 24"
//                       fill="none"
//                       stroke="currentColor"
//                       strokeWidth="2"
//                       strokeLinecap="round"
//                       strokeLinejoin="round"
//                       style={{ width: "20px", height: "20px" }}
//                     >
//                       <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
//                     </svg>
//                   ) : (
//                     <svg
//                       viewBox="0 0 24 24"
//                       fill="none"
//                       stroke="currentColor"
//                       strokeWidth="2"
//                       strokeLinecap="round"
//                       strokeLinejoin="round"
//                       style={{ width: "20px", height: "20px" }}
//                     >
//                       <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
//                     </svg>
//                   )}
//                 </div>
//                 {isVideoZoomed ? "Small Screen" : "Zoom Screen"}
//               </button>

//               <button
//                 type="button"
//                 className="ps-session-dock-btn ps-session-dock-btn-end"
//                 onClick={handleVideoEndCallClick}
//                 disabled={isEndingVideoCall}
//                 style={
//                   isEndingVideoCall
//                     ? { opacity: 0.6, cursor: "not-allowed" }
//                     : undefined
//                 }
//               >
//                 <div className="ps-session-dock-icon-circle">
//                   <img src="/images/endCallicon.png" alt="endCallicon" />
//                 </div>
//                 {isEndingVideoCall ? "Ending..." : "End Call"}
//               </button>
//             </div>
//           )}
//         </div>

//         {/* Sidebar Cards */}
//         <div
//           ref={rightSidebarRef}
//           className="ps-session-right-sidebar"
//           aria-disabled={isCallEndedView}
//           style={
//             isCallEndedView
//               ? {
//                 pointerEvents: "none",
//                 opacity: 0.5,
//                 userSelect: "none",
//               }
//               : undefined
//           }
//         >
//           {/* Notes Card */}
//           <div className="ps-session-module-card">
//             <div className="ps-session-card-head">
//               <h3 className="ps-session-card-title">
//                 <svg
//                   className="ps-session-head-icon-plum"
//                   viewBox="0 0 24 24"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                 >
//                   <path d="M12 11c1.657 0 3-1.343 3-3S13.657 5 12 5 9 6.343 9 8s1.343 3 3 3Z" />
//                   <path d="M12 14c-4.418 0-8 2.239-8 5v2h16v-2c0-2.761-3.582-5-8-5Z" />
//                 </svg>
//                 Private Notes{" "}
//                 <span className="ps-session-title-aside">(Only you)</span>
//               </h3>
//               <button
//                 type="button"
//                 className="ps-session-btn-clear"
//                 onClick={clearPrivateNotes}
//               >
//                 Clear
//               </button>
//             </div>

//             <div
//               ref={privateNotesEditorRef}
//               className="ps-session-notes-textarea"
//               contentEditable={true}
//               suppressContentEditableWarning={true}
//               data-placeholder="Write your private observation during the session..."
//               onInput={(e) => setPrivateNotesText(e.currentTarget.innerHTML)}
//               style={{
//                 minHeight: "120px",
//                 maxHeight: isNotesExpanded ? "400px" : "180px",
//                 overflowY: "auto",
//                 outline: "none",
//                 padding: "10px",
//                 backgroundColor: "#ffffff",
//                 border: "1px solid #e2e8f0",
//                 borderRadius: "8px 8px 0 0",
//               }}
//             />

//             <div
//               className="ps-session-notes-toolbar"
//               style={{
//                 display: "flex",
//                 alignItems: "center",
//                 justifyContent: "space-between",
//                 padding: "6px 12px",
//                 backgroundColor: "#f8fafc",
//                 border: "1px solid #e2e8f0",
//                 borderTop: "none",
//                 borderRadius: "0 0 8px 8px",
//                 gap: "8px",
//                 flexWrap: "wrap",
//               }}
//             >
//               <div
//                 className="ps-session-toolbar-left-items"
//                 style={{
//                   display: "flex",
//                   alignItems: "center",
//                   gap: "10px",
//                   flexWrap: "wrap",
//                 }}
//               >
//                 <span
//                   style={{
//                     cursor: "pointer",
//                     position: "relative",
//                     fontSize: "13px",
//                   }}
//                 >
//                   14 ▾
//                   <select
//                     style={{
//                       position: "absolute",
//                       opacity: 0,
//                       top: 0,
//                       left: 0,
//                       width: "100%",
//                       height: "100%",
//                       cursor: "pointer",
//                     }}
//                     onChange={(e) =>
//                       execNotesCommand("fontSize", e.target.value)
//                     }
//                     defaultValue="3"
//                   >
//                     <option value="1">10</option>
//                     <option value="2">12</option>
//                     <option value="3">14</option>
//                     <option value="4">18</option>
//                     <option value="5">24</option>
//                     <option value="6">32</option>
//                   </select>
//                 </span>

//                 <span
//                   style={{
//                     cursor: "pointer",
//                     position: "relative",
//                     fontSize: "14px",
//                   }}
//                 >
//                   ⚫
//                   <input
//                     type="color"
//                     style={{
//                       position: "absolute",
//                       opacity: 0,
//                       top: 0,
//                       left: 0,
//                       width: "100%",
//                       height: "100%",
//                       cursor: "pointer",
//                     }}
//                     onChange={(e) =>
//                       execNotesCommand("foreColor", e.target.value)
//                     }
//                   />
//                 </span>

//                 <strong
//                   style={{
//                     cursor: "pointer",
//                     padding: "2px 6px",
//                     userSelect: "none",
//                   }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("bold");
//                   }}
//                 >
//                   B
//                 </strong>

//                 <em
//                   style={{
//                     cursor: "pointer",
//                     padding: "2px 6px",
//                     userSelect: "none",
//                   }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("italic");
//                   }}
//                 >
//                   I
//                 </em>

//                 <span
//                   style={{
//                     textDecoration: "underline",
//                     cursor: "pointer",
//                     padding: "2px 6px",
//                     userSelect: "none",
//                   }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("underline");
//                   }}
//                 >
//                   U
//                 </span>

//                 <span
//                   style={{
//                     textDecoration: "line-through",
//                     cursor: "pointer",
//                     padding: "2px 6px",
//                     userSelect: "none",
//                   }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("strikeThrough");
//                   }}
//                 >
//                   S
//                 </span>

//                 <svg
//                   width="14"
//                   height="14"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                   viewBox="0 0 24 24"
//                   style={{ cursor: "pointer" }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("justifyLeft");
//                   }}
//                 >
//                   <path d="M4 6h16M4 12h10M4 18h16" />
//                 </svg>

//                 <svg
//                   width="14"
//                   height="14"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                   viewBox="0 0 24 24"
//                   style={{ cursor: "pointer" }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("justifyCenter");
//                   }}
//                 >
//                   <path d="M4 6h16M4 12h16M4 18h16" />
//                 </svg>

//                 <svg
//                   width="14"
//                   height="14"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                   viewBox="0 0 24 24"
//                   style={{ cursor: "pointer" }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("justifyRight");
//                   }}
//                 >
//                   <path d="M4 6h16M10 12h10M4 18h16" />
//                 </svg>

//                 <svg
//                   width="14"
//                   height="14"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                   viewBox="0 0 24 24"
//                   style={{ cursor: "pointer" }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("insertUnorderedList");
//                   }}
//                 >
//                   <line x1="8" y1="6" x2="21" y2="6"></line>
//                   <line x1="8" y1="12" x2="21" y2="12"></line>
//                   <line x1="8" y1="18" x2="21" y2="18"></line>
//                   <line x1="3" y1="6" x2="3.01" y2="6"></line>
//                   <line x1="3" y1="12" x2="3.01" y2="12"></line>
//                   <line x1="3" y1="18" x2="3.01" y2="18"></line>
//                 </svg>

//                 <svg
//                   width="14"
//                   height="14"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                   viewBox="0 0 24 24"
//                   style={{ cursor: "pointer" }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("insertOrderedList");
//                   }}
//                 >
//                   <line x1="10" y1="6" x2="21" y2="6"></line>
//                   <line x1="10" y1="12" x2="21" y2="12"></line>
//                   <line x1="10" y1="18" x2="21" y2="18"></line>
//                   <path d="M4 6h1v4"></path>
//                   <path d="M4 10h2"></path>
//                   <path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"></path>
//                 </svg>
//               </div>

//               <svg
//                 width="14"
//                 height="14"
//                 fill="none"
//                 stroke="currentColor"
//                 strokeWidth="2"
//                 viewBox="0 0 24 24"
//                 style={{ cursor: "pointer" }}
//                 onClick={() => setIsNotesExpanded(!isNotesExpanded)}
//               >
//                 <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
//               </svg>
//             </div>

//             <button
//               type="button"
//               className="ps-session-btn-save-note"
//               onClick={handleSavePrivateNotes}
//               disabled={isSubmittingPrivateNotes}
//               style={{ marginTop: "12px" }}
//             >
//               {isSubmittingPrivateNotes ? "Saving..." : "Save Notes"}
//             </button>
//           </div>

//           {/* Live Chat Card */}
//           <div className="ps-session-module-card">
//             <div className="ps-session-card-head">
//               <h3 className="ps-session-card-title">
//                 <svg
//                   className="ps-session-head-icon-plum"
//                   viewBox="0 0 24 24"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                 >
//                   <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
//                 </svg>
//                 Live Chat
//               </h3>
//             </div>
//             <div className="ps-session-chat-timeline" ref={chatTimelineRef}>
//               <div className="ps-session-chat-day-label">Today</div>
//               {chatMessages.length === 0 ? (
//                 <p
//                   style={{
//                     textAlign: "center",
//                     fontSize: "12px",
//                     color: "#a3a3a3",
//                     marginTop: "12px",
//                   }}
//                 >
//                   No messages yet. Send a message to start chatting.
//                 </p>
//               ) : (
//                 chatMessages.map((msg, index) => {
//                   const msgText = msg.text || msg.message || "";
//                   const isDoctorMsg =
//                     msg.sender_type === "therapist" ||
//                     msg.sender_type === "doctor" ||
//                     msg.sender === doctorFullName ||
//                     String(msg.sender_id) === String(parsedUser?.user?.id) ||
//                     (typeof msg.senderId === "string" &&
//                       (msg.senderId.startsWith("therapist") ||
//                         msg.senderId.startsWith("doctor") ||
//                         msg.senderId === String(parsedUser?.user?.id)));

//                   const rawFileUrl =
//                     msg.fileUrl ||
//                     (msg as any).file_url ||
//                     (msg as any).url ||
//                     "";
//                   const rawFileName =
//                     msg.fileName ||
//                     (msg as any).file_name ||
//                     (msg as any).name ||
//                     "";
//                   const rawFileType = (
//                     msg.fileType ||
//                     (msg as any).file_type ||
//                     ""
//                   ).toLowerCase();

//                   const isRawImageUrl =
//                     !rawFileUrl &&
//                     typeof msgText === "string" &&
//                     /^https?:\/\/.+\.(jpg|jpeg|png|gif|webp|svg|bmp)(\?.*)?$/i.test(
//                       msgText.trim()
//                     );

//                   const effectiveFileUrl =
//                     rawFileUrl || (isRawImageUrl ? msgText.trim() : "");
//                   const effectiveFileName =
//                     rawFileName ||
//                     (effectiveFileUrl
//                       ? effectiveFileUrl.split("/").pop()?.split("?")[0]
//                       : "");

//                   const isImg =
//                     Boolean(effectiveFileUrl) &&
//                     (rawFileType === "image" ||
//                       rawFileType.startsWith("image/") ||
//                       /\.(jpg|jpeg|png|gif|webp|svg|bmp|heic)(\?.*)?$/i.test(
//                         (effectiveFileName || effectiveFileUrl).toLowerCase()
//                       ));

//                   const displayText =
//                     effectiveFileUrl &&
//                       msgText.trim() === effectiveFileUrl.trim()
//                       ? ""
//                       : msgText;

//                   return (
//                     <div
//                       key={msg.id || index}
//                       className={`ps-session-chat-msg-bubble-line ${isDoctorMsg ? "ps-session-msg-row-user" : ""
//                         }`}
//                     >
//                       <div className="ps-session-chat-sender-avatar">
//                         <img
//                           src={
//                             isDoctorMsg
//                               ? therapistImgUrl || doctorProfileImgUrl
//                               : patientImgUrl ||
//                               "/images/header-user-right-profile.svg"
//                           }
//                           alt="Avatar"
//                           style={{
//                             width: "25px",
//                             height: "25px",
//                             borderRadius: "50%",
//                             objectFit: "cover",
//                             overflow: "hidden",
//                           }}
//                         />
//                       </div>
//                       <div className="ps-session-msg-wrapper-inner">
//                         <div
//                           className="ps-session-msg-text-bubble"
//                           style={
//                             isImg && !displayText
//                               ? {
//                                 padding: "4px",
//                                 backgroundColor: "transparent",
//                               }
//                               : undefined
//                           }
//                         >
//                           {effectiveFileUrl && isImg && (
//                             <a
//                               href={effectiveFileUrl}
//                               target="_blank"
//                               rel="noopener noreferrer"
//                               style={{
//                                 display: "block",
//                                 textDecoration: "none",
//                               }}
//                             >
//                               <img
//                                 src={effectiveFileUrl}
//                                 alt={effectiveFileName || "Image"}
//                                 style={{
//                                   maxWidth: "100%",
//                                   maxHeight: "220px",
//                                   borderRadius: "10px",
//                                   objectFit: "cover",
//                                   display: "block",
//                                   cursor: "pointer",
//                                   marginBottom: displayText ? "6px" : "0",
//                                 }}
//                                 loading="lazy"
//                               />
//                             </a>
//                           )}

//                           {effectiveFileUrl && !isImg && (
//                             <a
//                               href={effectiveFileUrl}
//                               target="_blank"
//                               rel="noopener noreferrer"
//                               style={{
//                                 display: "flex",
//                                 alignItems: "center",
//                                 gap: "8px",
//                                 padding: "6px 10px",
//                                 borderRadius: "8px",
//                                 backgroundColor: isDoctorMsg
//                                   ? "rgba(255, 255, 255, 0.18)"
//                                   : "rgba(0, 0, 0, 0.05)",
//                                 color: "inherit",
//                                 textDecoration: "none",
//                                 marginBottom: displayText ? "6px" : "0",
//                               }}
//                             >
//                               <svg
//                                 width="20"
//                                 height="20"
//                                 viewBox="0 0 24 24"
//                                 fill="none"
//                                 stroke="currentColor"
//                                 strokeWidth="2"
//                                 strokeLinecap="round"
//                                 strokeLinejoin="round"
//                                 style={{ flexShrink: 0 }}
//                               >
//                                 <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
//                                 <polyline points="14 2 14 8 20 8" />
//                                 <line x1="16" y1="13" x2="8" y2="13" />
//                                 <line x1="16" y1="17" x2="8" y2="17" />
//                               </svg>
//                               <span
//                                 style={{
//                                   fontSize: "12px",
//                                   fontWeight: 500,
//                                   wordBreak: "break-all",
//                                   flexGrow: 1,
//                                 }}
//                               >
//                                 {effectiveFileName || "View File"}
//                               </span>
//                               <svg
//                                 width="14"
//                                 height="14"
//                                 viewBox="0 0 24 24"
//                                 fill="none"
//                                 stroke="currentColor"
//                                 strokeWidth="2"
//                                 strokeLinecap="round"
//                                 strokeLinejoin="round"
//                                 style={{ flexShrink: 0 }}
//                               >
//                                 <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
//                                 <polyline points="15 3 21 3 21 9" />
//                                 <line x1="10" y1="14" x2="21" y2="3" />
//                               </svg>
//                             </a>
//                           )}

//                           {displayText
//                             ? displayText
//                             : !effectiveFileUrl
//                               ? msgText
//                               : null}
//                         </div>
//                         <span
//                           className="ps-session-chat-time-text"
//                           style={{ textAlign: isDoctorMsg ? "right" : "left" }}
//                         >
//                           {formatChatTime(msg)}
//                           {isDoctorMsg && (
//                             <svg
//                               width="14"
//                               height="14"
//                               viewBox="0 0 24 24"
//                               fill="none"
//                               stroke={msg.seen ? "#1890ff" : "#52c41a"}
//                               strokeWidth="2.5"
//                               strokeLinecap="round"
//                               strokeLinejoin="round"
//                               style={{
//                                 display: "inline-block",
//                                 verticalAlign: "middle",
//                                 marginLeft: "4px",
//                               }}
//                             >
//                               <path d="M18 6L7 17l-5-5" />
//                               <path d="M22 10l-7.5 7.5L13 16" />
//                             </svg>
//                           )}
//                         </span>
//                       </div>
//                     </div>
//                   );
//                 })
//               )}
//             </div>
//             <form
//               onSubmit={handleSendChatMessage}
//               className="ps-session-chat-input-row"
//             >
//               <input
//                 type="text"
//                 className="ps-session-chat-text-input"
//                 placeholder="Type a message..."
//                 value={chatInputText}
//                 onChange={(e) => setChatInputText(e.target.value)}
//               />
//               <button type="submit" className="ps-session-chat-btn-send">
//                 <svg
//                   viewBox="0 0 24 24"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                 >
//                   <line x1="22" y1="2" x2="11" y2="13"></line>
//                   <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
//                 </svg>
//               </button>
//             </form>
//           </div>

//           {/* Documents Card */}
//           <div className="ps-session-module-card">
//             <div className="ps-session-card-head">
//               <h3 className="ps-session-card-title">
//                 <svg
//                   className="ps-session-head-icon-plum"
//                   viewBox="0 0 24 24"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                 >
//                   <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
//                 </svg>
//                 Documents & Attachments
//               </h3>
//             </div>

//             <div className="ps-session-tabs-row">
//               <div
//                 className={`ps-session-tab ${docTab === "therapist" ? "ps-session-active-tab" : ""
//                   }`}
//                 style={{ cursor: "pointer" }}
//                 onClick={() => setDocTab("therapist")}
//               >
//                 Shared by you{" "}
//                 <span className="ps-session-badge-count">
//                   {therapistDocuments.length}
//                 </span>
//               </div>
//               <div
//                 className={`ps-session-tab ${docTab === "patient" ? "ps-session-active-tab" : ""
//                   }`}
//                 style={{ cursor: "pointer" }}
//                 onClick={() => setDocTab("patient")}
//               >
//                 Shared by Patient{" "}
//                 <span className="ps-session-badge-count">
//                   {patientDocuments.length}
//                 </span>
//               </div>
//             </div>

//             {isFetchingDocs ? (
//               <div
//                 style={{
//                   textAlign: "center",
//                   padding: "12px",
//                   fontSize: "12px",
//                   color: "#8c8c8c",
//                 }}
//               >
//                 Loading documents...
//               </div>
//             ) : (docTab === "therapist" ? therapistDocuments : patientDocuments)
//               .length === 0 ? (
//               <div
//                 style={{
//                   textAlign: "center",
//                   padding: "12px",
//                   fontSize: "12px",
//                   color: "#8c8c8c",
//                 }}
//               >
//                 No documents found.
//               </div>
//             ) : (
//               (docTab === "therapist"
//                 ? therapistDocuments
//                 : patientDocuments
//               ).map((docItem, idx) => (
//                 <div
//                   className="ps-session-file-attachment-row"
//                   key={docItem.id || idx}
//                 >
//                   <div>
//                     <div className="ps-session-file-title">
//                       {docItem.file_name}
//                     </div>
//                     <div className="ps-session-file-meta">
//                       {docItem.file_type
//                         ? `${docItem.file_type} File`
//                         : "Document"}
//                     </div>
//                   </div>
//                   {docItem.file_url ? (
//                     <a
//                       href={docItem.file_url}
//                       target="_blank"
//                       rel="noopener noreferrer"
//                       className="ps-session-view-link"
//                     >
//                       View ▾
//                     </a>
//                   ) : null}
//                 </div>
//               ))
//             )}

//             <input
//               type="file"
//               ref={docFileInputRef}
//               style={{ display: "none" }}
//               onChange={handleDocumentUpload}
//               accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
//             />

//             {docTab === "therapist" && (
//               <div
//                 className="ps-session-upload-dashed-dropzone"
//                 style={{ cursor: isUploadingDoc ? "not-allowed" : "pointer" }}
//                 onClick={() => {
//                   if (!isUploadingDoc) docFileInputRef.current?.click();
//                 }}
//               >
//                 <p className="ps-session-upload-main-text">
//                   {isUploadingDoc ? "Uploading Document..." : "Upload Document"}
//                 </p>
//                 <p className="ps-session-upload-sub-text">
//                   Allowed: PDF, DOC, DOCX, JPG, PNG (Max: 10MB)
//                 </p>
//               </div>
//             )}
//           </div>

//           {/* Dynamic Participants Card */}
//           {(() => {
//             const patientData = joinedCallData?.patient;
//             const expectedPatientUid =
//               videoCallSession?.patient_uid ||
//               patientData?.uid ||
//               patientData?.id;

//             const patientRemoteUser =
//               remoteUsers.find(
//                 (u) =>
//                   expectedPatientUid &&
//                   String(u.uid) === String(expectedPatientUid)
//               ) ||
//               (remoteUsers.length === 1 && patientData
//                 ? remoteUsers[0]
//                 : undefined);

//             const extraRemoteUsers = remoteUsers.filter(
//               (u) =>
//                 !patientRemoteUser ||
//                 String(u.uid) !== String(patientRemoteUser.uid)
//             );

//             const hasPatient = Boolean(patientData || patientRemoteUser);
//             const totalParticipantsCount =
//               1 + (hasPatient ? 1 : 0) + extraRemoteUsers.length;

//             const isPatientMicOn = patientRemoteUser
//               ? patientRemoteUser.hasAudio
//               : true;

//             return (
//               <div className="ps-session-module-card">
//                 <div className="ps-session-card-head">
//                   <h3 className="ps-session-card-title">
//                     <svg
//                       className="ps-session-head-icon-plum"
//                       viewBox="0 0 24 24"
//                       fill="none"
//                       stroke="currentColor"
//                       strokeWidth="2"
//                     >
//                       <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm14 14v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
//                     </svg>
//                     Participants{" "}
//                     <span className="ps-session-title-aside">
//                       ({totalParticipantsCount})
//                     </span>
//                   </h3>
//                 </div>
//                 <div className="ps-session-participants-list-holder">
//                   {/* Therapist (Host) */}
//                   <div className="ps-session-participant-line">
//                     <div className="ps-session-participant-meta">
//                       <div className="ps-session-chat-sender-avatar">
//                         <img
//                           src={therapistImgUrl || doctorProfileImgUrl}
//                           alt="Therapist Profile"
//                           style={{
//                             width: "25px",
//                             height: "25px",
//                             borderRadius: "50%",
//                             objectFit: "cover",
//                             overflow: "hidden",
//                           }}
//                         />
//                       </div>
//                       <span>
//                         {therapistDisplayName || `${doctorFullName} (Host)`}
//                       </span>
//                     </div>
//                     <svg
//                       className={`ps-session-status-icon-right ${micActive ? "ps-session-mic-on" : "ps-session-mic-off"
//                         }`}
//                       viewBox="0 0 24 24"
//                       fill="none"
//                       stroke="currentColor"
//                       strokeWidth="2"
//                     >
//                       {micActive ? (
//                         <>
//                           <rect x="4" y="9" width="3" height="6" rx="1.5" />
//                           <rect x="10" y="5" width="3" height="14" rx="1.5" />
//                           <rect x="16" y="7" width="3" height="10" rx="1.5" />
//                         </>
//                       ) : (
//                         <>
//                           <line x1="1" y1="1" x2="23" y2="23"></line>
//                           <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
//                         </>
//                       )}
//                     </svg>
//                   </div>

//                   {/* Patient Participant */}
//                   {hasPatient && (
//                     <div className="ps-session-participant-line">
//                       <div className="ps-session-participant-meta">
//                         <div className="ps-session-chat-sender-avatar">
//                           <img
//                             src={
//                               patientImgUrl ||
//                               "/images/header-user-right-profile.svg"
//                             }
//                             alt="Patient Profile"
//                             style={{
//                               width: "25px",
//                               height: "25px",
//                               borderRadius: "50%",
//                               objectFit: "cover",
//                               overflow: "hidden",
//                             }}
//                           />
//                         </div>
//                         <span>
//                           {patientDisplayName ||
//                             dynamicPatientName ||
//                             (patientRemoteUser
//                               ? `Participant (${patientRemoteUser.uid})`
//                               : "Patient")}
//                         </span>
//                       </div>
//                       <svg
//                         className={`ps-session-status-icon-right ${isPatientMicOn
//                           ? "ps-session-mic-on"
//                           : "ps-session-mic-off"
//                           }`}
//                         viewBox="0 0 24 24"
//                         fill="none"
//                         stroke="currentColor"
//                         strokeWidth="2"
//                       >
//                         {isPatientMicOn ? (
//                           <>
//                             <rect x="4" y="9" width="3" height="6" rx="1.5" />
//                             <rect x="10" y="5" width="3" height="14" rx="1.5" />
//                             <rect x="16" y="7" width="3" height="10" rx="1.5" />
//                           </>
//                         ) : (
//                           <>
//                             <line x1="1" y1="1" x2="23" y2="23"></line>
//                             <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
//                           </>
//                         )}
//                       </svg>
//                     </div>
//                   )}

//                   {/* Extra Remote Users */}
//                   {extraRemoteUsers.map((user) => (
//                     <div className="ps-session-participant-line" key={user.uid}>
//                       <div className="ps-session-participant-meta">
//                         <div className="ps-session-chat-sender-avatar">
//                           <img
//                             src="/images/header-user-right-profile.svg"
//                             alt="User Profile"
//                             style={{
//                               width: "25px",
//                               height: "25px",
//                               borderRadius: "50%",
//                               objectFit: "cover",
//                               overflow: "hidden",
//                             }}
//                           />
//                         </div>
//                         <span>Participant ({user.uid})</span>
//                       </div>
//                       <svg
//                         className={`ps-session-status-icon-right ${user.hasAudio
//                           ? "ps-session-mic-on"
//                           : "ps-session-mic-off"
//                           }`}
//                         viewBox="0 0 24 24"
//                         fill="none"
//                         stroke="currentColor"
//                         strokeWidth="2"
//                       >
//                         {user.hasAudio ? (
//                           <>
//                             <rect x="4" y="9" width="3" height="6" rx="1.5" />
//                             <rect x="10" y="5" width="3" height="14" rx="1.5" />
//                             <rect x="16" y="7" width="3" height="10" rx="1.5" />
//                           </>
//                         ) : (
//                           <>
//                             <line x1="1" y1="1" x2="23" y2="23"></line>
//                             <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
//                           </>
//                         )}
//                       </svg>
//                     </div>
//                   ))}
//                 </div>
//               </div>
//             );
//           })()}
//         </div>
//       </div>

//       <EndSession
//         sessionId={rawSessionId || undefined}
//         modalId="videoEndSessionModal"
//         audioBlob={audioBlob}
//         transcript={transcriptText || transcriptTextRef.current}
//         getRecordingData={getRecordingData}
//         onConfirmEnd={handleEndCall}
//       />

//       {/* SHIVM NEW CHANGE START: Removed showCloseSessionModal / closeSessionConfirmModal rendering */}
//       {/* SHIVM NEW CHANGE END */}

//       {/* Leave Session Confirmation Modal */}
//       {showLeavePopup && (
//         <div
//           className="modal fade show"
//           id="sessionLeaveConfirmModal"
//           tabIndex={-1}
//           style={{
//             display: "block",
//             position: "fixed",
//             top: 0,
//             left: 0,
//             width: "100vw",
//             height: "100vh",
//             backgroundColor: "rgba(0, 0, 0, 0.65)",
//             opacity: 1,
//             zIndex: 999999,
//           }}
//           aria-modal="true"
//           role="dialog"
//         >
//           <div className="modal-dialog modal-dialog-centered onyba-end-dialog">
//             <div className="modal-content onyba-end-content">
//               <button
//                 type="button"
//                 className="onyba-end-close-cross"
//                 onClick={handleCancelLeave}
//                 disabled={isEndingCall}
//                 aria-label="Close"
//               >
//                 <img src="/images/close-btn-popup.svg" alt="&times;" />
//               </button>

//               <div className="modal-body onyba-end-body">
//                 <div className="onyba-end-icon-circle">
//                   <img src="/images/call-cut.svg" alt="End Call" />
//                 </div>

//                 <h5 className="onyba-end-title">End Call?</h5>

//                 <p className="onyba-end-desc">
//                   You are currently in an active call with the patient.
//                   <br />
//                   Ending the call will save your recording and enable End
//                   Session.
//                 </p>

//                 <div className="onyba-end-info-panel">
//                   <div className="onyba-end-log-row">
//                     <span className="onyba-end-check-icon">
//                       <img src="/images/check-icon-popup.svg" alt="" />
//                     </span>
//                     <p>Video call will be ended</p>
//                   </div>
//                   <div className="onyba-end-log-row">
//                     <span className="onyba-end-check-icon">
//                       <img src="/images/check-icon-popup.svg" alt="" />
//                     </span>
//                     <p>Audio recording will be saved</p>
//                   </div>
//                   <div className="onyba-end-log-row">
//                     <span className="onyba-end-check-icon">
//                       <img src="/images/check-icon-popup.svg" alt="" />
//                     </span>
//                     <p>End Session button will be enabled</p>
//                   </div>
//                 </div>

//                 <div className="onyba-end-actions-row">
//                   <button
//                     type="button"
//                     className="onyba-end-btn-cancel"
//                     onClick={handleCancelLeave}
//                     disabled={isEndingCall}
//                   >
//                     No, Stay
//                   </button>
//                   <button
//                     type="button"
//                     className="onyba-end-btn-confirm"
//                     onClick={handleConfirmLeaveAndEndSession}
//                     disabled={isEndingCall}
//                   >
//                     {isEndingCall ? "Ending Call..." : "Yes, End Call"}
//                   </button>
//                 </div>
//               </div>
//             </div>
//           </div>
//         </div>
//       )}
//     </main>
//   );
// };

// // 2. Exported Parent Wrapper providing the Agora RTC Client
// const VideoConfrence: React.FC<VideoConferenceProps> = (props) => {
//   const [client] = useState(() =>
//     AgoraRTC.createClient({ mode: "rtc", codec: "vp8" })
//   );

//   return (
//     <AgoraRTCProvider client={client}>
//       <VideoRoomInner {...props} />
//     </AgoraRTCProvider>
//   );
// };

// export default VideoConfrence;





// "use client";

// import React, { useState, useEffect, useRef, useCallback } from "react";
// import { useSearchParams, useRouter } from "next/navigation";
// import toast from "react-hot-toast";
// import EndSession from "@/src/component/meetingmodal/EndSession";
// import AgoraRTC, {
//   AgoraRTCProvider,
//   useLocalMicrophoneTrack,
//   useLocalCameraTrack,
//   usePublish,
//   useJoin,
//   useRemoteUsers,
//   LocalUser,
//   RemoteUser,
// } from "agora-rtc-react";
// import { requestApi } from "@/src/utils/api";
// import { Base_image_url } from "@/src/config";
// import { db } from "@/src/utils/firebaseConfig";
// import {
//   collection,
//   addDoc,
//   updateDoc,
//   doc,
//   onSnapshot,
//   serverTimestamp,
//   setDoc,
//   DocumentReference,
//   runTransaction,
// } from "firebase/firestore";
// import axios from "axios";

// export interface FirebaseChatMessage {
//   id?: string;
//   message?: string;
//   text?: string;
//   senderId?: string;
//   receiverId?: string;
//   seen?: boolean;
//   timestamp?: any;
//   sender?: string;
//   sender_name?: string;
//   sender_type?: string;
//   sender_id?: string | number;
//   created_at?: any;
//   fileUrl?: string;
//   fileName?: string;
//   fileType?: string;
//   file_url?: string;
//   file_name?: string;
//   file_type?: string;
// }

// export interface VideoCallSession {
//   APP_ID: string;
//   security: string;
//   channel_name: string;
//   token: string;
//   call_id?: number | string;
//   uid?: number | string;
//   patient_uid?: number | string;
//   therapist_uid?: number | string;
//   expires_in?: string;
//   therapy_session_id?: string;
//   patient_name?: string;
// }

// export interface VideoConferenceProps {
//   videoCallSession: VideoCallSession;
//   therapySessionId?: string;
//   patientName?: string;
//   onEndCall?: () => void;
// }

// const getDocList = (docData: any) => {
//   if (!docData) return [];

//   const processSingleDoc = (item: any, idx: number) => {
//     if (!item) return null;
//     if (typeof item === "string") {
//       const trimmed = item.trim();
//       if (!trimmed) return null;
//       const parts = trimmed.split("/");
//       const fileName = parts[parts.length - 1] || trimmed;
//       const extMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
//       const ext = extMatch ? extMatch[1].toUpperCase() : "DOC";
//       const fullUrl =
//         trimmed.startsWith("http://") ||
//           trimmed.startsWith("https://") ||
//           trimmed.startsWith("data:")
//           ? trimmed
//           : `${Base_image_url.replace(/\/+$/, "")}/${trimmed.replace(
//             /^\/+/,
//             ""
//           )}`;
//       return {
//         id: idx,
//         file_name: fileName,
//         file_type: ext,
//         file_url: fullUrl,
//       };
//     }
//     if (typeof item === "object") {
//       const rawUrl =
//         item.file_url || item.url || item.path || item.file_name || "";
//       const fullUrl = rawUrl
//         ? rawUrl.startsWith("http://") ||
//           rawUrl.startsWith("https://") ||
//           rawUrl.startsWith("data:")
//           ? rawUrl
//           : `${Base_image_url.replace(/\/+$/, "")}/${rawUrl.replace(
//             /^\/+/,
//             ""
//           )}`
//         : "";
//       const fileName =
//         item.file_name ||
//         item.name ||
//         (rawUrl ? rawUrl.split("/").pop() : `Document_${idx + 1}`);
//       const extMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
//       const fileType =
//         item.file_type ||
//         item.ext ||
//         (extMatch ? extMatch[1].toUpperCase() : "PDF");

//       return {
//         ...item,
//         id: item.id || idx,
//         file_name: fileName,
//         file_type: fileType,
//         file_url: fullUrl,
//       };
//     }
//     return null;
//   };

//   if (typeof docData === "string") {
//     const paths = docData
//       .split(",")
//       .map((s) => s.trim())
//       .filter(Boolean);
//     return paths
//       .map((path, idx) => processSingleDoc(path, idx))
//       .filter(Boolean);
//   }

//   if (Array.isArray(docData)) {
//     return docData
//       .map((item, idx) => processSingleDoc(item, idx))
//       .filter(Boolean);
//   }

//   if (typeof docData === "object") {
//     const docItem = processSingleDoc(docData, 0);
//     return docItem ? [docItem] : [];
//   }

//   return [];
// };

// // 1. Inner Room Component containing all Agora Hooks & UI
// const VideoRoomInner: React.FC<VideoConferenceProps> = ({
//   videoCallSession,
//   therapySessionId,
//   patientName,
//   onEndCall,
// }) => {
//   const searchParams = useSearchParams();
//   const router = useRouter();
//   const appIdToUse = videoCallSession.APP_ID;
//   const { channel_name, token } = videoCallSession;
//   const loginUserData =
//     typeof window !== "undefined" ? localStorage.getItem("loginUser") : null;
//   const parsedUser = (() => {
//     try {
//       return loginUserData ? JSON.parse(loginUserData) : null;
//     } catch (error) {
//       console.error("Invalid loginUser data in localStorage:", error);
//       return null;
//     }
//   })();

//   // Get the full name with Dr. prefix
//   const doctorFirstName = parsedUser?.user?.name || "Doctor";
//   const doctorLastName = parsedUser?.user?.surname_one || "";
//   const doctorFullName = `Dr. ${doctorFirstName} ${doctorLastName}`.trim();

//   // Get profile picture from localStorage loginUser
//   const rawDoctorImg =
//     parsedUser?.user?.profile_image || parsedUser?.profile_image;
//   const doctorProfileImgUrl = rawDoctorImg
//     ? rawDoctorImg.startsWith("http") ||
//       rawDoctorImg.startsWith("data:") ||
//       rawDoctorImg.startsWith("/")
//       ? rawDoctorImg
//       : `${Base_image_url}${rawDoctorImg.startsWith("/") ? "" : "/"
//       }${rawDoctorImg}`
//     : "/images/dash-user-icon.svg";

//   // Camera Device Presence Detection
//   const [hasCameraDevice, setHasCameraDevice] = useState<boolean>(false);
//   const [micActive, setMicActive] = useState<boolean>(true);
//   const [cameraActive, setCameraActive] = useState<boolean>(false);

//   useEffect(() => {
//     let isMounted = true;
//     AgoraRTC.getCameras()
//       .then((cams) => {
//         if (isMounted) {
//           const available = Boolean(cams && cams.length > 0);
//           setHasCameraDevice(available);
//           setCameraActive(available);
//         }
//       })
//       .catch((err) => {
//         console.warn("Could not check camera devices:", err);
//         if (isMounted) {
//           setHasCameraDevice(false);
//           setCameraActive(false);
//         }
//       });

//     const handleDeviceChange = async () => {
//       try {
//         const cams = await AgoraRTC.getCameras();
//         if (isMounted) {
//           const available = Boolean(cams && cams.length > 0);
//           setHasCameraDevice(available);
//           if (!available) {
//             setCameraActive(false);
//           }
//         }
//       } catch (e) {
//         console.warn("Error checking camera devices on change:", e);
//       }
//     };

//     AgoraRTC.onCameraChanged = handleDeviceChange;
//     return () => {
//       isMounted = false;
//       AgoraRTC.onCameraChanged = undefined;
//     };
//   }, []);

//   // Agora Hooks (Audio always initialized; Camera initialized ONLY when camera device exists and is active)
//   const { localMicrophoneTrack } = useLocalMicrophoneTrack(true);
//   const localMicTrackRef = useRef(localMicrophoneTrack);
//   useEffect(() => {
//     localMicTrackRef.current = localMicrophoneTrack;
//   }, [localMicrophoneTrack]);

//   const { localCameraTrack, error: cameraError } = useLocalCameraTrack(
//     hasCameraDevice && cameraActive
//   );

//   useEffect(() => {
//     if (cameraError) {
//       console.warn("Camera track error:", cameraError);
//       setHasCameraDevice(false);
//       setCameraActive(false);
//     }
//   }, [cameraError]);

//   const remoteUsers = useRemoteUsers();
//   const remoteUsersRef = useRef(remoteUsers);
//   useEffect(() => {
//     remoteUsersRef.current = remoteUsers;
//   }, [remoteUsers]);
//   const primaryRemoteUser = remoteUsers[0];

//   // Dynamic Patient Name detection
//   const dynamicPatientName =
//     patientName ||
//     videoCallSession?.patient_name ||
//     searchParams.get("patient_name") ||
//     searchParams.get("patient") ||
//     searchParams.get("name") ||
//     (primaryRemoteUser ? `Patient (${primaryRemoteUser.uid})` : "John Carter");
//   const [joinedCallData, setJoinedCallData] = useState<any>(null);

//   // Global Profile Image & Display Name States
//   const [therapistImgUrl, setTherapistImgUrl] = useState<string>("");
//   const [therapistDisplayName, setTherapistDisplayName] = useState<string>("");
//   const [patientImgUrl, setPatientImgUrl] = useState<string>("");
//   const [patientDisplayName, setPatientDisplayName] = useState<string>("");

//   // Firebase Real-time Chat States
//   const [chatMessages, setChatMessages] = useState<FirebaseChatMessage[]>([]);
//   const [chatInputText, setChatInputText] = useState<string>("");
//   const chatTimelineRef = useRef<HTMLDivElement>(null);

//   // Call Leave / End States
//   const [showLeavePopup, setShowLeavePopup] = useState<boolean>(false);
//   const [isEndingCall, setIsEndingCall] = useState<boolean>(false);
//   const [isCallEnded, setIsCallEnded] = useState<boolean>(false);
//   const pendingDestinationRef = useRef<string | null>(null);
//   const isCallActive = Boolean(!isCallEnded);

//   // Extract raw session ID
//   const rawSessionId =
//     therapySessionId ||
//     videoCallSession?.therapy_session_id ||
//     searchParams.get("therapy_session_id") ||
//     searchParams.get("session_id") ||
//     searchParams.get("id");

//   // Audio recording & Speech recognition for ongoing video call transcript
//   const mediaRecorderRef = useRef<MediaRecorder | null>(null);
//   const audioChunksRef = useRef<Blob[]>([]);
//   const audioStreamRef = useRef<MediaStream | null>(null);
//   const localMicStreamRef = useRef<MediaStream | null>(null);
//   const transcriptTextRef = useRef<string>("");
//   const finalTranscriptRef = useRef<string>("");
//   const [transcriptText, setTranscriptText] = useState<string>(
//     "Session audio recording transcript."
//   );
//   const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
//   const mixAudioContextRef = useRef<AudioContext | null>(null);
//   const mixDestinationRef = useRef<MediaStreamAudioDestinationNode | null>(null);
//   const localAudioSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
//   const remoteAudioSourcesRef = useRef<Map<string, MediaStreamAudioSourceNode>>(
//     new Map()
//   );
//   const remoteAudioElementsRef = useRef<Map<string, HTMLAudioElement>>(
//     new Map()
//   );
//   const connectedRemoteAudioIdsRef = useRef<Set<string>>(new Set());

//   // Initialize Call Status in Firestore
//   const activeSessionId = String(
//     rawSessionId ??
//     therapySessionId ??
//     videoCallSession?.therapy_session_id ??
//     searchParams.get("therapy_session_id") ??
//     searchParams.get("session_id") ??
//     searchParams.get("id") ??
//     ""
//   ).trim();
//   const [callStatus, setCallStatus] = useState<"ongoing" | "ended">("ongoing");
//   const [isEndingVideoCall, setIsEndingVideoCall] = useState(false);
//   const [showCloseSessionModal, setShowCloseSessionModal] = useState(false);
//   const [isCallEndedView, setIsCallEndedView] = useState(false);
//   const [isClosingSessionYes, setIsClosingSessionYes] = useState(false);
//   const rightSidebarRef = useRef<HTMLDivElement | null>(null);

//   useEffect(() => {
//     if (rightSidebarRef.current) {
//       (rightSidebarRef.current as any).inert = isCallEndedView;
//     }
//   }, [isCallEndedView]);

//   useEffect(() => {
//     if (typeof window !== "undefined") {
//       (window as any).__onybaCallAlreadyEnded = false;
//     }
//     return () => {
//       if (typeof window !== "undefined") {
//         delete (window as any).__onybaCallAlreadyEnded;
//       }
//     };
//   }, []);

//   const sessionRef = useRef<DocumentReference | null>(null);
//   const hasTriggeredEndRef = useRef(false);
//   const isEndingCallRef = useRef(false);
//   const suppressOnEndCallRedirectRef = useRef(false);
//   const skipBeforeUnloadRef = useRef(false);

//   useEffect(() => {
//     if (!activeSessionId) {
//       sessionRef.current = null;
//       return;
//     }

//     let isMounted = true;
//     hasTriggeredEndRef.current = false;
//     isEndingCallRef.current = false;

//     const callDocRef = doc(db, "video_session_calls", activeSessionId);
//     sessionRef.current = callDocRef;
//     let unsubscribe = () => {};

//     const initializeCall = async () => {
//       try {
//         await runTransaction(db, async (transaction) => {
//           const snapshot = await transaction.get(callDocRef);
//           const shouldReopenCall = snapshot.data()?.status === "ended";

//           if (!snapshot.exists() || shouldReopenCall) {
//             const therapistId =
//               parsedUser?.user?.id || videoCallSession?.therapist_uid || "";

//             transaction.set(
//               callDocRef,
//               {
//                 status: "ongoing",
//                 ...(therapistId ? { therapist_id: String(therapistId) } : {}),
//                 ...(snapshot.exists()
//                   ? { updatedAt: serverTimestamp() }
//                   : { createdAt: serverTimestamp() }),
//               },
//               { merge: true }
//             );
//           }
//         });
//       } catch (error) {
//         console.error("Firestore initialization failed:", error);
//         toast.error("Could not initialize the video call. Please try again.");
//         return;
//       }

//       if (!isMounted) return;
//       setCallStatus("ongoing");
//       setIsCallEnded(false);
//       setIsCallEndedView(false);

//       unsubscribe = onSnapshot(
//         callDocRef,
//         (snapshot) => {
//           if (!isMounted || !snapshot.exists()) return;

//           const status = snapshot.data()?.status;

//           if (status === "ended") {
//             setCallStatus("ended");
//             if (suppressOnEndCallRedirectRef.current) {
//               return;
//             }
//             setIsCallEnded(true);
//             setIsEndingCall(false);
//             isEndingCallRef.current = true;

//             if (!hasTriggeredEndRef.current) {
//               hasTriggeredEndRef.current = true;
//               onEndCall?.();
//             }
//           } else if (status === "ongoing") {
//             setCallStatus("ongoing");
//           }
//         },
//         (error) => {
//           console.error("Firestore listener error:", error);
//         }
//       );
//     };

//     void initializeCall();

//     return () => {
//       isMounted = false;
//       unsubscribe();
//     };
//   }, [activeSessionId]);

//   const recognitionRef = useRef<any>(null);

//   const cleanupAudioMix = useCallback(() => {
//     try {
//       if (localAudioSourceRef.current) {
//         try {
//           localAudioSourceRef.current.disconnect();
//         } catch (e) { }
//         localAudioSourceRef.current = null;
//       }

//       remoteAudioSourcesRef.current.forEach((source) => {
//         try {
//           source.disconnect();
//         } catch (e) { }
//       });
//       remoteAudioSourcesRef.current.clear();

//       remoteAudioElementsRef.current.forEach((audioEl) => {
//         try {
//           audioEl.pause();
//           audioEl.srcObject = null;
//         } catch (e) { }
//       });
//       remoteAudioElementsRef.current.clear();
//       connectedRemoteAudioIdsRef.current.clear();

//       if (audioStreamRef.current) {
//         audioStreamRef.current.getTracks().forEach((track) => {
//           if (track.readyState !== "ended") track.stop();
//         });
//         audioStreamRef.current = null;
//       }

//       if (localMicStreamRef.current) {
//         localMicStreamRef.current.getTracks().forEach((track) => {
//           if (track.readyState !== "ended") track.stop();
//         });
//         localMicStreamRef.current = null;
//       }

//       const context = mixAudioContextRef.current;
//       mixAudioContextRef.current = null;
//       mixDestinationRef.current = null;
//       if (context && context.state !== "closed") {
//         void context.close().catch(() => { });
//       }
//     } catch (err) {
//       console.error("Audio mix cleanup failed:", err);
//     }
//   }, []);

//   const connectRemoteUsersToMix = useCallback((users: typeof remoteUsers) => {
//     const audioCtx = mixAudioContextRef.current;
//     const destination = mixDestinationRef.current;
//     if (!audioCtx || !destination || audioCtx.state === "closed") return;

//     if (audioCtx.state === "suspended") {
//       audioCtx.resume().catch(() => { });
//     }

//     users.forEach((user) => {
//       const track = user.audioTrack?.getMediaStreamTrack?.();
//       if (!track || track.readyState !== "live") return;
//       const trackKey = `${user.uid}_${track.id}`;
//       if (!connectedRemoteAudioIdsRef.current.has(trackKey)) {
//         try {
//           const remoteStream = new MediaStream([track]);

//           // Force Chromium WebRTC audio decoder to pump frames into MediaStreamAudioSourceNode
//           const hiddenSink = new Audio();
//           hiddenSink.srcObject = remoteStream;
//           hiddenSink.muted = true;
//           hiddenSink.autoplay = true;
//           void hiddenSink.play().catch(() => { });
//           remoteAudioElementsRef.current.set(trackKey, hiddenSink);

//           const remoteSource = audioCtx.createMediaStreamSource(remoteStream);
//           const remoteGain = audioCtx.createGain();
//           remoteGain.gain.value = 1.5;
//           remoteSource.connect(remoteGain);
//           remoteGain.connect(destination);

//           remoteAudioSourcesRef.current.set(trackKey, remoteSource);
//           connectedRemoteAudioIdsRef.current.add(trackKey);
//           console.log("🔊 Connected remote user audio to mix:", {
//             trackKey,
//             muted: track.muted,
//             enabled: track.enabled,
//             readyState: track.readyState,
//             audioCtxState: audioCtx.state,
//           });
//         } catch (err) {
//           console.warn("Failed to connect remote audio track:", err);
//         }
//       }
//     });
//   }, []);

//   const startAudioAndTranscriptCapture = useCallback(
//     async (isCancelled?: () => boolean) => {
//       try {
//         if (
//           typeof window === "undefined" ||
//           !navigator.mediaDevices?.getUserMedia ||
//           typeof MediaRecorder === "undefined"
//         ) {
//           return;
//         }
//         if (mediaRecorderRef.current?.state === "recording") return;

//         cleanupAudioMix();

//         // 1. Local Mic access lo (fallback to Agora's mic track if getUserMedia fails)
//         let localStream: MediaStream;
//         let micSource = "getUserMedia";
//         try {
//           localStream = await navigator.mediaDevices.getUserMedia({
//             audio: {
//               echoCancellation: true,
//               noiseSuppression: true,
//               autoGainControl: true,
//             },
//           });
//         } catch (micErr) {
//           console.warn("getUserMedia failed, trying Agora mic track:", micErr);
//           const agoraTrack = localMicTrackRef.current?.getMediaStreamTrack?.();
//           if (!agoraTrack || agoraTrack.readyState !== "live") {
//             throw micErr;
//           }
//           micSource = "agoraTrack.clone";
//           localStream = new MediaStream([agoraTrack.clone()]);
//         }
//         if (isCancelled?.()) {
//           localStream.getTracks().forEach((track) => track.stop());
//           return;
//         }
//         localMicStreamRef.current = localStream;
//         console.log("🎙️ Recording mic stream ready:", {
//           micSource,
//           tracks: localStream.getAudioTracks().map((t) => ({
//             label: t.label,
//             enabled: t.enabled,
//             muted: t.muted,
//             readyState: t.readyState,
//           })),
//         });

//         // 2. AudioContext setup karo (Local + Remote two-way mixing ke liye)
//         let recordStream: MediaStream = localStream;
//         try {
//           const AudioCtx =
//             window.AudioContext || (window as any).webkitAudioContext;
//           if (AudioCtx) {
//             const audioCtx = new AudioCtx();
//             if (audioCtx.state === "suspended") {
//               await audioCtx.resume().catch(() => { });
//             }
//             const destination = audioCtx.createMediaStreamDestination();
//             const localSource = audioCtx.createMediaStreamSource(localStream);
//             localSource.connect(destination);
//             localAudioSourceRef.current = localSource;

//             mixAudioContextRef.current = audioCtx;
//             mixDestinationRef.current = destination;
//             connectedRemoteAudioIdsRef.current.clear();
//             remoteAudioSourcesRef.current.clear();

//             // Connect any remote users already in the call
//             connectRemoteUsersToMix(remoteUsersRef.current);
//             recordStream = destination.stream;
//           }
//         } catch (mixErr) {
//           console.warn(
//             "AudioContext mixing failed, falling back to localStream:",
//             mixErr
//           );
//           recordStream = localStream;
//         }
//         audioStreamRef.current = recordStream;

//         // 3. Mixed stream ko MediaRecorder mein pass karo
//         const supportedMimeTypes = [
//           "audio/webm;codecs=opus",
//           "audio/webm",
//           "audio/mp4",
//         ];
//         const selectedMimeType = supportedMimeTypes.find((mimeType) =>
//           MediaRecorder.isTypeSupported(mimeType)
//         );
//         const mediaRecorder = selectedMimeType
//           ? new MediaRecorder(recordStream, { mimeType: selectedMimeType })
//           : new MediaRecorder(recordStream);
//         mediaRecorderRef.current = mediaRecorder;
//         audioChunksRef.current = [];
//         console.log("🔴 MediaRecorder initialized:", {
//           mimeType: mediaRecorder.mimeType,
//           state: mediaRecorder.state,
//           mixedTracks: recordStream.getAudioTracks().length,
//         });

//         mediaRecorder.ondataavailable = (e) => {
//           if (e.data && e.data.size > 0) {
//             audioChunksRef.current.push(e.data);
//             console.log("Chunk aaya:", e.data.size, "bytes");
//           }
//         };

//         mediaRecorder.onerror = (event: any) => {
//           console.error("MediaRecorder error:", event?.error || event);
//         };

//         mediaRecorder.onstop = () => {
//           const mimeType = mediaRecorder.mimeType || "audio/webm";
//           const finalBlob = new Blob(audioChunksRef.current, {
//             type: mimeType,
//           });
//           setAudioBlob(finalBlob);
//           console.log(
//             "✅ Final Audio Blob:",
//             finalBlob.size,
//             "bytes, chunks:",
//             audioChunksRef.current.length,
//             "type:",
//             finalBlob.type
//           );
//           cleanupAudioMix();
//         };

//         mediaRecorder.start(1000); // Har 1 sec me chunk capture karega

//         // 4. Live Speech-to-Text (Sirf local mic ke liye kaam karega)
//         const SpeechRecognition =
//           (window as any).SpeechRecognition ||
//           (window as any).webkitSpeechRecognition;

//         if (SpeechRecognition) {
//           const recognition = new SpeechRecognition();
//           recognition.continuous = true;
//           recognition.interimResults = true;
//           recognition.lang = "en-US";

//           recognition.onresult = (event: any) => {
//             let text = "";
//             for (let i = 0; i < event.results.length; i++) {
//               text += event.results[i][0].transcript + " ";
//             }
//             const trimmed = text.trim();
//             transcriptTextRef.current = trimmed;
//             finalTranscriptRef.current = trimmed;
//             setTranscriptText(trimmed);
//           };

//           recognition.onerror = (err: any) => {
//             console.warn("Speech error:", err?.error);
//           };

//           recognition.start();
//           recognitionRef.current = recognition;
//         }
//       } catch (err) {
//         console.error("Mic / Audio Mix Error:", err);
//         cleanupAudioMix();
//       }
//     },
//     [cleanupAudioMix, connectRemoteUsersToMix]
//   );

//   // Connect remote users' audio tracks dynamically whenever they join or publish audio
//   useEffect(() => {
//     connectRemoteUsersToMix(remoteUsers);
//   }, [remoteUsers, connectRemoteUsersToMix]);

//   // Poll remoteUsers every 500ms while recording so late Agora audioTracks are never missed
//   useEffect(() => {
//     const intervalId = window.setInterval(() => {
//       if (mediaRecorderRef.current?.state === "recording") {
//         connectRemoteUsersToMix(remoteUsersRef.current);
//       }
//     }, 500);
//     return () => window.clearInterval(intervalId);
//   }, [connectRemoteUsersToMix]);

//   // Ensure suspended AudioContext resumes on first user interaction
//   useEffect(() => {
//     const resumeCtx = () => {
//       if (mixAudioContextRef.current?.state === "suspended") {
//         mixAudioContextRef.current.resume().catch(() => { });
//       }
//     };
//     window.addEventListener("pointerdown", resumeCtx);
//     window.addEventListener("keydown", resumeCtx);
//     return () => {
//       window.removeEventListener("pointerdown", resumeCtx);
//       window.removeEventListener("keydown", resumeCtx);
//     };
//   }, []);

//   useEffect(() => {
//     let cancelled = false;
//     void startAudioAndTranscriptCapture(() => cancelled);

//     return () => {
//       cancelled = true;
//       if (
//         mediaRecorderRef.current &&
//         mediaRecorderRef.current.state !== "inactive"
//       ) {
//         try {
//           mediaRecorderRef.current.stop();
//         } catch (e) { }
//       }
//       if (recognitionRef.current) {
//         try {
//           recognitionRef.current.stop();
//         } catch (e) { }
//       }
//       if (audioStreamRef.current) {
//         audioStreamRef.current.getTracks().forEach((track) => track.stop());
//       }
//     };
//   }, [startAudioAndTranscriptCapture]);

//   // Retry starting audio capture once Agora mic track is ready if initial mount attempt failed
//   useEffect(() => {
//     if (
//       localMicrophoneTrack &&
//       !isCallEnded &&
//       mediaRecorderRef.current?.state !== "recording"
//     ) {
//       void startAudioAndTranscriptCapture();
//     }
//   }, [localMicrophoneTrack, isCallEnded, startAudioAndTranscriptCapture]);

//   const getRecordingData = useCallback(async (): Promise<{
//     blob: Blob;
//     transcript: string;
//   }> => {
//     if (recognitionRef.current) {
//       try {
//         recognitionRef.current.stop();
//       } catch (e) { }
//     }

//     let finalBlob: Blob;

//     if (
//       mediaRecorderRef.current &&
//       mediaRecorderRef.current.state !== "inactive"
//     ) {
//       const recorder = mediaRecorderRef.current;
//       finalBlob = await new Promise<Blob>((resolve) => {
//         let resolved = false;
//         const finish = () => {
//           if (resolved) return;
//           resolved = true;
//           if (audioStreamRef.current) {
//             audioStreamRef.current.getTracks().forEach((track) => track.stop());
//           }
//           const mimeType = recorder.mimeType || "audio/webm";
//           const blob = new Blob(audioChunksRef.current, { type: mimeType });
//           console.log(
//             "getRecordingData finalBlob:",
//             blob.size,
//             "bytes, chunks:",
//             audioChunksRef.current.length,
//             "type:",
//             blob.type
//           );
//           setAudioBlob(blob);
//           resolve(blob);
//         };

//         recorder.addEventListener("stop", finish, { once: true });
//         setTimeout(finish, 3000);

//         try {
//           recorder.stop();
//         } catch (e) {
//           finish();
//         }
//       });
//     } else {
//       finalBlob =
//         audioBlob || new Blob(audioChunksRef.current, { type: "audio/webm" });
//       console.log(
//         "getRecordingData (already inactive) blob:",
//         finalBlob.size,
//         "bytes, chunks:",
//         audioChunksRef.current.length
//       );
//     }

//     const finalText = (
//       transcriptTextRef.current ||
//       finalTranscriptRef.current ||
//       transcriptText ||
//       ""
//     ).trim();

//     return {
//       blob: finalBlob,
//       transcript: finalText || "Session audio recording transcript.",
//     };
//   }, [audioBlob, transcriptText]);

//   // Expose getRecordingData globally so Header's EndSession modal can also fetch active recording
//   useEffect(() => {
//     if (typeof window !== "undefined") {
//       (window as any).__onybaGetRecordingData = getRecordingData;
//     }
//     return () => {
//       if (typeof window !== "undefined") {
//         delete (window as any).__onybaGetRecordingData;
//       }
//     };
//   }, [getRecordingData]);

//   // Private Notes State & Rich Text Editor Handlers
//   const [privateNotesText, setPrivateNotesText] = useState<string>("");
//   const [isSubmittingPrivateNotes, setIsSubmittingPrivateNotes] =
//     useState<boolean>(false);
//   const [isNotesExpanded, setIsNotesExpanded] = useState<boolean>(false);
//   const [isVideoZoomed, setIsVideoZoomed] = useState<boolean>(false);
//   const videoPanelRef = useRef<HTMLDivElement>(null);
//   const privateNotesEditorRef = useRef<HTMLDivElement>(null);

//   const toggleZoomScreen = useCallback(() => {
//     setIsVideoZoomed((prev) => {
//       const next = !prev;
//       if (next) {
//         const elem = videoPanelRef.current;
//         if (elem) {
//           if (elem.requestFullscreen) {
//             elem.requestFullscreen().catch(() => { });
//           } else if ((elem as any).webkitRequestFullscreen) {
//             (elem as any).webkitRequestFullscreen();
//           } else if ((elem as any).msRequestFullscreen) {
//             (elem as any).msRequestFullscreen();
//           }
//         }
//       } else if (
//         typeof document !== "undefined" &&
//         (document.fullscreenElement ||
//           (document as any).webkitFullscreenElement)
//       ) {
//         if (document.exitFullscreen) {
//           document.exitFullscreen().catch(() => { });
//         } else if ((document as any).webkitExitFullscreen) {
//           (document as any).webkitExitFullscreen();
//         }
//       }

//       setTimeout(() => {
//         if (typeof window !== "undefined") {
//           window.dispatchEvent(new Event("resize"));
//         }
//       }, 150);
//       return next;
//     });
//   }, []);

//   useEffect(() => {
//     const handleFullscreenChange = () => {
//       const isFull = Boolean(
//         document.fullscreenElement || (document as any).webkitFullscreenElement
//       );
//       setIsVideoZoomed(isFull);
//       setTimeout(() => {
//         if (typeof window !== "undefined") {
//           window.dispatchEvent(new Event("resize"));
//         }
//       }, 150);
//     };

//     document.addEventListener("fullscreenchange", handleFullscreenChange);
//     document.addEventListener("webkitfullscreenchange", handleFullscreenChange);

//     const handleKeyDown = (e: KeyboardEvent) => {
//       if (e.key === "Escape" && isVideoZoomed) {
//         toggleZoomScreen();
//       }
//     };
//     window.addEventListener("keydown", handleKeyDown);

//     return () => {
//       document.removeEventListener("fullscreenchange", handleFullscreenChange);
//       document.removeEventListener(
//         "webkitfullscreenchange",
//         handleFullscreenChange
//       );
//       window.removeEventListener("keydown", handleKeyDown);
//     };
//   }, [isVideoZoomed, toggleZoomScreen]);

//   useEffect(() => {
//     if (typeof document === "undefined") return;
//     if (isVideoZoomed) {
//       document.body.classList.add("video-zoomed-active");
//     } else {
//       document.body.classList.remove("video-zoomed-active");
//     }
//     return () => {
//       document.body.classList.remove("video-zoomed-active");
//     };
//   }, [isVideoZoomed]);

//   const execNotesCommand = (command: string, value?: string) => {
//     document.execCommand(command, false, value);
//     if (privateNotesEditorRef.current) {
//       privateNotesEditorRef.current.focus();
//       setPrivateNotesText(privateNotesEditorRef.current.innerHTML);
//     }
//   };

//   const clearPrivateNotes = () => {
//     setPrivateNotesText("");
//     if (privateNotesEditorRef.current) {
//       privateNotesEditorRef.current.innerHTML = "";
//     }
//   };

//   const handleSavePrivateNotes = async () => {
//     if (!rawSessionId) {
//       toast.error("Session ID is required to save notes.");
//       return;
//     }

//     setIsSubmittingPrivateNotes(true);
//     try {
//       const payload = {
//         session_id: String(rawSessionId),
//         type: "private",
//         notes: privateNotesText,
//       };

//       const response = await requestApi({
//         endpoint: "/api/submit-notes",
//         method: "POST",
//         data: payload,
//         isFormData: false,
//       });

//       if (response && (response.success || response.status)) {
//         toast.success("Private notes submitted successfully!");
//       } else {
//         toast.error(response?.message || "Failed to submit private notes.");
//       }
//     } catch (err: any) {
//       console.error("Error submitting private notes:", err);
//       toast.error(
//         err?.response?.data?.message ||
//         err?.message ||
//         "Error submitting private notes"
//       );
//     } finally {
//       setIsSubmittingPrivateNotes(false);
//     }
//   };

//   const fetchSessionDetails = useCallback(async () => {
//     if (!rawSessionId) return;
//     try {
//       const response = await requestApi({
//         endpoint: `get-session-details/${rawSessionId}`,
//         method: "POST",
//         data: {
//           therapy_session_id: String(rawSessionId),
//         },
//       });

//       if (response && (response.success || response.status || response.data)) {
//         const data = response.data || response;
//         const notes =
//           data.therapist_private_notes ||
//           data.private_notes ||
//           data.therapist_notes ||
//           data.notes ||
//           "";
//         if (notes) {
//           setPrivateNotesText(notes);
//           if (privateNotesEditorRef.current) {
//             privateNotesEditorRef.current.innerHTML = notes;
//           }
//         }
//       }
//     } catch (err) {
//       console.error("Error fetching session details in VideoConfrence:", err);
//     }
//   }, [rawSessionId]);

//   useEffect(() => {
//     fetchSessionDetails();
//   }, [fetchSessionDetails]);

//   useEffect(() => {
//     if (
//       privateNotesEditorRef.current &&
//       privateNotesText &&
//       !privateNotesEditorRef.current.innerHTML
//     ) {
//       privateNotesEditorRef.current.innerHTML = privateNotesText;
//     }
//   }, [privateNotesText]);

//   // Documents & Attachments States
//   const [docTab, setDocTab] = useState<"therapist" | "patient">("therapist");
//   const [therapistDocuments, setTherapistDocuments] = useState<any[]>([]);
//   const [patientDocuments, setPatientDocuments] = useState<any[]>([]);
//   const [isUploadingDoc, setIsUploadingDoc] = useState<boolean>(false);
//   const [isFetchingDocs, setIsFetchingDocs] = useState<boolean>(false);
//   const docFileInputRef = useRef<HTMLInputElement>(null);

//   const fetchSessionDocuments = useCallback(async () => {
//     const sessionId =
//       therapySessionId ||
//       videoCallSession?.therapy_session_id ||
//       searchParams.get("therapy_session_id") ||
//       searchParams.get("session_id") ||
//       searchParams.get("id");

//     if (!sessionId) return;

//     setIsFetchingDocs(true);
//     try {
//       const response = await requestApi({
//         endpoint: `get-session-documents/${sessionId}`,
//         method: "POST",
//       });

//       const docData =
//         response?.data?.documents ||
//         response?.data ||
//         response?.documents ||
//         response;
//       if (docData) {
//         const therapistDocs = getDocList(
//           docData.therapist_document ||
//           docData.shared_by_therapist ||
//           docData.therapist_documents
//         );
//         const patientDocs = getDocList(
//           docData.patient_document ||
//           docData.shared_by_patient ||
//           docData.patient_documents
//         );
//         setTherapistDocuments(therapistDocs);
//         setPatientDocuments(patientDocs);
//       }
//     } catch (err) {
//       console.error("Error fetching session documents in VideoConfrence:", err);
//     } finally {
//       setIsFetchingDocs(false);
//     }
//   }, [therapySessionId, videoCallSession, searchParams]);

//   useEffect(() => {
//     fetchSessionDocuments();
//   }, [fetchSessionDocuments]);

//   const handleDocumentUpload = async (
//     e: React.ChangeEvent<HTMLInputElement>
//   ) => {
//     const file = e.target.files?.[0];
//     if (!file || !rawSessionId) return;

//     setIsUploadingDoc(true);
//     try {
//       const parsedSessionId = parseInt(String(rawSessionId), 10);
//       const formData = new FormData();
//       formData.append("session_id", parsedSessionId.toString());
//       formData.append("type", "therapist");
//       formData.append("document", file);

//       let authToken: string | undefined;
//       try {
//         const savedDetails = localStorage.getItem("loginUser");
//         const parsed = savedDetails ? JSON.parse(savedDetails) : null;
//         authToken = parsed?.token;
//       } catch (err) {
//         console.error("Error reading token:", err);
//       }

//       const res = await axios.post("/api/upload-session-documents", formData, {
//         headers: {
//           Accept: "*/*",
//           ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
//         },
//       });

//       const response = res.data;

//       if (
//         response &&
//         (response.success || response.code === 200 || response.status)
//       ) {
//         toast.success("Document uploaded successfully!");
//         const extMatch = file.name.match(/\.([a-zA-Z0-9]+)$/);

//         const uploadedFilePath = Array.isArray(response?.data)
//           ? response.data[0]
//           : response?.data?.file_url ||
//           response?.data?.url ||
//           response?.data?.document;

//         const uploadedDocObj = {
//           id: Date.now(),
//           file_name: file.name,
//           file_type: extMatch ? extMatch[1].toUpperCase() : "DOC",
//           file_url: uploadedFilePath || URL.createObjectURL(file),
//         };

//         setTherapistDocuments((prev) => [...prev, uploadedDocObj]);
//         fetchSessionDocuments();
//       } else {
//         toast.error(response?.message || "Failed to upload document.");
//       }
//     } catch (err: any) {
//       console.error("Error uploading document in VideoConference:", err);
//       toast.error(
//         err?.response?.data?.message ||
//         err?.message ||
//         "Error uploading document"
//       );
//     } finally {
//       setIsUploadingDoc(false);
//       if (e.target) e.target.value = "";
//     }
//   };

//   const chatChannelName = `session_${rawSessionId}`;

//   const getMsgTime = (msg: FirebaseChatMessage): number => {
//     const extractMs = (val: any): number => {
//       if (val === null || val === undefined) return 0;

//       if (typeof val?.toMillis === "function") {
//         try {
//           const res = val.toMillis();
//           if (typeof res === "number" && !isNaN(res) && res > 0) return res;
//         } catch (e) { }
//       }
//       if (typeof val?.toDate === "function") {
//         try {
//           const d = val.toDate();
//           if (d && !isNaN(d.getTime())) return d.getTime();
//         } catch (e) { }
//       }

//       if (
//         typeof val?.seconds === "number" &&
//         !isNaN(val.seconds) &&
//         val.seconds > 0
//       ) {
//         return val.seconds * 1000;
//       }

//       if (typeof val === "number" && !isNaN(val) && val > 0) {
//         if (val < 1e11) return val * 1000;
//         return val;
//       }

//       if (typeof val === "string" && val.trim() !== "") {
//         const parsed = new Date(val).getTime();
//         if (
//           !isNaN(parsed) &&
//           parsed > 0 &&
//           new Date(parsed).getFullYear() > 1970
//         ) {
//           return parsed;
//         }
//       }

//       return 0;
//     };

//     const candidateFields = [
//       msg.timestamp,
//       msg.created_at,
//       (msg as any).createdAt,
//       (msg as any).time,
//       (msg as any).date,
//       (msg as any).sentAt,
//     ];

//     for (const field of candidateFields) {
//       const ms = extractMs(field);
//       if (ms > 0) return ms;
//     }

//     return 0;
//   };

//   useEffect(() => {
//     if (!db || !chatChannelName) return;

//     const messagesCollection = collection(
//       db,
//       "chats",
//       chatChannelName,
//       "messages"
//     );

//     const unsubscribe = onSnapshot(
//       messagesCollection,
//       (snapshot) => {
//         const msgs: FirebaseChatMessage[] = [];
//         snapshot.forEach((docSnap) => {
//           const data = docSnap.data();
//           msgs.push({ id: docSnap.id, ...data });

//           const isPatientSender =
//             data.senderId?.startsWith("patient") ||
//             data.sender_type === "patient" ||
//             data.sender_type === "client";

//           if (isPatientSender && data.seen === false && docSnap.id) {
//             try {
//               updateDoc(
//                 doc(db, "chats", chatChannelName, "messages", docSnap.id),
//                 { seen: true }
//               );
//             } catch (err) {
//               console.error("Error updating seen status:", err);
//             }
//           }
//         });

//         msgs.sort((a, b) => getMsgTime(a) - getMsgTime(b));
//         setChatMessages(msgs);
//       },
//       (err) => {
//         console.error("Firebase chat snapshot listener error:", err);
//       }
//     );

//     return () => unsubscribe();
//   }, [chatChannelName]);

//   useEffect(() => {
//     if (chatTimelineRef.current) {
//       chatTimelineRef.current.scrollTop = chatTimelineRef.current.scrollHeight;
//     }
//   }, [chatMessages]);

//   const handleSendChatMessage = async (e?: React.FormEvent) => {
//     if (e) e.preventDefault();
//     const textToSend = chatInputText.trim();
//     if (!textToSend || !db || !chatChannelName) return;

//     try {
//       const messagesCollection = collection(
//         db,
//         "chats",
//         chatChannelName,
//         "messages"
//       );
//       setChatInputText("");
//       const therapistId = parsedUser?.user?.id || videoCallSession?.uid || "";
//       const currentSenderId = therapistId
//         ? `therapist_${therapistId}`
//         : "therapist";

//       await addDoc(messagesCollection, {
//         message: textToSend,
//         text: textToSend,
//         senderId: currentSenderId,
//         receiverId: "patient",
//         seen: false,
//         timestamp: Date.now(),
//         sender: doctorFullName || "Doctor",
//         sender_name: doctorFullName || "Doctor",
//         sender_type: "therapist",
//         sender_id: therapistId || "therapist",
//         created_at: new Date().toISOString(),
//       });
//     } catch (err) {
//       console.error("Error sending message to Firebase Firestore:", err);
//     }
//   };

//   const formatChatTime = (msg: FirebaseChatMessage): string => {
//     const ms = getMsgTime(msg);

//     if (ms > 0) {
//       const d = new Date(ms);

//       if (!isNaN(d.getTime()) && d.getFullYear() > 1970) {
//         return d.toLocaleTimeString("en-GB", {
//           hour: "2-digit",
//           minute: "2-digit",
//           second: "2-digit",
//           hour12: false,
//         });
//       }
//     }

//     const candidateFields = [
//       msg.timestamp,
//       msg.created_at,
//       (msg as any).createdAt,
//       (msg as any).time,
//       (msg as any).date,
//     ];

//     for (const field of candidateFields) {
//       if (typeof field === "string") {
//         const value = field.trim();

//         const match = value.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?$/i);

//         if (match) {
//           let hour = Number(match[1]);
//           const minute = match[2];
//           const second = match[3] || "00";
//           const period = match[4]?.toUpperCase();

//           if (period) {
//             if (hour < 1 || hour > 12) continue;
//             if (period === "PM" && hour !== 12) hour += 12;
//             if (period === "AM" && hour === 12) hour = 0;
//           } else if (hour > 23) {
//             continue;
//           }

//           return `${String(hour).padStart(2, "0")}:${minute}:${second}`;
//         }
//       }
//     }

//     return "";
//   };

//   useEffect(() => {
//     const notifyCallJoined = async () => {
//       try {
//         const sessionId =
//           therapySessionId || videoCallSession.therapy_session_id || "";

//         if (!sessionId) return;

//         const res = await requestApi({
//           endpoint: "therapist-call-joined",
//           method: "POST",
//           data: { therapy_session_id: sessionId },
//           isFormData: false,
//         });
//         if (res && (res.success || res.code === 200) && res.data) {
//           setJoinedCallData(res.data);
//           if (typeof window !== "undefined") {
//             window.localStorage.setItem(
//               `call_joined_${sessionId}`,
//               JSON.stringify(res.data)
//             );
//             window.dispatchEvent(
//               new CustomEvent("callJoinedUpdated", { detail: res.data })
//             );
//           }
//         }
//       } catch (err) {
//         console.error("therapist-call-joined API call error:", err);
//       }
//     };

//     notifyCallJoined();
//   }, [therapySessionId, videoCallSession]);

//   useEffect(() => {
//     const getFullImgUrl = (
//       imgRelPath?: string,
//       fallback: string = "/images/header-user-right-profile.svg"
//     ) => {
//       if (!imgRelPath) return fallback;
//       const trimmed = imgRelPath.trim();
//       if (!trimmed) return fallback;
//       if (
//         trimmed.startsWith("http://") ||
//         trimmed.startsWith("https://") ||
//         trimmed.startsWith("data:")
//       ) {
//         return trimmed;
//       }
//       return `${Base_image_url.replace(/\/+$/, "")}/${trimmed.replace(
//         /^\/+/,
//         ""
//       )}`;
//     };

//     const therapistData = joinedCallData?.therapist;
//     const patientData = joinedCallData?.patient;

//     const tName = therapistData?.name
//       ? `Dr. ${therapistData.name} ${therapistData.surname_one || ""}`.trim() +
//       " (Host)"
//       : `${doctorFullName} (Host)`;

//     const tImg = therapistData?.profile_image
//       ? getFullImgUrl(therapistData.profile_image, doctorProfileImgUrl)
//       : doctorProfileImgUrl;

//     const pName = patientData?.name
//       ? `${patientData.name} ${patientData.surname_one || ""}`.trim()
//       : dynamicPatientName || "Patient";

//     const pImg = patientData?.profile_image
//       ? getFullImgUrl(
//         patientData.profile_image,
//         "/images/header-user-right-profile.svg"
//       )
//       : "/images/header-user-right-profile.svg";

//     setTherapistDisplayName(tName);
//     setTherapistImgUrl(tImg);
//     setPatientDisplayName(pName);
//     setPatientImgUrl(pImg);
//   }, [joinedCallData, doctorFullName, doctorProfileImgUrl, dynamicPatientName]);

//   // Join Agora Channel
//   useJoin({
//     appid: appIdToUse,
//     channel: channel_name,
//     token: token || null,
//     uid: videoCallSession.uid ? Number(videoCallSession.uid) : null,
//   });

//   // Publish Audio & Video Tracks independently
//   usePublish([localMicrophoneTrack], Boolean(localMicrophoneTrack));
//   usePublish(
//     [localCameraTrack],
//     Boolean(localCameraTrack && hasCameraDevice && cameraActive)
//   );

//   const executeRecordingUpload = async (
//     blob: Blob,
//     transcriptToSend: string
//   ) => {
//     const sessionId =
//       activeSessionId ||
//       rawSessionId ||
//       therapySessionId ||
//       videoCallSession.therapy_session_id ||
//       searchParams.get("therapy_session_id") ||
//       searchParams.get("session_id") ||
//       searchParams.get("id") ||
//       "";

//     if (!blob || blob.size === 0) {
//       throw new Error("Recorded audio blob is empty (0 bytes)");
//     }

//     const audioFile = new File(
//       [blob],
//       `session_recording_${sessionId}_${Date.now()}.webm`,
//       {
//         type: "audio/webm",
//       }
//     );

//     const textToSend = (
//       transcriptToSend || "Session audio recording transcript."
//     ).trim();

//     const formData = new FormData();
//     formData.append("therapy_session_id", String(sessionId));
//     formData.append("session_recording_url", audioFile);
//     // formData.append("session_recording_text", textToSend);
//     formData.append("transcript", textToSend);

//     let authToken: string | undefined;
//     try {
//       const savedDetails = localStorage.getItem("loginUser");
//       const parsed = savedDetails ? JSON.parse(savedDetails) : null;
//       authToken = parsed?.token;
//     } catch (err) {
//       console.error("Error reading token:", err);
//     }

//     const uploadUrl = "/api/store-session-recording";
//     const blobUrl = URL.createObjectURL(blob);

//     try {
//       console.log("📤 [VideoConfrence] Uploading recording:", {
//         url: uploadUrl,
//         therapy_session_id: String(sessionId),
//         fileName: audioFile.name,
//         fileSizeBytes: audioFile.size,
//         fileType: audioFile.type,
//         blobUrl,
//         transcript: textToSend,
//         hasAuthToken: Boolean(authToken),
//       });

//       const res = await axios.post(uploadUrl, formData, {
//         headers: {
//           Accept: "*/*",
//           ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
//         },
//       });
//       console.log("✅ [VideoConfrence] Upload response:", res.status, res.data);

//       return res.data;
//     } finally {
//       URL.revokeObjectURL(blobUrl);
//     }
//   };

//   const handleConfirmLeaveAndEndSession = async () => {
//     if (isEndingCallRef.current || isCallEnded) return;

//     isEndingCallRef.current = true;
//     setIsEndingCall(true);

//     const sessionId =
//       activeSessionId ||
//       rawSessionId ||
//       therapySessionId ||
//       videoCallSession.therapy_session_id ||
//       searchParams.get("therapy_session_id") ||
//       searchParams.get("session_id") ||
//       searchParams.get("id") ||
//       "";

//     try {
//       // Stop the recorder and collect its final audio chunk before leaving.
//       const { blob: recordedBlob, transcript: recordedTranscript } =
//         await getRecordingData();
//       const transcriptToUpload =
//         recordedTranscript ||
//         transcriptTextRef.current ||
//         finalTranscriptRef.current ||
//         "Session audio recording transcript.";

//       if (sessionId && recordedBlob && recordedBlob.size > 0) {
//         try {
//           const uploadRes = await executeRecordingUpload(
//             recordedBlob,
//             transcriptToUpload
//           );
//           console.log("Session recording saved:", uploadRes);
//         } catch (uploadErr: any) {
//           console.error("❌ [VideoConfrence] Upload failed:", {
//             status: uploadErr?.response?.status,
//             data: uploadErr?.response?.data,
//             message: uploadErr?.message,
//           });
//           toast.error("Recording could not be uploaded. Ending the call anyway.");
//         }
//       }

//       if (sessionId) {
//         suppressOnEndCallRedirectRef.current = true;
//         try {
//           const callDocRef = doc(db, "video_session_calls", String(sessionId));
//           await setDoc(
//             callDocRef,
//             { status: "ended", updatedAt: serverTimestamp() },
//             { merge: true }
//           );
//         } catch (firebaseErr) {
//           console.error("Leave End Call -> Firebase status update error:", firebaseErr);
//         }

//         const payload = {
//           therapy_session_id: String(sessionId),
//         };

//         try {
//           await Promise.allSettled([
//             requestApi({
//               endpoint: "therapist-end-call",
//               method: "POST",
//               data: payload,
//               isFormData: false,
//             }),
//             requestApi({
//               endpoint: "therapist-refresh-token",
//               method: "POST",
//               data: payload,
//               isFormData: false,
//             }),
//           ]);
//         } catch (endApiErr) {
//           console.error("Error calling end-call APIs on leave:", endApiErr);
//         }
//       }

//       // Stop local Agora mic/camera tracks
//       try {
//         if (localMicrophoneTrack) {
//           localMicrophoneTrack.stop();
//           localMicrophoneTrack.close();
//         }
//         if (localCameraTrack) {
//           localCameraTrack.stop();
//           localCameraTrack.close();
//         }
//       } catch (trackError) {
//         console.warn("Error stopping local Agora tracks:", trackError);
//       }

//       // Stay on same screen, show Call Ended UI, disable right-side forms, and enable End Session button
//       setCallStatus("ended");
//       setIsCallEndedView(true);
//       if (typeof window !== "undefined") {
//         (window as any).__onybaCallAlreadyEnded = true;
//         window.dispatchEvent(
//           new CustomEvent("therapistEndCallCompleted", {
//             detail: { ended: true },
//           })
//         );
//         window.dispatchEvent(
//           new CustomEvent("sessionFormLocked", { detail: { locked: true } })
//         );
//       }

//       pendingDestinationRef.current = null;
//       setShowLeavePopup(false);
//       setIsEndingCall(false);
//       toast.success("Call ended. Click End Session when ready.");
//     } catch (error) {
//       console.error("Error during end call:", error);
//       isEndingCallRef.current = false;
//       setIsEndingCall(false);
//       toast.error("Could not end the call. Please try again.");
//     }
//   };

//   const handleCancelLeave = () => {
//     setShowLeavePopup(false);
//     pendingDestinationRef.current = null;
//   };

//   // Intercept navigation clicks outside the conference area while therapist and patient are in the call
//   useEffect(() => {
//     if (typeof window === "undefined") return;

//     const handleClickCapture = (e: MouseEvent) => {
//       if (!isCallActive) return;

//       const target = e.target as HTMLElement | null;
//       if (!target) return;

//       if (
//         target.closest("#sessionLeaveConfirmModal") ||
//         target.closest(".ps-leave-session-overlay") ||
//         target.closest("#endSessionModal") ||
//         target.closest("#videoEndSessionModal") ||
//         target.closest("#aiSummaryModal") ||
//         target.closest(".modal") ||
//         target.closest(".modal-backdrop")
//       ) {
//         return;
//       }

//       if (
//         target.closest('[data-bs-target="#endSessionModal"]') ||
//         target.closest('[data-bs-target="#videoEndSessionModal"]') ||
//         target.closest(".ps-session-dock-btn-end") ||
//         target.closest(".action-btn-outline")
//       ) {
//         return;
//       }

//       if (
//         target.closest('a[target="_blank"]') ||
//         (target.closest("button") &&
//           target.textContent?.includes("View Filled Form"))
//       ) {
//         return;
//       }

//       const isInsideConference = Boolean(
//         target.closest(".ps-session-conference-main")
//       );
//       if (isInsideConference) {
//         return;
//       }

//       let destination: string = "/dashboard";
//       const anchor = target.closest("a");
//       if (anchor) {
//         const href = anchor.getAttribute("href");
//         if (href && href !== "#" && !href.startsWith("javascript:")) {
//           destination = href;
//         }
//       } else if (target.closest(".gl-header-panel-title")) {
//         destination = "/back-to-calendar";
//       } else if (target.closest(".gl-brand-block")) {
//         destination = "/dashboard";
//       } else if (target.closest(".gl-menu-item")) {
//         const a = target.closest(".gl-menu-item")?.querySelector("a");
//         const href = a?.getAttribute("href");
//         if (href && href !== "#") {
//           destination = href;
//         }
//       }

//       e.preventDefault();
//       e.stopPropagation();
//       e.stopImmediatePropagation();

//       pendingDestinationRef.current = destination;
//       setShowLeavePopup(true);
//     };

//     window.addEventListener("click", handleClickCapture, true);

//     const handlePopState = () => {
//       if (!isCallActive) return;
//       window.history.pushState(null, "", window.location.href);
//       pendingDestinationRef.current = "back";
//       setShowLeavePopup(true);
//     };

//     window.history.pushState(null, "", window.location.href);
//     window.addEventListener("popstate", handlePopState);

//     const handleBeforeUnload = (e: BeforeUnloadEvent) => {
//       if (!isCallActive || skipBeforeUnloadRef.current) return;
//       e.preventDefault();
//       e.returnValue = "";
//     };

//     window.addEventListener("beforeunload", handleBeforeUnload);

//     return () => {
//       window.removeEventListener("click", handleClickCapture, true);
//       window.removeEventListener("popstate", handlePopState);
//       window.removeEventListener("beforeunload", handleBeforeUnload);
//     };
//   }, [isCallActive]);

//   const handleEndCall = useCallback(async () => {
//     if (isEndingCallRef.current || isCallEnded) return;

//     isEndingCallRef.current = true;
//     setIsEndingCall(true);

//     const sessionId =
//       activeSessionId ||
//       rawSessionId ||
//       therapySessionId ||
//       videoCallSession.therapy_session_id ||
//       searchParams.get("therapy_session_id") ||
//       searchParams.get("session_id") ||
//       searchParams.get("id") ||
//       "";

//     try {
//       if (sessionId) {
//         const callDocRef = doc(db, "video_session_calls", String(sessionId));
//         await setDoc(
//           callDocRef,
//           {
//             status: "ended",
//             updatedAt: serverTimestamp(),
//           },
//           { merge: true }
//         );

//         const payload = {
//           therapy_session_id: String(sessionId),
//         };

//         try {
//           await Promise.allSettled([
//             requestApi({
//               endpoint: "therapist-end-call",
//               method: "POST",
//               data: payload,
//               isFormData: false,
//             }),
//             requestApi({
//               endpoint: "therapist-refresh-token",
//               method: "POST",
//               data: payload,
//               isFormData: false,
//             }),
//           ]);

//           await requestApi({
//             endpoint: "session-end",
//             method: "POST",
//             data: payload,
//             isFormData: false,
//           });
//         } catch (endApiErr) {
//           console.error("Error calling end-session APIs on leave:", endApiErr);
//         }
//       }

//       hasTriggeredEndRef.current = true;
//       setCallStatus("ended");
//       setIsCallEnded(true);

//       try {
//         sessionStorage.removeItem("start_session_data");
//         if (sessionId) {
//           localStorage.removeItem(`call_joined_${sessionId}`);
//         }
//         window.dispatchEvent(
//           new CustomEvent("callJoinedUpdated", { detail: null })
//         );
//       } catch (storageError) {
//         console.warn("Could not clear call storage:", storageError);
//       }

//       try {
//         if (localMicrophoneTrack) {
//           localMicrophoneTrack.stop();
//           localMicrophoneTrack.close();
//         }
//         if (localCameraTrack) {
//           localCameraTrack.stop();
//           localCameraTrack.close();
//         }
//       } catch (trackError) {
//         console.warn("Error stopping local Agora tracks:", trackError);
//       }

//       setShowLeavePopup(false);
//       setIsEndingCall(false);
//       onEndCall?.();
//     } catch (error) {
//       console.error("Error updating Firebase call status:", error);
//       isEndingCallRef.current = false;
//       setIsEndingCall(false);
//       toast.error("Could not end the call. Please try again.");
//     }
//   }, [
//     activeSessionId,
//     rawSessionId,
//     therapySessionId,
//     videoCallSession,
//     searchParams,
//     onEndCall,
//     isCallEnded,
//     localMicrophoneTrack,
//     localCameraTrack,
//   ]);

//   // Step-by-step End Call flow: recording upload -> therapist-end-call & refresh-token -> show Close Session modal
//   const handleVideoEndCallClick = useCallback(async () => {
//     if (isEndingVideoCall || isCallEndedView) return;

//     const sessionId =
//       activeSessionId ||
//       rawSessionId ||
//       therapySessionId ||
//       videoCallSession.therapy_session_id ||
//       searchParams.get("therapy_session_id") ||
//       searchParams.get("session_id") ||
//       searchParams.get("id") ||
//       "";

//     setIsEndingVideoCall(true);
//     try {
//       // 1. Stop recording and upload via /api/store-session-recording
//       try {
//         const { blob: recordedBlob, transcript: recordedTranscript } =
//           await getRecordingData();
//         const transcriptToUpload =
//           recordedTranscript ||
//           transcriptTextRef.current ||
//           finalTranscriptRef.current ||
//           "Session audio recording transcript.";

//         if (sessionId && recordedBlob && recordedBlob.size > 0) {
//           const uploadRes = await executeRecordingUpload(
//             recordedBlob,
//             transcriptToUpload
//           );
//           console.log("End Call -> store-session-recording response:", uploadRes);
//         } else {
//           console.warn("End Call -> skipping empty recording upload", {
//             sessionId,
//             size: recordedBlob?.size || 0,
//           });
//         }
//       } catch (uploadErr) {
//         console.error("End Call -> recording upload error:", uploadErr);
//       }

//       // 2. Call therapist-end-call & therapist-refresh-token
//       if (sessionId) {
//         const payload = { therapy_session_id: String(sessionId) };
//         const [endCallResult, refreshResult] = await Promise.allSettled([
//           requestApi({
//             endpoint: "therapist-end-call",
//             method: "POST",
//             data: payload,
//             isFormData: false,
//           }),
//           requestApi({
//             endpoint: "therapist-refresh-token",
//             method: "POST",
//             data: payload,
//             isFormData: false,
//           }),
//         ]);

//         console.log("End Call -> therapist-end-call result:", endCallResult);
//         console.log("End Call -> therapist-refresh-token result:", refreshResult);

//         suppressOnEndCallRedirectRef.current = true;
//         try {
//           const callDocRef = doc(db, "video_session_calls", String(sessionId));
//           await setDoc(
//             callDocRef,
//             { status: "ended", updatedAt: serverTimestamp() },
//             { merge: true }
//           );
//         } catch (firebaseErr) {
//           console.error("End Call -> Firebase status update error:", firebaseErr);
//         }
//       }

//       // Stop local Agora mic/camera tracks
//       try {
//         if (localMicrophoneTrack) {
//           localMicrophoneTrack.stop();
//           localMicrophoneTrack.close();
//         }
//         if (localCameraTrack) {
//           localCameraTrack.stop();
//           localCameraTrack.close();
//         }
//       } catch (trackError) {
//         console.warn("Error stopping local Agora tracks:", trackError);
//       }

//       // Mark call ended and enable Header's End Session button
//       setCallStatus("ended");
//       if (typeof window !== "undefined") {
//         (window as any).__onybaCallAlreadyEnded = true;
//         window.dispatchEvent(
//           new CustomEvent("therapistEndCallCompleted", {
//             detail: { ended: true },
//           })
//         );
//       }

//       // Exit browser fullscreen if active so Close Session modal is always visible
//       if (typeof document !== "undefined" && document.fullscreenElement) {
//         await document.exitFullscreen().catch(() => { });
//         setIsVideoZoomed(false);
//       }

//       // 3. Open "Are you sure you want to close the session?" modal
//       console.log("End Call -> opening Close Session modal");
//       setShowCloseSessionModal(true);
//     } catch (err: any) {
//       console.error("Error in End Call sequence:", err);
//       toast.error(err?.message || "Could not end call. Please try again.");
//     } finally {
//       setIsEndingVideoCall(false);
//     }
//   }, [
//     isEndingVideoCall,
//     isCallEndedView,
//     activeSessionId,
//     rawSessionId,
//     therapySessionId,
//     videoCallSession,
//     searchParams,
//     getRecordingData,
//     executeRecordingUpload,
//     localMicrophoneTrack,
//     localCameraTrack,
//   ]);

//   const handleCloseSessionYes = useCallback(async () => {
//     if (isClosingSessionYes) return;
//     const sessionId =
//       activeSessionId ||
//       rawSessionId ||
//       therapySessionId ||
//       videoCallSession.therapy_session_id ||
//       searchParams.get("therapy_session_id") ||
//       searchParams.get("session_id") ||
//       searchParams.get("id") ||
//       "";

//     if (!sessionId) {
//       toast.error("Could not end the session because its ID is missing.");
//       return;
//     }

//     setIsClosingSessionYes(true);
//     try {
//       try {
//         const callDocRef = doc(db, "video_session_calls", String(sessionId));
//         await setDoc(
//           callDocRef,
//           { status: "ended", updatedAt: serverTimestamp() },
//           { merge: true }
//         );
//       } catch (firebaseErr) {
//         console.error(
//           "Close Session Yes -> Firebase status update error:",
//           firebaseErr
//         );
//       }

//       const response = await requestApi({
//         endpoint: "session-end",
//         method: "POST",
//         data: { therapy_session_id: String(sessionId) },
//         isFormData: false,
//       });
//       if (
//         response?.success === false ||
//         response?.success === 0 ||
//         response?.success === "false" ||
//         response?.status === false ||
//         response?.status === 0 ||
//         response?.status === "0" ||
//         response?.status === "error" ||
//         response?.error
//       ) {
//         throw new Error(response?.message || "Failed to end the session.");
//       }

//       try {
//         sessionStorage.removeItem("start_session_data");
//         localStorage.removeItem(`call_joined_${sessionId}`);
//         window.dispatchEvent(
//           new CustomEvent("callJoinedUpdated", { detail: null })
//         );
//       } catch (storageError) {
//         console.warn("Could not clear ended session call data:", storageError);
//       }

//       skipBeforeUnloadRef.current = true;
//       suppressOnEndCallRedirectRef.current = true;
//       hasTriggeredEndRef.current = true;
//       setIsCallEnded(true);
//       setShowCloseSessionModal(false);

//       if (typeof window !== "undefined") {
//         window.location.replace("/dashboard");
//       } else {
//         router.replace("/dashboard");
//       }
//     } catch (err: any) {
//       console.error("Error calling session-end API:", err);
//       toast.error(
//         err?.response?.data?.message ||
//           err?.message ||
//           "Could not end the session. Please try again."
//       );
//     } finally {
//       setIsClosingSessionYes(false);
//     }
//   }, [
//     isClosingSessionYes,
//     activeSessionId,
//     rawSessionId,
//     therapySessionId,
//     videoCallSession,
//     searchParams,
//     router,
//   ]);

//   const handleCloseSessionNo = useCallback(() => {
//     setShowCloseSessionModal(false);
//     setIsCallEndedView(true);
//     if (typeof window !== "undefined") {
//       window.dispatchEvent(
//         new CustomEvent("sessionFormLocked", { detail: { locked: true } })
//       );
//     }
//   }, []);

//   // LocalStorage time monitor: 5 min warning toast & auto handleEndCall()
//   const warningShownRef = useRef<boolean>(false);
//   const endCallTriggeredRef = useRef<boolean>(false);

//   useEffect(() => {
//     if (!rawSessionId || typeof window === "undefined") return;

//     warningShownRef.current = false;
//     endCallTriggeredRef.current = false;

//     const getCallDataFromStorage = () => {
//       try {
//         const stored = localStorage.getItem(`call_joined_${rawSessionId}`);
//         if (stored) {
//           const parsed = JSON.parse(stored);
//           setJoinedCallData((prev: any) => prev || parsed);
//           return parsed;
//         }
//       } catch (e) { }
//       return null;
//     };

//     let currentCallData = getCallDataFromStorage();

//     const handleCallJoinedUpdate = (e: any) => {
//       if (e?.detail) {
//         currentCallData = e.detail;
//         setJoinedCallData(e.detail);
//       } else {
//         currentCallData = getCallDataFromStorage();
//       }
//     };

//     window.addEventListener("callJoinedUpdated", handleCallJoinedUpdate);

//     const checkSessionTimer = () => {
//       if (!currentCallData) {
//         currentCallData = getCallDataFromStorage();
//       }
//       if (!currentCallData?.started_at) return;

//       const startTimeMs = new Date(currentCallData.started_at).getTime();
//       if (isNaN(startTimeMs) || startTimeMs <= 0) return;

//       const maxDurationSec =
//         Number(
//           currentCallData?.patient?.ai_chat_duration ||
//           currentCallData?.ai_chat_duration ||
//           currentCallData?.duration ||
//           1800
//         ) || 1800;

//       const warningThresholdSec = Math.max(0, maxDurationSec - 300);
//       const elapsedSec = Math.floor((Date.now() - startTimeMs) / 1000);

//       if (
//         !warningShownRef.current &&
//         elapsedSec >= warningThresholdSec &&
//         elapsedSec < maxDurationSec
//       ) {
//         warningShownRef.current = true;
//         toast("Call will end in 5 minutes", {
//           icon: "⏳",
//           duration: 5000,
//         });
//       }

//       if (!endCallTriggeredRef.current && elapsedSec >= maxDurationSec) {
//         endCallTriggeredRef.current = true;
//         clearInterval(intervalId);
//         if (
//           mediaRecorderRef.current &&
//           mediaRecorderRef.current.state === "recording"
//         ) {
//           try {
//             mediaRecorderRef.current.stop();
//           } catch (e) { }
//         }
//         handleEndCall();
//       }
//     };

//     const intervalId = window.setInterval(checkSessionTimer, 1000);
//     checkSessionTimer();

//     return () => {
//       clearInterval(intervalId);
//       window.removeEventListener("callJoinedUpdated", handleCallJoinedUpdate);
//     };
//   }, [rawSessionId, handleEndCall]);

//   // Toggle Controls
//   const toggleMic = async () => {
//     const nextState = !micActive;
//     if (localMicrophoneTrack) {
//       try {
//         await localMicrophoneTrack.setEnabled(nextState);
//       } catch (err) {
//         console.error("Error toggling mic track:", err);
//       }
//     }
//     setMicActive(nextState);
//   };

//   const toggleCamera = async () => {
//     if (!hasCameraDevice) {
//       toast.error("No camera device detected on your system.");
//       return;
//     }
//     const nextState = !cameraActive;
//     if (localCameraTrack) {
//       try {
//         await localCameraTrack.setEnabled(nextState);
//       } catch (err) {
//         console.error("Error toggling camera track:", err);
//       }
//     }
//     setCameraActive(nextState);
//   };

//   return (
//     <main className="gl-content-body ps-session-conference-main">
//       <style>{`
//         .ps-session-conference-main {
//           min-height: calc(100vh - 79px);
//           overflow-y: auto !important;
//           padding: 20px 30px;
//         }
//         .ps-session-page-grid {
//           display: grid;
//           grid-template-columns: 1.4fr 1fr;
//           gap: 20px;
//           max-width: 1400px;
//           margin: 0 auto;
//           height: calc(100vh - 120px) !important;
//           min-height: 520px;
//           overflow: visible !important;
//         }
//         body.video-zoomed-active {
//           overflow: hidden !important;
//         }
//         body.video-zoomed-active .gl-sidebar,
//         body.video-zoomed-active .gl-header,
//         body.video-zoomed-active .ps-session-right-sidebar {
//           display: none !important;
//         }
//         body.video-zoomed-active .gl-dashboard-layout {
//           padding: 0 !important;
//           margin: 0 !important;
//           background: #000000 !important;
//         }
//         body.video-zoomed-active .gl-main-content-wrapper {
//           width: 100vw !important;
//           max-width: 100vw !important;
//           margin: 0 !important;
//           padding: 0 !important;
//           background: #000000 !important;
//         }
//         body.video-zoomed-active .ps-session-conference-main {
//           padding: 0 !important;
//           margin: 0 !important;
//           width: 100vw !important;
//           height: 100vh !important;
//           min-height: 100vh !important;
//           max-height: 100vh !important;
//           overflow: hidden !important;
//           background: #000000 !important;
//         }
//         body.video-zoomed-active .ps-session-page-grid {
//           display: block !important;
//           width: 100vw !important;
//           height: 100vh !important;
//           max-width: 100vw !important;
//           max-height: 100vh !important;
//           margin: 0 !important;
//           padding: 0 !important;
//           overflow: hidden !important;
//         }
//         .ps-session-video-panel {
//           display: flex !important;
//           flex-direction: column !important;
//           background-color: #000000;
//           border-radius: 28px;
//           overflow: hidden !important;
//           height: 100% !important;
//           min-height: 480px;
//           position: relative;
//           transition: border-radius 0.2s ease;
//         }
//         .ps-session-video-panel.is-fullscreen {
//           position: fixed !important;
//           top: 0 !important;
//           left: 0 !important;
//           right: 0 !important;
//           bottom: 0 !important;
//           width: 100vw !important;
//           height: 100vh !important;
//           max-width: 100vw !important;
//           max-height: 100vh !important;
//           border-radius: 0 !important;
//           z-index: 9999999 !important;
//           margin: 0 !important;
//           background-color: #000000 !important;
//         }
//         .ps-session-video-panel:fullscreen,
//         .ps-session-video-panel:-webkit-full-screen {
//           width: 100vw !important;
//           height: 100vh !important;
//           border-radius: 0 !important;
//           background-color: #000000 !important;
//         }
//         .ps-session-zoom-top-btn {
//           position: absolute;
//           top: 16px;
//           right: 16px;
//           z-index: 20;
//           display: flex;
//           align-items: center;
//           gap: 6px;
//           background-color: rgba(0, 0, 0, 0.6);
//           color: #ffffff;
//           border: 1px solid rgba(255, 255, 255, 0.25);
//           border-radius: 20px;
//           padding: 6px 14px;
//           font-size: 13px;
//           font-weight: 500;
//           cursor: pointer;
//           backdrop-filter: blur(6px);
//           transition: all 0.2s ease;
//         }
//         .ps-session-zoom-top-btn:hover {
//           background-color: rgba(0, 0, 0, 0.85);
//           border-color: rgba(255, 255, 255, 0.45);
//           transform: scale(1.03);
//         }
//         .ps-session-video-viewport {
//           flex: 1 1 0 !important;
//           min-height: 0 !important;
//           background-color: #e5c5b5;
//           position: relative;
//           display: flex;
//           align-items: center;
//           justify-content: center;
//           overflow: hidden;
//         }
//         .ps-session-video-controls-dock {
//           flex-shrink: 0 !important;
//           background-color: #000000;
//           padding: 14px 24px !important;
//           display: flex;
//           justify-content: center;
//           align-items: center;
//           gap: 28px;
//           position: relative;
//           z-index: 15;
//         }
//         .ps-session-right-sidebar {
//           display: flex;
//           flex-direction: column;
//           gap: 20px;
//           height: 100% !important;
//           max-height: calc(100vh - 120px) !important;
//           overflow-y: auto !important;
//           padding-right: 8px;
//         }
//         @media (max-width: 1024px) {
//           .ps-session-page-grid {
//             grid-template-columns: 1fr !important;
//             height: auto !important;
//             min-height: auto !important;
//             overflow: visible !important;
//           }
//           .ps-session-video-panel {
//             height: 60vh !important;
//             min-height: 400px !important;
//             max-height: 580px !important;
//             margin-bottom: 20px;
//           }
//           .ps-session-right-sidebar {
//             height: auto !important;
//             max-height: none !important;
//             overflow-y: visible !important;
//           }
//         }
//       `}</style>
//       <div className="ps-session-page-grid">
//         <div
//           ref={videoPanelRef}
//           className={`ps-session-video-panel${isVideoZoomed ? " is-fullscreen" : ""
//             }`}
//         >
//           {/* Main Video Viewport */}
//           <div className="ps-session-video-viewport">
//             {isCallEndedView ? (
//               <div
//                 style={{
//                   display: "flex",
//                   flexDirection: "column",
//                   alignItems: "center",
//                   justifyContent: "center",
//                   gap: "14px",
//                   height: "100%",
//                   width: "100%",
//                   color: "#ffffff",
//                   textAlign: "center",
//                   padding: "24px",
//                 }}
//               >
//                 <div
//                   style={{
//                     width: "76px",
//                     height: "76px",
//                     borderRadius: "50%",
//                     backgroundColor: "rgba(255, 77, 79, 0.18)",
//                     border: "2px solid rgba(255, 77, 79, 0.55)",
//                     display: "flex",
//                     alignItems: "center",
//                     justifyContent: "center",
//                   }}
//                 >
//                   <img
//                     src="/images/call-cut.svg"
//                     alt="Call Ended"
//                     style={{ width: "36px", height: "36px" }}
//                   />
//                 </div>
//                 <h4 style={{ margin: 0, fontSize: "22px", fontWeight: 600 }}>
//                   Call Ended
//                 </h4>
//                 <p
//                   style={{
//                     margin: 0,
//                     fontSize: "14px",
//                     color: "rgba(255, 255, 255, 0.78)",
//                     maxWidth: "320px",
//                   }}
//                 >
//                   The video call has ended. Click &ldquo;End Session&rdquo; in
//                   the header to close this session.
//                 </p>
//               </div>
//             ) : primaryRemoteUser ? (
//               <RemoteUser
//                 user={primaryRemoteUser}
//                 playAudio={true}
//                 playVideo={true}
//                 style={{ width: "100%", height: "100%", objectFit: "cover" }}
//               />
//             ) : (
//               <div
//                 style={{
//                   display: "flex",
//                   flexDirection: "column",
//                   alignItems: "center",
//                   justifyContent: "center",
//                   gap: "14px",
//                   height: "100%",
//                   width: "100%",
//                   color: "#fff",
//                   textAlign: "center",
//                 }}
//               >
//                 {typeof patientImgUrl === "string" &&
//                   patientImgUrl
//                     .replace(/\\\//g, "/")
//                     .trim()
//                     .startsWith("https://onyba.tgastaging.com/") ? (
//                   <img
//                     src={patientImgUrl.replace(/\\\//g, "/").trim()}
//                     alt={
//                       patientDisplayName || dynamicPatientName || "Participant"
//                     }
//                     onError={() => setPatientImgUrl("")}
//                     style={{
//                       width: "84px",
//                       height: "84px",
//                       borderRadius: "50%",
//                       objectFit: "cover",
//                       border: "2px solid rgba(255, 255, 255, 0.3)",
//                     }}
//                   />
//                 ) : (
//                   <div
//                     style={{
//                       width: "84px",
//                       height: "84px",
//                       borderRadius: "50%",
//                       backgroundColor: "rgba(255, 255, 255, 0.15)",
//                       border: "2px solid rgba(255, 255, 255, 0.3)",
//                       display: "flex",
//                       alignItems: "center",
//                       justifyContent: "center",
//                       fontSize: "28px",
//                       fontWeight: 600,
//                       color: "#ffffff",
//                     }}
//                   >
//                     {(patientDisplayName || dynamicPatientName || "P")
//                       .trim()
//                       .charAt(0)
//                       .toUpperCase()}
//                   </div>
//                 )}

//                 <p
//                   style={{
//                     fontSize: "16px",
//                     color: "#ffffff",
//                     fontWeight: 500,
//                     margin: 0,
//                   }}
//                 >
//                   Waiting for{" "}
//                   {patientDisplayName || dynamicPatientName || "participant"} to
//                   join...
//                 </p>
//               </div>
//             )}

//             {/* Remote User Top Left Olive Badge */}
//             <div
//               className="ps-session-overlay-badge-top"
//               style={{
//                 position: "absolute",
//                 top: "16px",
//                 left: "16px",
//                 backgroundColor: "rgba(105, 114, 76, 0.88)",
//                 backdropFilter: "blur(4px)",
//                 padding: "6px 14px",
//                 borderRadius: "20px",
//                 color: "#ffffff",
//                 fontSize: "12px",
//                 fontWeight: 500,
//                 display: "flex",
//                 alignItems: "center",
//                 gap: "8px",
//                 zIndex: 10,
//               }}
//             >
//               <svg
//                 width="13"
//                 height="13"
//                 viewBox="0 0 24 24"
//                 fill="none"
//                 stroke="#ffffff"
//                 strokeWidth="2"
//                 strokeLinecap="round"
//                 strokeLinejoin="round"
//                 style={{ display: "block" }}
//               >
//                 <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
//                 <path d="M19 10v1a7 7 0 0 1-14 0v-1" />
//                 <line x1="12" y1="19" x2="12" y2="22" />
//               </svg>
//               <span>{patientDisplayName || dynamicPatientName}</span>
//               <span
//                 style={{
//                   display: "inline-flex",
//                   alignItems: "flex-end",
//                   gap: "2px",
//                   height: "12px",
//                   marginLeft: "2px",
//                 }}
//               >
//                 <span
//                   style={{
//                     width: "2px",
//                     height: "4px",
//                     backgroundColor: "#52c41a",
//                     borderRadius: "1px",
//                   }}
//                 />
//                 <span
//                   style={{
//                     width: "2px",
//                     height: "7px",
//                     backgroundColor: "#52c41a",
//                     borderRadius: "1px",
//                   }}
//                 />
//                 <span
//                   style={{
//                     width: "2px",
//                     height: "10px",
//                     backgroundColor: "#52c41a",
//                     borderRadius: "1px",
//                   }}
//                 />
//                 <span
//                   style={{
//                     width: "2px",
//                     height: "12px",
//                     backgroundColor: "#52c41a",
//                     borderRadius: "1px",
//                   }}
//                 />
//               </span>
//             </div>

//             {/* Left Side Vertical Volume Slider Capsule */}
//             <div
//               className="ps-session-volume-slider-container"
//               style={{
//                 position: "absolute",
//                 left: "20px",
//                 top: "110px",
//                 backgroundColor: "rgba(110, 78, 91, 0.88)",
//                 borderRadius: "24px",
//                 padding: "16px 8px",
//                 display: "flex",
//                 flexDirection: "column",
//                 alignItems: "center",
//                 gap: "12px",
//                 width: "36px",
//                 backdropFilter: "blur(4px)",
//                 zIndex: 10,
//               }}
//             >
//               <div
//                 className="ps-session-volume-track"
//                 style={{
//                   width: "4px",
//                   height: "120px",
//                   backgroundColor: "rgba(255, 255, 255, 0.3)",
//                   borderRadius: "2px",
//                   position: "relative",
//                 }}
//               >
//                 <div
//                   className="ps-session-volume-fill"
//                   style={{
//                     width: "100%",
//                     height: "65%",
//                     backgroundColor: "#ffffff",
//                     borderRadius: "2px",
//                     position: "absolute",
//                     bottom: 0,
//                   }}
//                 />
//                 <div
//                   className="ps-session-volume-handle"
//                   style={{
//                     width: "10px",
//                     height: "10px",
//                     backgroundColor: "#ffffff",
//                     borderRadius: "50%",
//                     position: "absolute",
//                     bottom: "65%",
//                     left: "-3px",
//                   }}
//                 />
//               </div>
//               <svg
//                 className="ps-session-volume-icon"
//                 fill="none"
//                 stroke="#ffffff"
//                 strokeWidth="2"
//                 viewBox="0 0 24 24"
//                 style={{ width: "16px", height: "16px" }}
//               >
//                 <path
//                   strokeLinecap="round"
//                   strokeLinejoin="round"
//                   d="M15.536 8.464a5 5 0 010 7.072M18.364 5.636a9 9 0 010 12.728M12 18.75V5.25L7.75 9.5H4.5v5h3.25L12 18.75z"
//                 />
//               </svg>
//             </div>

//             {/* Local Stream PIP Box */}
//             <div
//               className="ps-session-pip-doctor-box"
//               style={{
//                 position: "absolute",
//                 bottom: "16px",
//                 right: "16px",
//                 width: "230px",
//                 height: "135px",
//                 borderRadius: "16px",
//                 overflow: "hidden",
//                 border: "2.5px solid #ffffff",
//                 boxShadow: "0 8px 24px rgba(0, 0, 0, 0.25)",
//                 zIndex: 10,
//               }}
//             >
//               <LocalUser
//                 audioTrack={localMicrophoneTrack}
//                 videoTrack={
//                   hasCameraDevice && cameraActive ? localCameraTrack : undefined
//                 }
//                 cameraOn={
//                   hasCameraDevice && cameraActive && Boolean(localCameraTrack)
//                 }
//                 micOn={micActive}
//                 playAudio={false}
//                 cover={doctorProfileImgUrl || "/images/dash-user-icon.svg"}
//                 style={{
//                   width: "100%",
//                   height: "100%",
//                   objectFit: "cover",
//                   display: "block",
//                 }}
//               />

//               {/* Name Pill Badge inside PIP (Bottom Left) */}
//               <div
//                 className="ps-session-pip-label"
//                 style={{
//                   position: "absolute",
//                   bottom: "10px",
//                   left: "10px",
//                   display: "flex",
//                   alignItems: "center",
//                   gap: "8px",
//                   backgroundColor: "rgba(105, 114, 76, 0.88)",
//                   backdropFilter: "blur(4px)",
//                   padding: "6px 12px",
//                   borderRadius: "20px",
//                   color: "#ffffff",
//                   zIndex: 12,
//                   boxShadow: "0 2px 6px rgba(0, 0, 0, 0.15)",
//                 }}
//               >
//                 <svg
//                   width="13"
//                   height="13"
//                   viewBox="0 0 24 24"
//                   fill="none"
//                   stroke="#ffffff"
//                   strokeWidth="2"
//                   strokeLinecap="round"
//                   strokeLinejoin="round"
//                   style={{ display: "block" }}
//                 >
//                   <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
//                   <path d="M19 10v1a7 7 0 0 1-14 0v-1" />
//                   <line x1="12" y1="19" x2="12" y2="22" />
//                 </svg>

//                 <span
//                   style={{
//                     color: "#ffffff",
//                     fontSize: "12px",
//                     fontWeight: 500,
//                     lineHeight: 1,
//                     whiteSpace: "nowrap",
//                   }}
//                 >
//                   You ({doctorFullName})
//                 </span>

//                 <span
//                   style={{
//                     display: "inline-flex",
//                     alignItems: "flex-end",
//                     gap: "2px",
//                     height: "12px",
//                     marginLeft: "2px",
//                   }}
//                 >
//                   <span
//                     style={{
//                       width: "2px",
//                       height: "4px",
//                       backgroundColor: "#52c41a",
//                       borderRadius: "1px",
//                     }}
//                   />
//                   <span
//                     style={{
//                       width: "2px",
//                       height: "7px",
//                       backgroundColor: "#52c41a",
//                       borderRadius: "1px",
//                     }}
//                   />
//                   <span
//                     style={{
//                       width: "2px",
//                       height: "10px",
//                       backgroundColor: "#52c41a",
//                       borderRadius: "1px",
//                     }}
//                   />
//                   <span
//                     style={{
//                       width: "2px",
//                       height: "12px",
//                       backgroundColor: "#52c41a",
//                       borderRadius: "1px",
//                     }}
//                   />
//                 </span>
//               </div>
//             </div>
//           </div>

//           {/* Action Control Dock */}
//           {!isCallEndedView && (
//             <div className="ps-session-video-controls-dock">
//               <button className="ps-session-dock-btn" onClick={toggleMic}>
//                 <div
//                   className="ps-session-dock-icon-circle"
//                   style={{
//                     backgroundColor: !micActive ? "#ff4d4f" : undefined,
//                     color: !micActive ? "#fff" : undefined,
//                   }}
//                 >
//                   <svg
//                     viewBox="0 0 24 24"
//                     fill="none"
//                     stroke="currentColor"
//                     strokeWidth="2"
//                   >
//                     {micActive ? (
//                       <>
//                         <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
//                         <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 19v4M8 23h8" />
//                       </>
//                     ) : (
//                       <>
//                         <line x1="1" y1="1" x2="23" y2="23"></line>
//                         <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
//                       </>
//                     )}
//                   </svg>
//                 </div>
//                 {micActive ? "Mute" : "Unmute"}
//               </button>

//               <button className="ps-session-dock-btn" onClick={toggleCamera}>
//                 <div
//                   className="ps-session-dock-icon-circle"
//                   style={{
//                     backgroundColor: !cameraActive ? "#ff4d4f" : undefined,
//                     color: !cameraActive ? "#fff" : undefined,
//                   }}
//                 >
//                   <svg
//                     viewBox="0 0 24 24"
//                     fill="none"
//                     stroke="currentColor"
//                     strokeWidth="2"
//                   >
//                     <path d="M23 7a2 2 0 0 0-2.45-1.45L16 7V5a2 2 0 0 0-2-2H2a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2l4.55 1.45A2 2 0 0 0 23 17V7z" />
//                   </svg>
//                 </div>
//                 {cameraActive ? "Camera Off" : "Camera On"}
//               </button>

//               <button
//                 type="button"
//                 className="ps-session-dock-btn"
//                 onClick={toggleZoomScreen}
//                 title={
//                   isVideoZoomed ? "Small Screen (Exit Zoom)" : "Zoom Full Screen"
//                 }
//               >
//                 <div
//                   className="ps-session-dock-icon-circle"
//                   style={{
//                     backgroundColor: isVideoZoomed ? "#603741" : undefined,
//                     color: isVideoZoomed ? "#fff" : undefined,
//                   }}
//                 >
//                   {isVideoZoomed ? (
//                     <svg
//                       viewBox="0 0 24 24"
//                       fill="none"
//                       stroke="currentColor"
//                       strokeWidth="2"
//                       strokeLinecap="round"
//                       strokeLinejoin="round"
//                       style={{ width: "20px", height: "20px" }}
//                     >
//                       <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
//                     </svg>
//                   ) : (
//                     <svg
//                       viewBox="0 0 24 24"
//                       fill="none"
//                       stroke="currentColor"
//                       strokeWidth="2"
//                       strokeLinecap="round"
//                       strokeLinejoin="round"
//                       style={{ width: "20px", height: "20px" }}
//                     >
//                       <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
//                     </svg>
//                   )}
//                 </div>
//                 {isVideoZoomed ? "Small Screen" : "Zoom Screen"}
//               </button>

//               <button
//                 type="button"
//                 className="ps-session-dock-btn ps-session-dock-btn-end"
//                 onClick={handleVideoEndCallClick}
//                 disabled={isEndingVideoCall}
//                 style={
//                   isEndingVideoCall
//                     ? { opacity: 0.6, cursor: "not-allowed" }
//                     : undefined
//                 }
//               >
//                 <div className="ps-session-dock-icon-circle">
//                   <img src="/images/endCallicon.png" alt="endCallicon" />
//                 </div>
//                 {isEndingVideoCall ? "Ending..." : "End Call"}
//               </button>
//             </div>
//           )}
//         </div>

//         {/* Sidebar Cards */}
//         <div
//           ref={rightSidebarRef}
//           className="ps-session-right-sidebar"
//           aria-disabled={isCallEndedView}
//           style={
//             isCallEndedView
//               ? {
//                 pointerEvents: "none",
//                 opacity: 0.5,
//                 userSelect: "none",
//               }
//               : undefined
//           }
//         >
//           {/* Notes Card */}
//           <div className="ps-session-module-card">
//             <div className="ps-session-card-head">
//               <h3 className="ps-session-card-title">
//                 <svg
//                   className="ps-session-head-icon-plum"
//                   viewBox="0 0 24 24"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                 >
//                   <path d="M12 11c1.657 0 3-1.343 3-3S13.657 5 12 5 9 6.343 9 8s1.343 3 3 3Z" />
//                   <path d="M12 14c-4.418 0-8 2.239-8 5v2h16v-2c0-2.761-3.582-5-8-5Z" />
//                 </svg>
//                 Private Notes{" "}
//                 <span className="ps-session-title-aside">(Only you)</span>
//               </h3>
//               <button
//                 type="button"
//                 className="ps-session-btn-clear"
//                 onClick={clearPrivateNotes}
//               >
//                 Clear
//               </button>
//             </div>

//             <div
//               ref={privateNotesEditorRef}
//               className="ps-session-notes-textarea"
//               contentEditable={true}
//               suppressContentEditableWarning={true}
//               data-placeholder="Write your private observation during the session..."
//               onInput={(e) => setPrivateNotesText(e.currentTarget.innerHTML)}
//               style={{
//                 minHeight: "120px",
//                 maxHeight: isNotesExpanded ? "400px" : "180px",
//                 overflowY: "auto",
//                 outline: "none",
//                 padding: "10px",
//                 backgroundColor: "#ffffff",
//                 border: "1px solid #e2e8f0",
//                 borderRadius: "8px 8px 0 0",
//               }}
//             />

//             <div
//               className="ps-session-notes-toolbar"
//               style={{
//                 display: "flex",
//                 alignItems: "center",
//                 justifyContent: "space-between",
//                 padding: "6px 12px",
//                 backgroundColor: "#f8fafc",
//                 border: "1px solid #e2e8f0",
//                 borderTop: "none",
//                 borderRadius: "0 0 8px 8px",
//                 gap: "8px",
//                 flexWrap: "wrap",
//               }}
//             >
//               <div
//                 className="ps-session-toolbar-left-items"
//                 style={{
//                   display: "flex",
//                   alignItems: "center",
//                   gap: "10px",
//                   flexWrap: "wrap",
//                 }}
//               >
//                 <span
//                   style={{
//                     cursor: "pointer",
//                     position: "relative",
//                     fontSize: "13px",
//                   }}
//                 >
//                   14 ▾
//                   <select
//                     style={{
//                       position: "absolute",
//                       opacity: 0,
//                       top: 0,
//                       left: 0,
//                       width: "100%",
//                       height: "100%",
//                       cursor: "pointer",
//                     }}
//                     onChange={(e) =>
//                       execNotesCommand("fontSize", e.target.value)
//                     }
//                     defaultValue="3"
//                   >
//                     <option value="1">10</option>
//                     <option value="2">12</option>
//                     <option value="3">14</option>
//                     <option value="4">18</option>
//                     <option value="5">24</option>
//                     <option value="6">32</option>
//                   </select>
//                 </span>

//                 <span
//                   style={{
//                     cursor: "pointer",
//                     position: "relative",
//                     fontSize: "14px",
//                   }}
//                 >
//                   ⚫
//                   <input
//                     type="color"
//                     style={{
//                       position: "absolute",
//                       opacity: 0,
//                       top: 0,
//                       left: 0,
//                       width: "100%",
//                       height: "100%",
//                       cursor: "pointer",
//                     }}
//                     onChange={(e) =>
//                       execNotesCommand("foreColor", e.target.value)
//                     }
//                   />
//                 </span>

//                 <strong
//                   style={{
//                     cursor: "pointer",
//                     padding: "2px 6px",
//                     userSelect: "none",
//                   }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("bold");
//                   }}
//                 >
//                   B
//                 </strong>

//                 <em
//                   style={{
//                     cursor: "pointer",
//                     padding: "2px 6px",
//                     userSelect: "none",
//                   }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("italic");
//                   }}
//                 >
//                   I
//                 </em>

//                 <span
//                   style={{
//                     textDecoration: "underline",
//                     cursor: "pointer",
//                     padding: "2px 6px",
//                     userSelect: "none",
//                   }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("underline");
//                   }}
//                 >
//                   U
//                 </span>

//                 <span
//                   style={{
//                     textDecoration: "line-through",
//                     cursor: "pointer",
//                     padding: "2px 6px",
//                     userSelect: "none",
//                   }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("strikeThrough");
//                   }}
//                 >
//                   S
//                 </span>

//                 <svg
//                   width="14"
//                   height="14"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                   viewBox="0 0 24 24"
//                   style={{ cursor: "pointer" }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("justifyLeft");
//                   }}
//                 >
//                   <path d="M4 6h16M4 12h10M4 18h16" />
//                 </svg>

//                 <svg
//                   width="14"
//                   height="14"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                   viewBox="0 0 24 24"
//                   style={{ cursor: "pointer" }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("justifyCenter");
//                   }}
//                 >
//                   <path d="M4 6h16M4 12h16M4 18h16" />
//                 </svg>

//                 <svg
//                   width="14"
//                   height="14"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                   viewBox="0 0 24 24"
//                   style={{ cursor: "pointer" }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("justifyRight");
//                   }}
//                 >
//                   <path d="M4 6h16M10 12h10M4 18h16" />
//                 </svg>

//                 <svg
//                   width="14"
//                   height="14"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                   viewBox="0 0 24 24"
//                   style={{ cursor: "pointer" }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("insertUnorderedList");
//                   }}
//                 >
//                   <line x1="8" y1="6" x2="21" y2="6"></line>
//                   <line x1="8" y1="12" x2="21" y2="12"></line>
//                   <line x1="8" y1="18" x2="21" y2="18"></line>
//                   <line x1="3" y1="6" x2="3.01" y2="6"></line>
//                   <line x1="3" y1="12" x2="3.01" y2="12"></line>
//                   <line x1="3" y1="18" x2="3.01" y2="18"></line>
//                 </svg>

//                 <svg
//                   width="14"
//                   height="14"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                   viewBox="0 0 24 24"
//                   style={{ cursor: "pointer" }}
//                   onMouseDown={(e) => {
//                     e.preventDefault();
//                     execNotesCommand("insertOrderedList");
//                   }}
//                 >
//                   <line x1="10" y1="6" x2="21" y2="6"></line>
//                   <line x1="10" y1="12" x2="21" y2="12"></line>
//                   <line x1="10" y1="18" x2="21" y2="18"></line>
//                   <path d="M4 6h1v4"></path>
//                   <path d="M4 10h2"></path>
//                   <path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"></path>
//                 </svg>
//               </div>

//               <svg
//                 width="14"
//                 height="14"
//                 fill="none"
//                 stroke="currentColor"
//                 strokeWidth="2"
//                 viewBox="0 0 24 24"
//                 style={{ cursor: "pointer" }}
//                 onClick={() => setIsNotesExpanded(!isNotesExpanded)}
//               >
//                 <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
//               </svg>
//             </div>

//             <button
//               type="button"
//               className="ps-session-btn-save-note"
//               onClick={handleSavePrivateNotes}
//               disabled={isSubmittingPrivateNotes}
//               style={{ marginTop: "12px" }}
//             >
//               {isSubmittingPrivateNotes ? "Saving..." : "Save Notes"}
//             </button>
//           </div>

//           {/* Live Chat Card */}
//           <div className="ps-session-module-card">
//             <div className="ps-session-card-head">
//               <h3 className="ps-session-card-title">
//                 <svg
//                   className="ps-session-head-icon-plum"
//                   viewBox="0 0 24 24"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                 >
//                   <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
//                 </svg>
//                 Live Chat
//               </h3>
//             </div>
//             <div className="ps-session-chat-timeline" ref={chatTimelineRef}>
//               <div className="ps-session-chat-day-label">Today</div>
//               {chatMessages.length === 0 ? (
//                 <p
//                   style={{
//                     textAlign: "center",
//                     fontSize: "12px",
//                     color: "#a3a3a3",
//                     marginTop: "12px",
//                   }}
//                 >
//                   No messages yet. Send a message to start chatting.
//                 </p>
//               ) : (
//                 chatMessages.map((msg, index) => {
//                   const msgText = msg.text || msg.message || "";
//                   const isDoctorMsg =
//                     msg.sender_type === "therapist" ||
//                     msg.sender_type === "doctor" ||
//                     msg.sender === doctorFullName ||
//                     String(msg.sender_id) === String(parsedUser?.user?.id) ||
//                     (typeof msg.senderId === "string" &&
//                       (msg.senderId.startsWith("therapist") ||
//                         msg.senderId.startsWith("doctor") ||
//                         msg.senderId === String(parsedUser?.user?.id)));

//                   const rawFileUrl =
//                     msg.fileUrl ||
//                     (msg as any).file_url ||
//                     (msg as any).url ||
//                     "";
//                   const rawFileName =
//                     msg.fileName ||
//                     (msg as any).file_name ||
//                     (msg as any).name ||
//                     "";
//                   const rawFileType = (
//                     msg.fileType ||
//                     (msg as any).file_type ||
//                     ""
//                   ).toLowerCase();

//                   const isRawImageUrl =
//                     !rawFileUrl &&
//                     typeof msgText === "string" &&
//                     /^https?:\/\/.+\.(jpg|jpeg|png|gif|webp|svg|bmp)(\?.*)?$/i.test(
//                       msgText.trim()
//                     );

//                   const effectiveFileUrl =
//                     rawFileUrl || (isRawImageUrl ? msgText.trim() : "");
//                   const effectiveFileName =
//                     rawFileName ||
//                     (effectiveFileUrl
//                       ? effectiveFileUrl.split("/").pop()?.split("?")[0]
//                       : "");

//                   const isImg =
//                     Boolean(effectiveFileUrl) &&
//                     (rawFileType === "image" ||
//                       rawFileType.startsWith("image/") ||
//                       /\.(jpg|jpeg|png|gif|webp|svg|bmp|heic)(\?.*)?$/i.test(
//                         (effectiveFileName || effectiveFileUrl).toLowerCase()
//                       ));

//                   const displayText =
//                     effectiveFileUrl &&
//                       msgText.trim() === effectiveFileUrl.trim()
//                       ? ""
//                       : msgText;

//                   return (
//                     <div
//                       key={msg.id || index}
//                       className={`ps-session-chat-msg-bubble-line ${isDoctorMsg ? "ps-session-msg-row-user" : ""
//                         }`}
//                     >
//                       <div className="ps-session-chat-sender-avatar">
//                         <img
//                           src={
//                             isDoctorMsg
//                               ? therapistImgUrl || doctorProfileImgUrl
//                               : patientImgUrl ||
//                               "/images/header-user-right-profile.svg"
//                           }
//                           alt="Avatar"
//                           style={{
//                             width: "25px",
//                             height: "25px",
//                             borderRadius: "50%",
//                             objectFit: "cover",
//                             overflow: "hidden",
//                           }}
//                         />
//                       </div>
//                       <div className="ps-session-msg-wrapper-inner">
//                         <div
//                           className="ps-session-msg-text-bubble"
//                           style={
//                             isImg && !displayText
//                               ? {
//                                 padding: "4px",
//                                 backgroundColor: "transparent",
//                               }
//                               : undefined
//                           }
//                         >
//                           {effectiveFileUrl && isImg && (
//                             <a
//                               href={effectiveFileUrl}
//                               target="_blank"
//                               rel="noopener noreferrer"
//                               style={{
//                                 display: "block",
//                                 textDecoration: "none",
//                               }}
//                             >
//                               <img
//                                 src={effectiveFileUrl}
//                                 alt={effectiveFileName || "Image"}
//                                 style={{
//                                   maxWidth: "100%",
//                                   maxHeight: "220px",
//                                   borderRadius: "10px",
//                                   objectFit: "cover",
//                                   display: "block",
//                                   cursor: "pointer",
//                                   marginBottom: displayText ? "6px" : "0",
//                                 }}
//                                 loading="lazy"
//                               />
//                             </a>
//                           )}

//                           {effectiveFileUrl && !isImg && (
//                             <a
//                               href={effectiveFileUrl}
//                               target="_blank"
//                               rel="noopener noreferrer"
//                               style={{
//                                 display: "flex",
//                                 alignItems: "center",
//                                 gap: "8px",
//                                 padding: "6px 10px",
//                                 borderRadius: "8px",
//                                 backgroundColor: isDoctorMsg
//                                   ? "rgba(255, 255, 255, 0.18)"
//                                   : "rgba(0, 0, 0, 0.05)",
//                                 color: "inherit",
//                                 textDecoration: "none",
//                                 marginBottom: displayText ? "6px" : "0",
//                               }}
//                             >
//                               <svg
//                                 width="20"
//                                 height="20"
//                                 viewBox="0 0 24 24"
//                                 fill="none"
//                                 stroke="currentColor"
//                                 strokeWidth="2"
//                                 strokeLinecap="round"
//                                 strokeLinejoin="round"
//                                 style={{ flexShrink: 0 }}
//                               >
//                                 <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
//                                 <polyline points="14 2 14 8 20 8" />
//                                 <line x1="16" y1="13" x2="8" y2="13" />
//                                 <line x1="16" y1="17" x2="8" y2="17" />
//                               </svg>
//                               <span
//                                 style={{
//                                   fontSize: "12px",
//                                   fontWeight: 500,
//                                   wordBreak: "break-all",
//                                   flexGrow: 1,
//                                 }}
//                               >
//                                 {effectiveFileName || "View File"}
//                               </span>
//                               <svg
//                                 width="14"
//                                 height="14"
//                                 viewBox="0 0 24 24"
//                                 fill="none"
//                                 stroke="currentColor"
//                                 strokeWidth="2"
//                                 strokeLinecap="round"
//                                 strokeLinejoin="round"
//                                 style={{ flexShrink: 0 }}
//                               >
//                                 <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
//                                 <polyline points="15 3 21 3 21 9" />
//                                 <line x1="10" y1="14" x2="21" y2="3" />
//                               </svg>
//                             </a>
//                           )}

//                           {displayText
//                             ? displayText
//                             : !effectiveFileUrl
//                               ? msgText
//                               : null}
//                         </div>
//                         <span
//                           className="ps-session-chat-time-text"
//                           style={{ textAlign: isDoctorMsg ? "right" : "left" }}
//                         >
//                           {formatChatTime(msg)}
//                           {isDoctorMsg && (
//                             <svg
//                               width="14"
//                               height="14"
//                               viewBox="0 0 24 24"
//                               fill="none"
//                               stroke={msg.seen ? "#1890ff" : "#52c41a"}
//                               strokeWidth="2.5"
//                               strokeLinecap="round"
//                               strokeLinejoin="round"
//                               style={{
//                                 display: "inline-block",
//                                 verticalAlign: "middle",
//                                 marginLeft: "4px",
//                               }}
//                             >
//                               <path d="M18 6L7 17l-5-5" />
//                               <path d="M22 10l-7.5 7.5L13 16" />
//                             </svg>
//                           )}
//                         </span>
//                       </div>
//                     </div>
//                   );
//                 })
//               )}
//             </div>
//             <form
//               onSubmit={handleSendChatMessage}
//               className="ps-session-chat-input-row"
//             >
//               <input
//                 type="text"
//                 className="ps-session-chat-text-input"
//                 placeholder="Type a message..."
//                 value={chatInputText}
//                 onChange={(e) => setChatInputText(e.target.value)}
//               />
//               <button type="submit" className="ps-session-chat-btn-send">
//                 <svg
//                   viewBox="0 0 24 24"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                 >
//                   <line x1="22" y1="2" x2="11" y2="13"></line>
//                   <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
//                 </svg>
//               </button>
//             </form>
//           </div>

//           {/* Documents Card */}
//           <div className="ps-session-module-card">
//             <div className="ps-session-card-head">
//               <h3 className="ps-session-card-title">
//                 <svg
//                   className="ps-session-head-icon-plum"
//                   viewBox="0 0 24 24"
//                   fill="none"
//                   stroke="currentColor"
//                   strokeWidth="2"
//                 >
//                   <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
//                 </svg>
//                 Documents & Attachments
//               </h3>
//             </div>

//             <div className="ps-session-tabs-row">
//               <div
//                 className={`ps-session-tab ${docTab === "therapist" ? "ps-session-active-tab" : ""
//                   }`}
//                 style={{ cursor: "pointer" }}
//                 onClick={() => setDocTab("therapist")}
//               >
//                 Shared by you{" "}
//                 <span className="ps-session-badge-count">
//                   {therapistDocuments.length}
//                 </span>
//               </div>
//               <div
//                 className={`ps-session-tab ${docTab === "patient" ? "ps-session-active-tab" : ""
//                   }`}
//                 style={{ cursor: "pointer" }}
//                 onClick={() => setDocTab("patient")}
//               >
//                 Shared by Patient{" "}
//                 <span className="ps-session-badge-count">
//                   {patientDocuments.length}
//                 </span>
//               </div>
//             </div>

//             {isFetchingDocs ? (
//               <div
//                 style={{
//                   textAlign: "center",
//                   padding: "12px",
//                   fontSize: "12px",
//                   color: "#8c8c8c",
//                 }}
//               >
//                 Loading documents...
//               </div>
//             ) : (docTab === "therapist" ? therapistDocuments : patientDocuments)
//               .length === 0 ? (
//               <div
//                 style={{
//                   textAlign: "center",
//                   padding: "12px",
//                   fontSize: "12px",
//                   color: "#8c8c8c",
//                 }}
//               >
//                 No documents found.
//               </div>
//             ) : (
//               (docTab === "therapist"
//                 ? therapistDocuments
//                 : patientDocuments
//               ).map((docItem, idx) => (
//                 <div
//                   className="ps-session-file-attachment-row"
//                   key={docItem.id || idx}
//                 >
//                   <div>
//                     <div className="ps-session-file-title">
//                       {docItem.file_name}
//                     </div>
//                     <div className="ps-session-file-meta">
//                       {docItem.file_type
//                         ? `${docItem.file_type} File`
//                         : "Document"}
//                     </div>
//                   </div>
//                   {docItem.file_url ? (
//                     <a
//                       href={docItem.file_url}
//                       target="_blank"
//                       rel="noopener noreferrer"
//                       className="ps-session-view-link"
//                     >
//                       View ▾
//                     </a>
//                   ) : null}
//                 </div>
//               ))
//             )}

//             <input
//               type="file"
//               ref={docFileInputRef}
//               style={{ display: "none" }}
//               onChange={handleDocumentUpload}
//               accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
//             />

//             {docTab === "therapist" && (
//               <div
//                 className="ps-session-upload-dashed-dropzone"
//                 style={{ cursor: isUploadingDoc ? "not-allowed" : "pointer" }}
//                 onClick={() => {
//                   if (!isUploadingDoc) docFileInputRef.current?.click();
//                 }}
//               >
//                 <p className="ps-session-upload-main-text">
//                   {isUploadingDoc ? "Uploading Document..." : "Upload Document"}
//                 </p>
//                 <p className="ps-session-upload-sub-text">
//                   Allowed: PDF, DOC, DOCX, JPG, PNG (Max: 10MB)
//                 </p>
//               </div>
//             )}
//           </div>

//           {/* Dynamic Participants Card */}
//           {(() => {
//             const patientData = joinedCallData?.patient;
//             const expectedPatientUid =
//               videoCallSession?.patient_uid ||
//               patientData?.uid ||
//               patientData?.id;

//             const patientRemoteUser =
//               remoteUsers.find(
//                 (u) =>
//                   expectedPatientUid &&
//                   String(u.uid) === String(expectedPatientUid)
//               ) ||
//               (remoteUsers.length === 1 && patientData
//                 ? remoteUsers[0]
//                 : undefined);

//             const extraRemoteUsers = remoteUsers.filter(
//               (u) =>
//                 !patientRemoteUser ||
//                 String(u.uid) !== String(patientRemoteUser.uid)
//             );

//             const hasPatient = Boolean(patientData || patientRemoteUser);
//             const totalParticipantsCount =
//               1 + (hasPatient ? 1 : 0) + extraRemoteUsers.length;

//             const isPatientMicOn = patientRemoteUser
//               ? patientRemoteUser.hasAudio
//               : true;

//             return (
//               <div className="ps-session-module-card">
//                 <div className="ps-session-card-head">
//                   <h3 className="ps-session-card-title">
//                     <svg
//                       className="ps-session-head-icon-plum"
//                       viewBox="0 0 24 24"
//                       fill="none"
//                       stroke="currentColor"
//                       strokeWidth="2"
//                     >
//                       <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm14 14v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
//                     </svg>
//                     Participants{" "}
//                     <span className="ps-session-title-aside">
//                       ({totalParticipantsCount})
//                     </span>
//                   </h3>
//                 </div>
//                 <div className="ps-session-participants-list-holder">
//                   {/* Therapist (Host) */}
//                   <div className="ps-session-participant-line">
//                     <div className="ps-session-participant-meta">
//                       <div className="ps-session-chat-sender-avatar">
//                         <img
//                           src={therapistImgUrl || doctorProfileImgUrl}
//                           alt="Therapist Profile"
//                           style={{
//                             width: "25px",
//                             height: "25px",
//                             borderRadius: "50%",
//                             objectFit: "cover",
//                             overflow: "hidden",
//                           }}
//                         />
//                       </div>
//                       <span>
//                         {therapistDisplayName || `${doctorFullName} (Host)`}
//                       </span>
//                     </div>
//                     <svg
//                       className={`ps-session-status-icon-right ${micActive ? "ps-session-mic-on" : "ps-session-mic-off"
//                         }`}
//                       viewBox="0 0 24 24"
//                       fill="none"
//                       stroke="currentColor"
//                       strokeWidth="2"
//                     >
//                       {micActive ? (
//                         <>
//                           <rect x="4" y="9" width="3" height="6" rx="1.5" />
//                           <rect x="10" y="5" width="3" height="14" rx="1.5" />
//                           <rect x="16" y="7" width="3" height="10" rx="1.5" />
//                         </>
//                       ) : (
//                         <>
//                           <line x1="1" y1="1" x2="23" y2="23"></line>
//                           <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
//                         </>
//                       )}
//                     </svg>
//                   </div>

//                   {/* Patient Participant */}
//                   {hasPatient && (
//                     <div className="ps-session-participant-line">
//                       <div className="ps-session-participant-meta">
//                         <div className="ps-session-chat-sender-avatar">
//                           <img
//                             src={
//                               patientImgUrl ||
//                               "/images/header-user-right-profile.svg"
//                             }
//                             alt="Patient Profile"
//                             style={{
//                               width: "25px",
//                               height: "25px",
//                               borderRadius: "50%",
//                               objectFit: "cover",
//                               overflow: "hidden",
//                             }}
//                           />
//                         </div>
//                         <span>
//                           {patientDisplayName ||
//                             dynamicPatientName ||
//                             (patientRemoteUser
//                               ? `Participant (${patientRemoteUser.uid})`
//                               : "Patient")}
//                         </span>
//                       </div>
//                       <svg
//                         className={`ps-session-status-icon-right ${isPatientMicOn
//                           ? "ps-session-mic-on"
//                           : "ps-session-mic-off"
//                           }`}
//                         viewBox="0 0 24 24"
//                         fill="none"
//                         stroke="currentColor"
//                         strokeWidth="2"
//                       >
//                         {isPatientMicOn ? (
//                           <>
//                             <rect x="4" y="9" width="3" height="6" rx="1.5" />
//                             <rect x="10" y="5" width="3" height="14" rx="1.5" />
//                             <rect x="16" y="7" width="3" height="10" rx="1.5" />
//                           </>
//                         ) : (
//                           <>
//                             <line x1="1" y1="1" x2="23" y2="23"></line>
//                             <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
//                           </>
//                         )}
//                       </svg>
//                     </div>
//                   )}

//                   {/* Extra Remote Users */}
//                   {extraRemoteUsers.map((user) => (
//                     <div className="ps-session-participant-line" key={user.uid}>
//                       <div className="ps-session-participant-meta">
//                         <div className="ps-session-chat-sender-avatar">
//                           <img
//                             src="/images/header-user-right-profile.svg"
//                             alt="User Profile"
//                             style={{
//                               width: "25px",
//                               height: "25px",
//                               borderRadius: "50%",
//                               objectFit: "cover",
//                               overflow: "hidden",
//                             }}
//                           />
//                         </div>
//                         <span>Participant ({user.uid})</span>
//                       </div>
//                       <svg
//                         className={`ps-session-status-icon-right ${user.hasAudio
//                           ? "ps-session-mic-on"
//                           : "ps-session-mic-off"
//                           }`}
//                         viewBox="0 0 24 24"
//                         fill="none"
//                         stroke="currentColor"
//                         strokeWidth="2"
//                       >
//                         {user.hasAudio ? (
//                           <>
//                             <rect x="4" y="9" width="3" height="6" rx="1.5" />
//                             <rect x="10" y="5" width="3" height="14" rx="1.5" />
//                             <rect x="16" y="7" width="3" height="10" rx="1.5" />
//                           </>
//                         ) : (
//                           <>
//                             <line x1="1" y1="1" x2="23" y2="23"></line>
//                             <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
//                           </>
//                         )}
//                       </svg>
//                     </div>
//                   ))}
//                 </div>
//               </div>
//             );
//           })()}
//         </div>
//       </div>

//       <EndSession
//         sessionId={rawSessionId || undefined}
//         modalId="videoEndSessionModal"
//         audioBlob={audioBlob}
//         transcript={transcriptText || transcriptTextRef.current}
//         getRecordingData={getRecordingData}
//         onConfirmEnd={handleEndCall}
//       />

//       {/* Close Session Confirmation Modal (after End Call APIs succeed) */}
//       {showCloseSessionModal && (
//         <div
//           className="modal fade show"
//           id="closeSessionConfirmModal"
//           tabIndex={-1}
//           style={{
//             display: "block",
//             position: "fixed",
//             top: 0,
//             left: 0,
//             width: "100vw",
//             height: "100vh",
//             backgroundColor: "rgba(0, 0, 0, 0.65)",
//             opacity: 1,
//             zIndex: 999999,
//           }}
//           aria-modal="true"
//           role="dialog"
//         >
//           <div className="modal-dialog modal-dialog-centered onyba-end-dialog">
//             <div className="modal-content onyba-end-content">
//               <button
//                 type="button"
//                 className="onyba-end-close-cross"
//                 onClick={handleCloseSessionNo}
//                 disabled={isClosingSessionYes}
//                 aria-label="Close"
//               >
//                 <img src="/images/close-btn-popup.svg" alt="&times;" />
//               </button>

//               <div className="modal-body onyba-end-body">
//                 <div className="onyba-end-icon-circle">
//                   <img src="/images/call-cut.svg" alt="Close Session" />
//                 </div>

//                 <h5 className="onyba-end-title">
//                   Are you sure you want to close the session?
//                 </h5>

//                 <p className="onyba-end-desc">
//                   Your call recording has been saved and the call has ended.
//                   <br />
//                   Do you want to end this session and return to the dashboard?
//                 </p>

//                 <div
//                   className="onyba-end-actions-row"
//                   style={{ marginTop: "20px", gap: "14px" }}
//                 >
//                   <button
//                     type="button"
//                     className="onyba-end-btn-cancel"
//                     onClick={handleCloseSessionNo}
//                     disabled={isClosingSessionYes}
//                     style={{ minWidth: "130px", padding: "10px 24px" }}
//                   >
//                     No
//                   </button>
//                   <button
//                     type="button"
//                     className="onyba-end-btn-confirm"
//                     onClick={handleCloseSessionYes}
//                     disabled={isClosingSessionYes}
//                     style={{ minWidth: "130px", padding: "10px 24px" }}
//                   >
//                     {isClosingSessionYes ? "Closing..." : "Yes"}
//                   </button>
//                 </div>
//               </div>
//             </div>
//           </div>
//         </div>
//       )}

//       {/* Leave Session Confirmation Modal */}
//       {showLeavePopup && (
//         <div
//           className="modal fade show"
//           id="sessionLeaveConfirmModal"
//           tabIndex={-1}
//           style={{
//             display: "block",
//             position: "fixed",
//             top: 0,
//             left: 0,
//             width: "100vw",
//             height: "100vh",
//             backgroundColor: "rgba(0, 0, 0, 0.65)",
//             opacity: 1,
//             zIndex: 999999,
//           }}
//           aria-modal="true"
//           role="dialog"
//         >
//           <div className="modal-dialog modal-dialog-centered onyba-end-dialog">
//             <div className="modal-content onyba-end-content">
//               <button
//                 type="button"
//                 className="onyba-end-close-cross"
//                 onClick={handleCancelLeave}
//                 disabled={isEndingCall}
//                 aria-label="Close"
//               >
//                 <img src="/images/close-btn-popup.svg" alt="&times;" />
//               </button>

//               <div className="modal-body onyba-end-body">
//                 <div className="onyba-end-icon-circle">
//                   <img src="/images/call-cut.svg" alt="End Call" />
//                 </div>

//                 <h5 className="onyba-end-title">End Call?</h5>

//                 <p className="onyba-end-desc">
//                   You are currently in an active call with the patient.
//                   <br />
//                   Ending the call will save your recording and enable End
//                   Session.
//                 </p>

//                 <div className="onyba-end-info-panel">
//                   <div className="onyba-end-log-row">
//                     <span className="onyba-end-check-icon">
//                       <img src="/images/check-icon-popup.svg" alt="" />
//                     </span>
//                     <p>Video call will be ended</p>
//                   </div>
//                   <div className="onyba-end-log-row">
//                     <span className="onyba-end-check-icon">
//                       <img src="/images/check-icon-popup.svg" alt="" />
//                     </span>
//                     <p>Audio recording will be saved</p>
//                   </div>
//                   <div className="onyba-end-log-row">
//                     <span className="onyba-end-check-icon">
//                       <img src="/images/check-icon-popup.svg" alt="" />
//                     </span>
//                     <p>End Session button will be enabled</p>
//                   </div>
//                 </div>

//                 <div className="onyba-end-actions-row">
//                   <button
//                     type="button"
//                     className="onyba-end-btn-cancel"
//                     onClick={handleCancelLeave}
//                     disabled={isEndingCall}
//                   >
//                     No, Stay
//                   </button>
//                   <button
//                     type="button"
//                     className="onyba-end-btn-confirm"
//                     onClick={handleConfirmLeaveAndEndSession}
//                     disabled={isEndingCall}
//                   >
//                     {isEndingCall ? "Ending Call..." : "Yes, End Call"}
//                   </button>
//                 </div>
//               </div>
//             </div>
//           </div>
//         </div>
//       )}
//     </main>
//   );
// };

// // 2. Exported Parent Wrapper providing the Agora RTC Client
// const VideoConfrence: React.FC<VideoConferenceProps> = (props) => {
//   const [client] = useState(() =>
//     AgoraRTC.createClient({ mode: "rtc", codec: "vp8" })
//   );

//   return (
//     <AgoraRTCProvider client={client}>
//       <VideoRoomInner {...props} />
//     </AgoraRTCProvider>
//   );
// };

// export default VideoConfrence;
