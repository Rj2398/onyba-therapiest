"use client"

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import React, { useState, useEffect, Suspense } from 'react'
import EndSession from '../meetingmodal/EndSession';
import { useAuth } from '@/src/app/UserProvider';
import { Base_image_url } from '@/src/config';
import { requestApi } from '@/src/utils/api';
import NotificationDropdown from './NotificationDropdown';

const DEFAULT_PROFILE_IMAGE = "/images/Minimalist Gray User Avatar Icon.png";

const handleHeaderProfileImageError = (
    event: React.SyntheticEvent<HTMLImageElement>
) => {
    event.currentTarget.onerror = null;
    event.currentTarget.src = DEFAULT_PROFILE_IMAGE;
};

const languages = [
    {
        id: 1,
        name: "English",
        flag: "/images/flags/uk.svg.webp",
    },
    {
        id: 2,
        name: "Español",
        flag: "/images/flags/spain.svg.webp",
    },

];

const getPatientDisplayName = (data: unknown): string => {
    if (!data || typeof data !== "object") return "";

    const record = data as Record<string, unknown>;
    const patient =
        record.patient && typeof record.patient === "object"
            ? (record.patient as Record<string, unknown>)
            : record;
    const fullName = [
        patient.full_name,
        patient.patient_name,
        record.patient_name,
        record.patientName,
    ].find((value): value is string => typeof value === "string" && !!value.trim());
    if (fullName) return fullName.trim();

    const firstName = [patient.name, patient.first_name, patient.given_name].find(
        (value): value is string => typeof value === "string" && !!value.trim()
    );
    const surname = [
        patient.surname_one,
        patient.last_name,
        patient.surname,
    ].find((value): value is string => typeof value === "string" && !!value.trim());
    return [firstName, surname].filter(Boolean).join(" ").trim();
};

const HeaderContent = ({ isMiniSidebar }: { isMiniSidebar: boolean }) => {
    const pathname = usePathname()
    const router = useRouter()
    const searchParams = useSearchParams()
    const sessionId = searchParams.get("therapy_session_id") || searchParams.get("session_id") || searchParams.get("id");
    const { userDetails, therapistProfile } = useAuth()
    const [selectedLanguage, setSelectedLanguage] = useState(languages[0]);
    const [isLanguageOpen, setIsLanguageOpen] = useState(false);

    const [joinedCallData, setJoinedCallData] = useState<any>(null);
    const [storedPatientName, setStoredPatientName] = useState("");
    const [sessionDurationText, setSessionDurationText] = useState<string>("00:00:00");
    const [isTherapistCallEnded, setIsTherapistCallEnded] = useState<boolean>(false);
    const [isSessionFormLocked, setIsSessionFormLocked] = useState<boolean>(false);

    const isVideoConferencePage = pathname?.includes("/video-confrenece");

    useEffect(() => {
        setIsTherapistCallEnded(false);
        setIsSessionFormLocked(false);
    }, [pathname, sessionId]);

    useEffect(() => {
        const handleTherapistCallEnded = (e: any) => {
            setIsTherapistCallEnded(Boolean(e?.detail?.ended ?? true));
        };
        const handleSessionFormLocked = (e: any) => {
            setIsSessionFormLocked(Boolean(e?.detail?.locked ?? true));
        };

        window.addEventListener("therapistEndCallCompleted", handleTherapistCallEnded);
        window.addEventListener("sessionFormLocked", handleSessionFormLocked);
        return () => {
            window.removeEventListener("therapistEndCallCompleted", handleTherapistCallEnded);
            window.removeEventListener("sessionFormLocked", handleSessionFormLocked);
        };
    }, []);

    // Listen for callJoinedUpdated event or read from localStorage
    useEffect(() => {
        if (!sessionId) return;

        const loadCallData = () => {
            try {
                const stored = localStorage.getItem(`call_joined_${sessionId}`);
                if (stored) {
                    setJoinedCallData(JSON.parse(stored));
                }
                const startSessionData =
                    sessionStorage.getItem("start_session_data") ||
                    localStorage.getItem("start_session_data");
                if (startSessionData) {
                    setStoredPatientName(
                        getPatientDisplayName(JSON.parse(startSessionData))
                    );
                }
            } catch (e) { }
        };

        loadCallData();

        const handleCallJoinedUpdate = (e: any) => {
            if (e?.detail) {
                setJoinedCallData(e.detail);
                const patientName = getPatientDisplayName(e.detail);
                if (patientName) setStoredPatientName(patientName);
            } else {
                loadCallData();
            }
        };

        window.addEventListener("callJoinedUpdated", handleCallJoinedUpdate);
        return () => window.removeEventListener("callJoinedUpdated", handleCallJoinedUpdate);
    }, [sessionId]);

    // Timer calculation from started_at to current time
    useEffect(() => {
        let startTimeMs: number | null = null;
        if (joinedCallData?.started_at) {
            const parsed = new Date(joinedCallData.started_at).getTime();
            if (!isNaN(parsed) && parsed > 0) {
                startTimeMs = parsed;
            }
        }

        if (!startTimeMs) {
            startTimeMs = Date.now();
        }

        const updateDuration = () => {
            const now = Date.now();
            const diffMs = Math.max(0, now - (startTimeMs as number));
            const totalSec = Math.floor(diffMs / 1000);
            const hrs = Math.floor(totalSec / 3600);
            const mins = Math.floor((totalSec % 3600) / 60);
            const secs = totalSec % 60;
            const pad = (n: number) => String(n).padStart(2, "0");
            setSessionDurationText(`${pad(hrs)}:${pad(mins)}:${pad(secs)}`);
        };

        updateDuration();
        const timerId = setInterval(updateDuration, 1000);
        return () => clearInterval(timerId);
    }, [joinedCallData?.started_at]);

    const patientNameFromQuery =
        searchParams.get("patient_name") ||
        searchParams.get("patient") ||
        searchParams.get("name");
    const headerPatientName =
        getPatientDisplayName(joinedCallData) ||
        storedPatientName ||
        patientNameFromQuery ||
        "";

    useEffect(() => {
        if (
            !sessionId ||
            headerPatientName ||
            (!pathname.includes("/back-to-calendar") &&
                !pathname.includes("/video-confrenece"))
        ) {
            return;
        }

        let isActive = true;
        requestApi({
            endpoint: `get-session-details/${sessionId}`,
            method: "POST",
        })
            .then((response) => {
                const sessionData = response?.data?.data || response?.data || response;
                const patientName = getPatientDisplayName(sessionData);
                if (isActive && patientName) setStoredPatientName(patientName);
            })
            .catch((error) => {
                console.error("Error fetching patient name for Header:", error);
            });

        return () => {
            isActive = false;
        };
    }, [sessionId, headerPatientName, pathname]);

    const hideHeader = pathname.includes("/back-to-calendar") ||
        pathname.includes("/video-confrenece");

    const getGreeting = () => {
        const hour = new Date().getHours();

        if (hour >= 5 && hour < 12) {
            return "Good morning";
        }

        if (hour >= 12 && hour < 17) {
            return "Good afternoon";
        }

        if (hour >= 17 && hour < 21) {
            return "Good evening";
        }

        return "Good night";
    };

    const pageHeaderConfig = [
        {
            path: "/dashboard",
            title: `${getGreeting()}, Dr. Rafael Costa`,
            subtitle: "Welcome back! Here's your overview for today.",
            icon: "/images/header-hand-icon.svg",
        },
        {
            path: "/patient-profile",
            title: "Patient Details",
            subtitle: "View all information related to this session",
        },
        {
            path: "/final-back-to-agenda",
            title: "Session Details",
            subtitle: "View all information related to this session",
        },
        {
            path: "/back-to-agenda",
            title: "Session Details",
            subtitle: "View all information related to this session",
        },
        {
            path: "/patient",
            title: "Patients",
            subtitle: "Manage all your sessions in one place",
        },
        {
            path: "/clinic-patients",
            title: "Clinic Patients",
            subtitle: "Manage all your clinic patients in one place",
        },
        {
            path: "/agenda",
            title: "Agenda",
            subtitle: "Manage all your sessions in one place",
        },
        {
            path: "/earning",
            title: "Earnings & Reports",
            subtitle: "Manage all your earnings & reports in one place",
        },
        {
            path: "/personal-profile",
            title: "Profile",
            subtitle: "Manage your information.",
        },
    ];

    const currentHeader =
        pageHeaderConfig.find((item) =>
            pathname.startsWith(item.path)
        ) || pageHeaderConfig[0];

    const getAvatarSrc = () => {
        const rawImg = therapistProfile?.profile_image || userDetails?.userImage || userDetails?.profile_image || userDetails?.user?.profile_image || userDetails?.data?.user?.profile_image || userDetails?.user_details?.[0]?.profile_image;
        if (!rawImg) return DEFAULT_PROFILE_IMAGE;
        if (typeof rawImg === 'string') {
            if (rawImg.startsWith('http') || rawImg.startsWith('data:') || rawImg.startsWith('/')) {
                return rawImg;
            }
            return `${Base_image_url}${rawImg}`;
        }
        try {
            return URL.createObjectURL(rawImg);
        } catch (e) {
            return DEFAULT_PROFILE_IMAGE;
        }
    };

    let headerTitle = currentHeader.title;
    if (pathname.startsWith("/dashboard")) {
        let displayName = "Dr. Rafael Costa";
        if (therapistProfile?.name) {
            displayName = `Dr. ${therapistProfile.name}`.trim();
        } else {
            const rawName = userDetails?.full_name || userDetails?.name || userDetails?.user?.name || userDetails?.data?.user?.name || userDetails?.user_details?.[0]?.name;
            const rawSurname = userDetails?.sur_name || userDetails?.user?.sur_name || userDetails?.data?.user?.sur_name || userDetails?.user_details?.[0]?.sur_name || '';
            if (rawName) {
                displayName = `Dr. ${rawName} ${rawSurname}`.trim();
            }
        }
        headerTitle = `${getGreeting()}, ${displayName}`;
    }

    const toggleIconSrc = isMiniSidebar
        ? '/images/header-right-toggle.png'
        : '/images/header-toggle.svg';

    return (
        <>
            {!hideHeader ? (

                <header className="gl-header">
                    <div className="gl-header-left">

                        <button type="button" className="gl-sidebar-toggle" id="sidebarToggleBtn">
                            <img src={toggleIconSrc} alt="Toggle" />
                        </button>
                        <div className="header-left-part">
                            <h1 className="gl-header-panel-title">{headerTitle} {currentHeader.icon && (<img src="/images/header-hand-icon.svg" alt="" />)}</h1>
                            <p className="header-left-text">{currentHeader.subtitle}</p>
                        </div>
                    </div>

                    <div className="gl-header-right">
                        <NotificationDropdown />

                        <div className="gl-language-wrapper">
                            <button type="button" className="gl-action-item" onClick={() => setIsLanguageOpen(!isLanguageOpen)}>
                                <div className="inner-flag-drop-down">
                                    {/* <img src="/images/drop-down-header-flag.svg" alt="Language" className="gl-flag-icon" /> */}
                                    <img src={selectedLanguage.flag} alt="Language" className="gl-flag-icon" />
                                    <span>{selectedLanguage.name}</span> <img src="/images/drop-down-icon-flag.svg" alt="" />
                                </div>
                            </button>

                            {isLanguageOpen && (
                                <div className="gl-language-dropdown">
                                    {languages.map((language) => (
                                        <div
                                            key={language.id}
                                            className="gl-language-item"
                                            onClick={() => {
                                                setSelectedLanguage(language);
                                                setIsLanguageOpen(false);
                                            }}
                                        >
                                            <img
                                                src={language.flag}
                                                alt={language.name}
                                                className="gl-flag-icon"
                                            />
                                            <span>{language.name}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>


                        <button type="button" onClick={() => router.push("/personal-profile")} className="gl-user-avatar-block">
                            <img
                                src={getAvatarSrc()}
                                alt="User Profile"
                                className="gl-user-avatar"
                                onError={handleHeaderProfileImageError}
                            />
                            <p className="profile-header-text">
                                {therapistProfile?.name ? `Dr. ${therapistProfile.name}`.trim() : (() => {
                                    const rawName = userDetails?.full_name || userDetails?.name || userDetails?.user?.name || userDetails?.data?.user?.name || userDetails?.user_details?.[0]?.name;
                                    const rawSurname = userDetails?.sur_name || userDetails?.user?.sur_name || userDetails?.data?.user?.sur_name || userDetails?.user_details?.[0]?.sur_name || '';
                                    return rawName ? `Dr. ${rawName} ${rawSurname}`.trim() : "Dr. Rafael Costa";
                                })()} <br />
                                <span>{(() => {
                                    if (therapistProfile?.description) {
                                        const desc = therapistProfile.description;
                                        return desc.length > 45 ? desc.substring(0, 42) + "..." : desc;
                                    }
                                    const specList = userDetails?.specilizations || userDetails?.user?.specilizations || userDetails?.data?.user?.specilizations || userDetails?.user_details?.[0]?.specilizations;
                                    return specList && specList.length > 0 ? specList[0] : "Stress Specialist";
                                })()}</span>
                            </p>
                            <img src="/images/header-right-arrow.svg" alt="User Profile" className="gl-user-down-icon" />
                        </button>
                    </div>

                </header>
            ) : (
                <header className="gl-header">
                    <div className="gl-header-left">
                        <button type="button" className="gl-sidebar-toggle" id="sidebarToggleBtn">
                            <img src="images/header-toggle.svg" alt="Toggle" />
                        </button>
                        <div className="header-left-part">
                            <h1 className="gl-header-panel-title" onClick={() => router.back()}>Back to calendar</h1>
                        </div>
                    </div>

                    <div className="ps-session-info-block">
                        <h2 className="ps-session-info-title">Session with {headerPatientName}</h2>

                        <div className="ps-session-info-meta">
                            <span className="ps-session-info-dot"></span>
                            <span className="ps-session-info-text">
                                Session Time: <span className="ps-session-info-duration">{sessionDurationText}</span>
                            </span>
                        </div>
                    </div>
                    <div className="gl-header-right">
                        <div className="action-btn-container">
                            {/* <button
                                className="action-btn-base action-btn-filled"
                                onClick={() => {
                                    const query = searchParams && searchParams.toString() ? `?${searchParams.toString()}` : "";
                                    router.push(`/final-back-to-agenda${query}`);
                                    // router.push(`/back-to-agenda${query}`);
                                }}
                            >
                                View Filled Form
                            </button> */}


                            <button
                                type="button"
                                className="action-btn-base action-btn-filled"
                                disabled={isSessionFormLocked}
                                style={
                                    isSessionFormLocked
                                        ? { opacity: 0.5, cursor: "not-allowed", pointerEvents: "none" }
                                        : undefined
                                }
                                onClick={() => {
                                    if (isSessionFormLocked) return;
                                    const params = new URLSearchParams(searchParams?.toString() || "");
                                    params.set("is_rejoin", "true");
                                    router.push(`/final-back-to-agenda?${params.toString()}`);
                                }}
                            >
                                View Filled Form
                            </button>
                            {!isVideoConferencePage && (
                                <button
                                    type="button"
                                    className="action-btn-base action-btn-outline"
                                    data-bs-toggle={isVideoConferencePage && !isTherapistCallEnded ? undefined : "modal"}
                                    data-bs-target={isVideoConferencePage && !isTherapistCallEnded ? undefined : "#endSessionModal"}
                                    disabled={isVideoConferencePage && !isTherapistCallEnded}
                                    style={
                                        isVideoConferencePage && !isTherapistCallEnded
                                            ? { opacity: 0.5, cursor: "not-allowed" }
                                            : undefined
                                    }
                                    title={
                                        isVideoConferencePage && !isTherapistCallEnded
                                            ? "Please click End Call first before ending the session"
                                            : "End Session"
                                    }
                                >
                                    <span className="action-btn-icon">
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                                            <line x1="16" y1="2" x2="16" y2="6"></line>
                                            <line x1="8" y1="2" x2="8" y2="6"></line>
                                            <line x1="3" y1="10" x2="21" y2="10"></line>
                                            <polyline points="9 16 11 18 15 14"></polyline>
                                        </svg>
                                    </span>
                                    End Session
                                </button>
                            )}

                        </div>
                    </div>
                </header>
            )
            }


            <EndSession sessionId={sessionId || undefined} />
        </>
    )
}

const Header = (props: { isMiniSidebar: boolean }) => {
    return (
        <Suspense fallback={null}>
            <HeaderContent {...props} />
        </Suspense>
    );
};

export default Header
