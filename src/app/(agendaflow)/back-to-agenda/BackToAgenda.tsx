"use client";

import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
  Suspense,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import toast from "react-hot-toast";
import CancelSessionPopup from "@/src/component/CancelSessionPopup";
import AgendaCalendarPopup from "@/src/component/AgendaCalendarPopup";
import ClinicPatientEndSession from "@/src/component/meetingmodal/ClinicPatientEndSession";
import { Base_image_url } from "@/src/config";
import { requestApi } from "@/src/utils/api";

// SHIVM NEW CHANGE START: All Services types matching FinalAgenda
interface AllServiceOption {
  id: string | number;
  name: string;
  service_price?: string | number | null;
}

interface AllServiceApiItem {
  id?: string | number | null;
  service_id?: string | number | null;
  service_name?: string;
  name?: string;
  title?: string;
  service_price?: string | number | null;
  price?: string | number | null;
  amount?: string | number | null;
}
// SHIVM NEW CHANGE END

const formatDate = (dateStr?: string) => {
  if (!dateStr) return "";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "2-digit",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
};

const formatTime = (timeStr?: string) => {
  if (!timeStr) return "";
  try {
    const parts = timeStr.split(":");
    if (parts.length >= 2) {
      let hours = parseInt(parts[0], 10);
      const minutes = parts[1];
      const ampm = hours >= 12 ? "PM" : "AM";
      hours = hours % 12;
      hours = hours ? hours : 12;
      return `${hours}:${minutes} ${ampm}`;
    }
    return timeStr;
  } catch {
    return timeStr;
  }
};

const formatTimeRange = (start?: string, end?: string) => {
  if (!start && !end) return "";
  if (start && !end) return formatTime(start);
  if (!start && end) return formatTime(end);
  return `${formatTime(start)} - ${formatTime(end)}`;
};

const getSessionDateTime = (
  dateStr?: string,
  timeStr?: string
): Date | null => {
  if (!dateStr || !timeStr) return null;
  try {
    let year: number, month: number, day: number;

    // SHIVM NEW CHANGE START: Match FinalAgenda local-date ISO parsing & support AM/PM time strings
    if (dateStr.includes("T")) {
      const parsedDate = new Date(dateStr);
      if (isNaN(parsedDate.getTime())) return null;
      year = parsedDate.getFullYear();
      month = parsedDate.getMonth() + 1;
      day = parsedDate.getDate();
    } else {
      [year, month, day] = dateStr.split("-").map(Number);
    }

    const cleanTime = timeStr.trim();
    const ampmMatch = cleanTime.match(
      /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i
    );
    let hours: number, minutes: number, seconds: number;
    if (ampmMatch) {
      hours = parseInt(ampmMatch[1], 10);
      minutes = parseInt(ampmMatch[2], 10);
      seconds = parseInt(ampmMatch[3] || "0", 10);
      const meridiem = ampmMatch[4].toUpperCase();
      if (meridiem === "PM" && hours < 12) hours += 12;
      if (meridiem === "AM" && hours === 12) hours = 0;
    } else {
      const parts = cleanTime.split(":").map(Number);
      [hours, minutes, seconds] = [parts[0], parts[1], parts[2] || 0];
    }
    // SHIVM NEW CHANGE END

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
  } catch {
    return null;
  }
};

const formatCurrencyValue = (val: any) => {
  if (val === undefined || val === null || val === "") return "€0.00";
  const str = String(val).trim();
  if (str.startsWith("€")) return str;
  if (str.startsWith("$")) return `€${str.slice(1).trim()}`;
  const num = Number(str);
  if (!isNaN(num)) {
    return `€${num.toFixed(2)}`;
  }
  return `€${str}`;
};

const formatStatus = (status?: string) => {
  if (!status) return "";
  return status
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
};

const getFullImgUrl = (
  imgRelPath?: string,
  fallback: string = "/images/header-user-right-profile.svg"
) => {
  if (!imgRelPath) return fallback;
  const trimmed = String(imgRelPath).trim();
  if (!trimmed) return fallback;
  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("data:")
  ) {
    return trimmed;
  }
  return `${Base_image_url.replace(/\/+$/, "")}/${trimmed.replace(/^\/+/, "")}`;
};

const getFullPaymentAmount = (
  total: number,
  remaining: number,
  isFirstTime: boolean,
  bonus: boolean
) => {
  if (remaining <= 0) return "0.00";
  if (isFirstTime) {
    // 10% discount on first-time full payment if bonus is applied
    const finalVal = bonus ? total * 0.9 : total;
    return finalVal.toFixed(2);
  } else {
    // Remaining payment after partial payment -> NO 10% discount
    return remaining.toFixed(2);
  }
};

const BackToAgendaContent = () => {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [sessionData, setSessionData] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const [serviceList, setServiceList] = useState<{ id: any; name: string }[]>(
    []
  );
  // SHIVM NEW CHANGE START: All Services dropdown states (Service Name is default-selected & read-only)
  const [allServices, setAllServices] = useState<AllServiceOption[]>([]);
  const [isLoadingAllServices, setIsLoadingAllServices] = useState(true);
  const [selectedAllServiceIds, setSelectedAllServiceIds] = useState<
    Array<string | number>
  >([]);
  const [isAllServicesDropdownOpen, setIsAllServicesDropdownOpen] =
    useState(false);
  const [isAddingSelectedServices, setIsAddingSelectedServices] =
    useState(false);
  const serviceSectionRef = useRef<HTMLDivElement | null>(null);
  // SHIVM NEW CHANGE END
  const [prevSessionSearch, setPrevSessionSearch] = useState<string>("");

  const session_id =
    searchParams.get("therapy_session_id") ||
    searchParams.get("session_id") ||
    searchParams.get("id");

  // Payment form states
  const [paymentMode, setPaymentMode] = useState<string>("cash");
  const [paymentType, setPaymentType] = useState<string>("full_payment");
  const [amount, setAmount] = useState<string>("");
  const [isBonusApplied, setIsBonusApplied] = useState<boolean>(false);
  const [isCollectingPayment, setIsCollectingPayment] =
    useState<boolean>(false);
  const [showAmountError, setShowAmountError] = useState<boolean>(false);
  const [isConsentChecked, setIsConsentChecked] = useState<boolean>(false);
  const [isRequestingInvoice, setIsRequestingInvoice] =
    useState<boolean>(false);
  // SHIVM NEW CHANGE START: Selected session ID for Collect Payment Session dropdown
  const [selectedPaymentSessionId, setSelectedPaymentSessionId] =
    useState<string>("");
  // SHIVM NEW CHANGE END

  // SHIVM NEW CHANGE START: Accurate started/window state & live clock timer for Start Session button
  const rawStatus = (
    sessionData?.session_status ||
    sessionData?.status ||
    ""
  )
    .toLowerCase()
    .trim();

  const isStartedCall = Boolean(
    sessionData?.is_started_call === true ||
    sessionData?.is_started_call === 1 ||
    sessionData?.is_started_call === "1" ||
    sessionData?.is_started_call === "true" ||
    ["ongoing", "in_progress", "started"].includes(rawStatus)
  );
  const canReschedule = Boolean(sessionData?.can_reschedule);

  const isCancelled = rawStatus === "cancelled" || rawStatus === "canceled";
  const isCompleted = rawStatus === "completed";
  const isUpcoming = rawStatus === "upcoming";

  const normalizedPatientType = String(
    sessionData?.patient_type || sessionData?.patientType || ""
  )
    .toLowerCase()
    .trim()
    .replace(/[\s-]+/g, "_");
  const isClientPatient =
    normalizedPatientType === "client" ||
    normalizedPatientType === "client_patient";

  const sessionStart =
    sessionData?.session_date && sessionData?.session_start_time
      ? getSessionDateTime(
        sessionData.session_date,
        sessionData.session_start_time
      )
      : null;
  const sessionEnd =
    sessionData?.session_date && sessionData?.session_end_time
      ? getSessionDateTime(
        sessionData.session_date,
        sessionData.session_end_time
      )
      : null;
  const sessionStartTime = sessionStart?.getTime() ?? null;
  const sessionEndTime = sessionEnd?.getTime() ?? null;
  const serviceEditStartsAt =
    sessionStartTime !== null ? sessionStartTime - 5 * 60 * 1000 : null;
  const [serviceWindowTime, setServiceWindowTime] = useState(() => Date.now());

  useEffect(() => {
    const now = serviceWindowTime;
    const candidateTimes = [
      serviceEditStartsAt,
      sessionStartTime,
      sessionEndTime !== null ? sessionEndTime + 1 : null,
    ].filter((t): t is number => t !== null && t > now);

    if (candidateTimes.length === 0) {
      return;
    }

    const nextTransitionAt = Math.min(...candidateTimes);
    const timerId = window.setTimeout(() => {
      setServiceWindowTime(Date.now());
    }, nextTransitionAt - now);
    return () => window.clearTimeout(timerId);
  }, [serviceEditStartsAt, sessionStartTime, sessionEndTime, serviceWindowTime]);

  useEffect(() => {
    const refreshTimeoutId = window.setTimeout(() => {
      setServiceWindowTime(Date.now());
    }, 0);
    return () => window.clearTimeout(refreshTimeoutId);
  }, [sessionStartTime, sessionEndTime]);

  const isStartSessionAvailable =
    serviceEditStartsAt === null || serviceWindowTime >= serviceEditStartsAt;
  const isEndTimePassed =
    sessionEndTime !== null && serviceWindowTime > sessionEndTime;
  // SHIVM NEW CHANGE END

  const shouldHideActionButtons = isCancelled || isCompleted;

  const [isStartingSession, setIsStartingSession] = useState<boolean>(false);

  const handleStartSession = async () => {
    if (!session_id) {
      toast.error("Session ID not found.");
      return;
    }

    if (sessionData?.session_date && sessionData?.session_start_time) {
      const sessionStart = getSessionDateTime(
        sessionData.session_date,
        sessionData.session_start_time
      );
      if (sessionStart) {
        const now = new Date();
        const allowedStart = new Date(sessionStart.getTime() - 5 * 60 * 1000);
        if (now < allowedStart) {
          const formattedStartTime =
            formatTime(sessionData.session_start_time) ||
            sessionData.session_start_time;
          toast.error(
            `You can only start the session 5 minutes before the start time (${formattedStartTime}).`
          );
          return;
        }
      }
    }

    setIsStartingSession(true);
    try {
      const response = await requestApi({
        endpoint: `start-session/${session_id}`,
        method: "POST",
      });
      if (
        response &&
        (response.success === true ||
          response.code === 200 ||
          response.status === true)
      ) {
        toast.success(response.message || "Session started successfully.");
        await fetchSessionDetails();
      } else {
        toast.error(response?.message || "Failed to start session.");
      }
    } catch (err: any) {
      console.error("Error starting session:", err);
      toast.error(
        err?.response?.data?.message ||
        (err?.message === "Network Error"
          ? "Network error: Unable to reach API server."
          : err?.message) ||
        "Error starting session"
      );
    } finally {
      setIsStartingSession(false);
    }
  };

  const startSessionUrl = session_id
    ? `/back-to-calendar?therapy_session_id=${session_id}`
    : "/back-to-calendar";

  // SHIVM NEW CHANGE START: Read additional_services from payment_details or sessionData like FinalAgenda
  const rawPaymentDetails = Array.isArray(sessionData?.payment_details)
    ? sessionData.payment_details[0]
    : sessionData?.payment_details;

  const additionalServicesList =
    Array.isArray(rawPaymentDetails?.additional_services) &&
      rawPaymentDetails.additional_services.length > 0
      ? rawPaymentDetails.additional_services
      : Array.isArray(sessionData?.additional_services)
        ? sessionData.additional_services
        : [];

  const addedServiceIdentifiers = new Set<string>();
  additionalServicesList.forEach((item: Record<string, unknown>) => {
    if (item.id !== undefined && item.id !== null)
      addedServiceIdentifiers.add(String(item.id).toLowerCase());
    if (item.service_id !== undefined && item.service_id !== null)
      addedServiceIdentifiers.add(String(item.service_id).toLowerCase());
    if (item.service_name)
      addedServiceIdentifiers.add(
        String(item.service_name).toLowerCase().trim()
      );
    if (item.name)
      addedServiceIdentifiers.add(String(item.name).toLowerCase().trim());
  });
  // SHIVM NEW CHANGE END

  // SHIVM NEW CHANGE START: Default profile/session service name (non-editable) & Available All Services filtering
  const defaultSelectedServiceName = (() => {
    const matchedById =
      sessionData?.service_id !== undefined && sessionData?.service_id !== null
        ? serviceList.find(
          (s) => String(s.id) === String(sessionData.service_id)
        )
        : undefined;
    if (matchedById?.name) return matchedById.name;

    if (sessionData?.service_name) {
      const matchedByName = serviceList.find(
        (s) =>
          s.name.toLowerCase().trim() ===
          String(sessionData.service_name).toLowerCase().trim()
      );
      return matchedByName?.name || String(sessionData.service_name);
    }

    return serviceList[0]?.name || "No service selected";
  })();

  const availableAllServices = useMemo(() => {
    return allServices.filter((item) => {
      const itemId = String(item.id).toLowerCase();
      const itemName = item.name.toLowerCase().trim();
      return (
        !addedServiceIdentifiers.has(itemId) &&
        !addedServiceIdentifiers.has(itemName)
      );
    });
  }, [allServices, addedServiceIdentifiers]);
  // SHIVM NEW CHANGE END

  // Fetch session details callback
  const fetchSessionDetails = useCallback(async () => {
    if (!session_id) return;
    setLoading(true);
    try {
      const response = await requestApi({
        endpoint: `get-session-details/${session_id}`,
        method: "POST",
      });
      if (response && response.success === true && response.data) {
        setSessionData(response.data);
      } else if (response && response.success === false) {
        toast.error(response.message || "Failed to fetch session details.");
      }
    } catch (err) {
      console.error("Error fetching session details in BackToAgenda:", err);
    } finally {
      setLoading(false);
    }
  }, [session_id]);

  // Fetch available services (session types)
  useEffect(() => {
    const fetchServices = async () => {
      try {
        const res = await requestApi({
          endpoint: "get-session-type",
          method: "POST",
        });

        const list =
          res?.data?.session_types ||
          (Array.isArray(res?.data) ? res.data : []);

        if (Array.isArray(list)) {
          const formatted = list.map((item: any) => ({
            id: item.id,
            name: item.name || item.session_type || `Service #${item.id}`,
          }));
          setServiceList(formatted);
        }
      } catch (err) {
        console.error("Error fetching session types in BackToAgenda:", err);
      }
    };

    fetchServices();
  }, []);

  // SHIVM NEW CHANGE START: Fetch All Services for multi-select dropdown
  useEffect(() => {
    const fetchAllServices = async () => {
      try {
        const res = await requestApi({
          endpoint: "get-services",
          method: "POST",
        });

        const list: AllServiceApiItem[] =
          res?.data?.services ||
          res?.data?.all_services ||
          res?.data?.data?.services ||
          (Array.isArray(res?.data?.data)
            ? res.data.data
            : Array.isArray(res?.data)
              ? res.data
              : []);

        if (Array.isArray(list)) {
          setAllServices(
            list.flatMap((item) => {
              const id = item.id ?? item.service_id;
              if (id === undefined || id === null) return [];

              return [
                {
                  id,
                  name:
                    item.service_name ||
                    item.name ||
                    item.title ||
                    `Service #${id}`,
                  service_price:
                    item.service_price ?? item.price ?? item.amount,
                },
              ];
            })
          );
        }
      } catch (err) {
        console.error("Error fetching all services in BackToAgenda:", err);
        toast.error("Failed to load all services.");
      } finally {
        setIsLoadingAllServices(false);
      }
    };

    fetchAllServices();
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        serviceSectionRef.current &&
        !serviceSectionRef.current.contains(event.target as Node)
      ) {
        setIsAllServicesDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);
  // SHIVM NEW CHANGE END

  useEffect(() => {
    fetchSessionDetails();
  }, [fetchSessionDetails]);

  // SHIVM NEW CHANGE START: Shared helper matching FinalAgenda to add additional services
  const addSessionAdditionalServices = async (
    targetSessionId: string | number,
    serviceIds: Array<string | number>
  ) => {
    const failedServiceIds: Array<string | number> = [];
    let addedCount = 0;
    let firstErrorMessage = "";

    for (const serviceId of serviceIds) {
      try {
        const response = await requestApi({
          endpoint: "add-session-additional-services",
          method: "POST",
          data: {
            therapy_session_id: String(targetSessionId),
            service_id: String(serviceId),
            id: String(serviceId),
          },
        });

        if (
          response &&
          (response.success === true ||
            response.code === 200 ||
            response.status === true)
        ) {
          addedCount += 1;
        } else {
          failedServiceIds.push(serviceId);
          if (!firstErrorMessage && response?.message) {
            firstErrorMessage = String(response.message);
          }
          console.error(
            "Error adding selected service:",
            response?.message || serviceId
          );
        }
      } catch (err: unknown) {
        failedServiceIds.push(serviceId);
        if (!firstErrorMessage && err && typeof err === "object") {
          const e = err as {
            response?: { data?: { message?: string } };
            message?: string;
          };
          firstErrorMessage =
            e?.response?.data?.message || e?.message || "";
        }
        console.error("Error adding selected service:", err);
      }
    }

    return { failedServiceIds, addedCount, firstErrorMessage };
  };

  const handleAddSelectedServices = async (
    serviceIds: Array<string | number> = selectedAllServiceIds
  ) => {
    const effectiveSessionId =
      session_id || sessionData?.id || sessionData?.therapy_session_id;

    if (!effectiveSessionId) {
      toast.error("Session ID not found.");
      return;
    }

    if (serviceIds.length === 0 || isAddingSelectedServices) return;

    setIsAddingSelectedServices(true);
    toast.loading("Adding service...", { id: "add-services" });

    const { failedServiceIds, addedCount, firstErrorMessage } =
      await addSessionAdditionalServices(effectiveSessionId, serviceIds);

    await fetchSessionDetails();
    setSelectedAllServiceIds((selected) =>
      selected.filter((id) =>
        failedServiceIds.some((failedId) => String(failedId) === String(id))
      )
    );
    toast.dismiss("add-services");

    if (addedCount > 0) {
      toast.success(
        `${addedCount} service${addedCount === 1 ? "" : "s"} added successfully.`
      );
      setIsAllServicesDropdownOpen(false);
    }
    if (failedServiceIds.length > 0) {
      toast.error(
        firstErrorMessage ||
        "Some services could not be added. Please try again."
      );
    }

    setIsAddingSelectedServices(false);
  };
  // SHIVM NEW CHANGE END

  // Calculate totals
  const baseSessionPriceNum =
    parseFloat(sessionData?.session_price || "0") || 0;

  // SHIVM NEW CHANGE START: Include checked All Services selections in displayedAdditionalServices like FinalAgenda
  const selectedServicesForDisplay = allServices.filter((service) =>
    selectedAllServiceIds.some(
      (selectedId) => String(selectedId) === String(service.id)
    )
  );

  const displayedAdditionalServices = [
    ...additionalServicesList,
    ...selectedServicesForDisplay.filter(
      (selectedService) =>
        !additionalServicesList.some(
          (service: any) =>
            String(service.service_id ?? service.id) ===
            String(selectedService.id) ||
            String(service.service_name || service.name || "")
              .toLowerCase()
              .trim() === selectedService.name.toLowerCase().trim()
        )
    ),
  ];

  const additionalServicesTotal = displayedAdditionalServices.reduce(
    (acc: number, srv: any) => {
      const p = parseFloat(srv.service_price || srv.price || "0") || 0;
      return acc + p;
    },
    0
  );
  // SHIVM NEW CHANGE END

  const totalSessionAmountNum = baseSessionPriceNum + additionalServicesTotal;
  const formattedTotalAmount = `€${totalSessionAmountNum.toFixed(2)}`;

  // Process clinic_payment_details
  const clinicPaymentList = Array.isArray(sessionData?.clinic_payment_details)
    ? sessionData.clinic_payment_details
    : [];

  const totalPaidSoFar = clinicPaymentList.reduce((acc: number, p: any) => {
    return acc + (parseFloat(p.amount || "0") || 0);
  }, 0);

  const isFirstTimePayment = totalPaidSoFar === 0;
  const remainingAmountNum = Math.max(
    0,
    totalSessionAmountNum - totalPaidSoFar
  );
  const formattedRemainingAmount = `€${remainingAmountNum.toFixed(2)}`;

  // SHIVM NEW CHANGE START: Track whether full/final payment is already completed so Collect Payment disables after payment
  const rawPaymentStatusVal = String(
    rawPaymentDetails?.session_payment_status ||
    sessionData?.payment_status ||
    ""
  )
    .toLowerCase()
    .trim();

  const isPaymentDone = Boolean(
    (totalSessionAmountNum > 0 &&
      totalPaidSoFar > 0 &&
      remainingAmountNum <= 0) ||
    clinicPaymentList.some(
      (p: Record<string, unknown>) =>
        String(p?.payment_type || "").toLowerCase().trim() === "full_payment"
    ) ||
    ["paid", "completed", "full_payment", "success"].includes(
      rawPaymentStatusVal
    )
  );
  // SHIVM NEW CHANGE END

  // SHIVM NEW CHANGE START: Payment method display & valid patient sessions
  const rawRecordedPaymentMethod =
    rawPaymentDetails?.payment_method ||
    sessionData?.payment_method ||
    clinicPaymentList[clinicPaymentList.length - 1]?.payment_mode;

  const displayedPaymentMethod = rawRecordedPaymentMethod
    ? formatStatus(String(rawRecordedPaymentMethod))
    : rawPaymentDetails?.session_payment_status
      ? formatStatus(rawPaymentDetails.session_payment_status)
      : "Pending";

  const currentSessionIdStr = String(
    session_id || sessionData?.id || sessionData?.therapy_session_id || ""
  );

  const validPatientSessions = (() => {
    const list: Array<{ id: string; label: string }> = [];
    const seen = new Set<string>();

    const addOption = (idVal: unknown, label: string) => {
      if (idVal === undefined || idVal === null || String(idVal).trim() === "")
        return;
      const idStr = String(idVal);
      if (seen.has(idStr)) return;
      seen.add(idStr);
      list.push({ id: idStr, label });
    };

    if (currentSessionIdStr) {
      const currentDateLabel = sessionData?.session_date
        ? ` (${formatDate(sessionData.session_date)})`
        : "";
      addOption(
        currentSessionIdStr,
        `${sessionData?.service_name || "Current Session"}${currentDateLabel}`
      );
    }

    const extraSources = [
      ...(Array.isArray(sessionData?.valid_sessions)
        ? sessionData.valid_sessions
        : []),
      ...(Array.isArray(sessionData?.patient_sessions)
        ? sessionData.patient_sessions
        : []),
      ...(Array.isArray(sessionData?.sessions) ? sessionData.sessions : []),
      ...(Array.isArray(sessionData?.previous_sessions)
        ? sessionData.previous_sessions
        : []),
    ];

    extraSources.forEach((s: Record<string, unknown>, idx: number) => {
      const status = String(s?.session_status || s?.status || "")
        .toLowerCase()
        .trim();
      if (status === "cancelled" || status === "canceled") return;
      const sid = s?.therapy_session_id ?? s?.session_id ?? s?.id;
      const name = String(
        s?.service_name || s?.name || s?.title || `Session ${idx + 1}`
      );
      const dateStr = s?.session_date || s?.date;
      addOption(
        sid,
        `${name}${dateStr ? ` (${formatDate(String(dateStr))})` : ""}`
      );
    });

    return list;
  })();

  const activePaymentSessionId =
    selectedPaymentSessionId || currentSessionIdStr;
  // SHIVM NEW CHANGE END

  // Automatically sync amount based on payment type, bonus, and remaining amount
  useEffect(() => {
    if (paymentType === "full_payment") {
      setAmount(
        getFullPaymentAmount(
          totalSessionAmountNum,
          remainingAmountNum,
          isFirstTimePayment,
          isBonusApplied
        )
      );
    } else if (paymentType === "pay_later") {
      setAmount("0");
    }
  }, [
    paymentType,
    totalSessionAmountNum,
    remainingAmountNum,
    isFirstTimePayment,
    isBonusApplied,
  ]);

  const handlePaymentTypeChange = (type: string) => {
    setPaymentType(type);
    setShowAmountError(false);
    if (type === "full_payment") {
      if (isFirstTimePayment) {
        setIsBonusApplied(true);
        setAmount(
          getFullPaymentAmount(
            totalSessionAmountNum,
            remainingAmountNum,
            true,
            true
          )
        );
      } else {
        setIsBonusApplied(false);
        setAmount(
          getFullPaymentAmount(
            totalSessionAmountNum,
            remainingAmountNum,
            false,
            false
          )
        );
      }
    } else {
      setIsBonusApplied(false);
      if (type === "pay_later") {
        setAmount("0");
      } else if (type === "partial_payment") {
        if (
          !amount ||
          amount === String(totalSessionAmountNum) ||
          amount ===
          getFullPaymentAmount(
            totalSessionAmountNum,
            remainingAmountNum,
            true,
            true
          ) ||
          amount ===
          getFullPaymentAmount(
            totalSessionAmountNum,
            remainingAmountNum,
            false,
            false
          ) ||
          amount === "0"
        ) {
          setAmount("");
        }
      }
    }
  };

  const handleAmountChange = (val: string) => {
    // SHIVM NEW CHANGE START: Accept only valid numeric values
    if (val !== "" && !/^\d*(\.\d*)?$/.test(val)) {
      return;
    }
    setAmount(val);
    if (val.trim() !== "") {
      setShowAmountError(false);
    }
    // SHIVM NEW CHANGE END
  };

  // Submit collected payment
  const handleCollectPayment = async (e?: React.MouseEvent) => {
    if (e) e.preventDefault();

    const effectiveSessionId =
      selectedPaymentSessionId ||
      session_id ||
      sessionData?.id ||
      sessionData?.therapy_session_id;

    if (!effectiveSessionId) {
      toast.error("Session ID not found.");
      return;
    }

    // SHIVM NEW CHANGE START: Require session completion and prevent duplicate payment once paid
    if (!isCompleted) {
      toast.error(
        "Payment can only be collected after the session is completed."
      );
      return;
    }

    if (isPaymentDone) {
      toast.error("Payment has already been completed for this session.");
      return;
    }
    // SHIVM NEW CHANGE END

    // SHIVM NEW CHANGE START: Validate required Collect Payment fields
    if (!paymentMode) {
      toast.error("Please select a payment mode.");
      return;
    }

    if (!paymentType) {
      toast.error("Please select a payment type.");
      return;
    }
    // SHIVM NEW CHANGE END

    if (paymentType === "partial_payment") {
      const numAmount = parseFloat(amount);
      if (isNaN(numAmount) || numAmount <= 0) {
        setShowAmountError(true);
        toast.error("Please enter a valid partial payment amount.");
        return;
      }
    }

    setShowAmountError(false);

    if (
      paymentType === "full_payment" &&
      (!amount || isNaN(parseFloat(amount)) || parseFloat(amount) <= 0)
    ) {
      toast.error("Please enter a valid payment amount.");
      return;
    }

    setIsCollectingPayment(true);
    try {
      // SHIVM NEW CHANGE START: Save any checked All Services selections before collecting payment
      if (selectedAllServiceIds.length > 0) {
        const { failedServiceIds, firstErrorMessage } =
          await addSessionAdditionalServices(
            effectiveSessionId,
            selectedAllServiceIds
          );
        setSelectedAllServiceIds(failedServiceIds);
        if (failedServiceIds.length > 0) {
          toast.error(
            firstErrorMessage ||
            "Failed to save selected additional services. Please try again."
          );
          return;
        }
      }
      // SHIVM NEW CHANGE END

      const response = await requestApi({
        endpoint: "collect-clinic-session-payment",
        method: "POST",
        data: {
          therapy_session_id: String(effectiveSessionId),
          payment_mode: paymentMode,
          payment_type: paymentType,
          amount: amount || "0",
          is_bonus_applied: isBonusApplied ? "1" : "0",
        },
      });

      if (response && response.success === true) {
        toast.success(response.message || "Payment collected successfully.");
        await fetchSessionDetails();
      } else {
        toast.error(response?.message || "Failed to collect payment.");
      }
    } catch (err: any) {
      console.error("Error collecting payment:", err);
      toast.error(
        err?.response?.data?.message ||
        (err?.message === "Network Error"
          ? "Network error: Unable to reach API server."
          : err?.message) ||
        "Error collecting payment"
      );
    } finally {
      setIsCollectingPayment(false);
    }
  };

  const handleRequestInvoice = async () => {
    const effectiveSessionId =
      session_id || sessionData?.id || sessionData?.therapy_session_id;
    if (!effectiveSessionId) {
      toast.error("Session ID not found.");
      return;
    }

    setIsRequestingInvoice(true);
    try {
      const response = await requestApi({
        endpoint: "request-invoice",
        method: "POST",
        data: {
          session_id: String(effectiveSessionId),
          is_consent: isConsentChecked,
        },
      });

      if (response && response.success === true) {
        toast.success(response.message || "Invoice requested successfully.");
      } else {
        toast.error(response?.message || "Failed to request invoice.");
      }
    } catch (err: any) {
      console.error("Error requesting invoice:", err);
      toast.error(
        err?.response?.data?.message ||
        (err?.message === "Network Error"
          ? "Network error: Unable to reach API server."
          : err?.message) ||
        "Error requesting invoice"
      );
    } finally {
      setIsRequestingInvoice(false);
    }
  };

  // Filter previous sessions
  const previousSessionsList = Array.isArray(sessionData?.previous_sessions)
    ? sessionData.previous_sessions
    : [];

  const filteredPreviousSessions = previousSessionsList.filter((item: any) => {
    if (!prevSessionSearch.trim()) return true;
    const query = prevSessionSearch.toLowerCase();
    const itemDate = item.session_date || item.date || "";
    const itemDetails = item.session_details || item.details || "";
    const itemName = item.name || item.title || "";
    return (
      itemName.toLowerCase().includes(query) ||
      itemDetails.toLowerCase().includes(query) ||
      itemDate.toLowerCase().includes(query)
    );
  });

  return (
    <>
      <main className="gl-content-body">
        <div className="patients-profile-wrp">
          <div className="dbt-pcard-top-nav">
            <Link href="/agenda" className="dbt-pcard-back-btn">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="16"
                height="16"
                fill="currentColor"
                className="bi bi-chevron-left"
                viewBox="0 0 16 16"
              >
                <path
                  fillRule="evenodd"
                  d="M11.354 1.646a.5.5 0 0 1 0 .708L5.707 8l5.647 5.646a.5.5 0 0 1-.708.708l-6-6a.5.5 0 0 1 0-.708l6-6a.5.5 0 0 1 .708 0"
                />
              </svg>
              Back to Agenda
            </Link>
            <div className="patient-nav-container">
              {!shouldHideActionButtons && (
                <>
                  {/* SHIVM NEW CHANGE START: Keep Start/End Session visible while active/started and enable Start Session once within start window */}
                  {isEndTimePassed && !isStartedCall ? (
                    <button
                      type="button"
                      className="patient-link-cancel-session"
                      data-bs-toggle="modal"
                      data-bs-target="#cancelSessionModal"
                      style={{ background: "none" }}
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
                        <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
                      </svg>
                      Cancel
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="patient-link-start-session"
                        disabled={
                          isStartedCall ||
                          isStartingSession ||
                          !isStartSessionAvailable
                        }
                        onClick={handleStartSession}
                        style={
                          isStartedCall || !isStartSessionAvailable
                            ? { opacity: 0.6, cursor: "not-allowed" }
                            : {
                              backgroundColor: "#6c2b3b",
                              borderColor: "#6c2b3b",
                              color: "#fff",
                            }
                        }
                      >
                        {isStartingSession ? "Starting..." : "Start Session"}
                      </button>
                      {/* SHIVM NEW CHANGE END */}

                      {isStartedCall && (
                        <button
                          type="button"
                          className="patient-link-start-session"
                          data-bs-toggle="modal"
                          data-bs-target="#clinicPatientEndSessionModal"
                          style={{
                            backgroundColor: "#6c2b3b",
                            borderColor: "#6c2b3b",
                            color: "#fff",
                          }}
                        >
                          End Session
                        </button>
                      )}

                      {canReschedule && (
                        <button
                          type="button"
                          className="patient-link-back-to-patients"
                          onClick={() => setShowRescheduleModal(true)}
                        >
                          <img src="images/reschedule.svg" alt="" />
                          Reschedule
                        </button>
                      )}

                      {isUpcoming && (
                        <button
                          type="button"
                          className="patient-link-cancel-session"
                          data-bs-toggle="modal"
                          data-bs-target="#cancelSessionModal"
                          style={{ background: "none" }}
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
                            <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
                          </svg>
                          Cancel
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="dbt-pcard-container">
            {/* Patient Profile Box */}
            <div className="dbt-pcard-section dbt-pcard-profile">
              <div className="dbt-pcard-avatar-wrapper">
                <img
                  src={getFullImgUrl(sessionData?.profile_image)}
                  alt={sessionData?.name || "Patient Profile"}
                  className="dbt-pcard-avatar-img"
                />
              </div>
              <div className="dbt-pcard-meta-main">
                <h2 className="dbt-pcard-name">
                  {sessionData?.name || "N/A"}{" "}
                  <span>
                    <img src="images/right-icon.svg" alt="" />
                  </span>
                </h2>
                <p className="dbt-pcard-age-gender">
                  Age {sessionData?.age || "N/A"}{" "}
                  <span className="dbt-pcard-bullet">•</span>{" "}
                  {sessionData?.gender
                    ? formatStatus(sessionData.gender)
                    : "N/A"}
                </p>
                <div className="dbt-pcard-ids">
                  <p>
                    Patient ID:{" "}
                    <span>
                      {sessionData?.patient_code ||
                        sessionData?.patient_id ||
                        "N/A"}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            {/* Patient Details Box */}
            <div className="dbt-pcard-section dbt-pcard-details">
              <div className="dbt-pcard-info-row">
                History No. -: {sessionData?.history_number || "N/A"}
              </div>
              <div className="dbt-pcard-info-row">
                Session Type -:{" "}
                <span>{sessionData?.service_name || "N/A"}</span>
              </div>
              <div className="dbt-pcard-info-row">
                Session Price -:{" "}
                <span>{formatCurrencyValue(sessionData?.session_price)}</span>
              </div>
              <div className="dbt-pcard-info-row">
                Services Added -:{" "}
                <span>
                  {displayedAdditionalServices.length > 0
                    ? displayedAdditionalServices
                      .map((s: any) => s.service_name || s.name)
                      .join(", ")
                    : sessionData?.service_name || "None"}
                </span>
              </div>
            </div>

            {/* Session Time & Status Box */}
            <div className="dbt-pcard-section dbt-pcard-session-last">
              <div className="dbt-pcard-info-row">
                Session Mode -:{" "}
                {/* SHIVM NEW CHANGE START: Non-clickable Session Mode badge per FRS */}
                <span
                  className="session-mode"
                  style={{
                    padding: "8px 15px",
                    background: "#93996d1a",
                    borderRadius: "15px",
                    color: "#52553e",
                    display: "inline-flex",
                    alignItems: "center",
                  }}
                >
                  <span
                    style={{
                      height: "7px",
                      width: "7px",
                      display: "inline-flex",
                      background:
                        "linear-gradient(180deg, #93996d 0%, #52553e 100%)",
                      borderRadius: "50%",
                      marginRight: "7px",
                    }}
                  ></span>
                  {sessionData?.session_mode
                    ? String(sessionData.session_mode).toLowerCase() ===
                      "in_person" ||
                      String(sessionData.session_mode).toLowerCase() ===
                      "in-person"
                      ? "In-Person"
                      : formatStatus(sessionData.session_mode)
                    : "In-Person"}
                </span>
                {/* SHIVM NEW CHANGE END */}
              </div>
              <div className="dbt-pcard-info-row">
                Date -:{" "}
                <span>
                  {sessionData?.session_date
                    ? formatDate(sessionData.session_date)
                    : "N/A"}
                </span>
              </div>
              <div className="dbt-pcard-info-row">
                Time -:{" "}
                <span>

                  {sessionData?.session_start_time && sessionData?.session_end_time
                    ? `${sessionData.session_start_time} - ${sessionData.session_end_time}`
                    : "N/A"}

                </span>
              </div>
              <div className="dbt-consent-checkbox">
                <input
                  type="checkbox"
                  id="clinicConsent"
                  checked={isConsentChecked}
                  onChange={(e) => setIsConsentChecked(e.target.checked)}
                />
                <label htmlFor="clinicConsent">In-Clinic Consent Form</label>
              </div>
            </div>
          </div>

          {/* SHIVM NEW CHANGE START: Choose Applicable Service Card matching FinalAgenda UI + All Services dropdown */}
          <div
            ref={serviceSectionRef}
            className="service-selection-card"
            style={{
              overflow: "visible",
              padding: "24px",
              borderRadius: "25px",
            }}
          >
            <div
              className="ony-summary-v2-service-section"
              style={{ borderTop: "none", paddingTop: 0 }}
            >
              <div className="ony-summary-v2-header-wrapper">
                <div className="ony-summary-v2-icon-circle-maroon">
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
                    <path
                      d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 15l-5-5 1.41-1.41L11 14.17l7.59-7.59L20 8l-9 9z"
                      fill="currentColor"
                    />
                  </svg>
                </div>
                <h3 className="ony-summary-v2-main-title">
                  Choose a applicable service for Patient
                </h3>
              </div>

              <hr className="ony-summary-v2-divider" />

              {/* Horizontal List of Added Services */}
              <div
                className="mb-3"
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "8px",
                  alignItems: "center",
                }}
              >
                <span
                  style={{ fontSize: "13px", fontWeight: 600, color: "#666" }}
                >
                  Added Services:
                </span>
                {
                  displayedAdditionalServices.length > 0 ? (
                    displayedAdditionalServices.map((srv: any, idx: number) => (
                      <div
                        key={srv.id || srv.service_id || idx}
                        className="ony-summary-v2-selected-tag"
                        style={{ margin: 0 }}
                      >
                        <span className="ony-summary-v2-tag-text">
                          {srv.service_name || srv.name || srv.title}{" "}
                          {(srv.service_price ?? srv.price) !== undefined &&
                            (srv.service_price ?? srv.price) !== null &&
                            (srv.service_price ?? srv.price) !== ""
                            ? `(${formatCurrencyValue(
                              srv.service_price ?? srv.price
                            )})`
                            : ""}
                        </span>
                      </div>
                    ))
                  ) : (
                    <span style={{ fontSize: "13px", color: "#888" }}>None</span>
                  )
                }
              </div>

              <div className="ony-summary-v2-input-block">
                <label className="ony-summary-v2-field-label">
                  Service Name*
                </label>

                <div
                  className="ony-summary-v2-select-box-wrapper"
                  style={{
                    position: "relative",
                    cursor: "not-allowed",
                    backgroundColor: "#f5f5f5",
                    opacity: 0.7,
                  }}
                  aria-disabled={true}
                >
                  <div className="ony-summary-v2-selected-tag">
                    <span
                      className="ony-summary-v2-tag-text"
                      style={{ color: "#fff" }}
                    >
                      {defaultSelectedServiceName}
                    </span>
                  </div>

                  <div
                    className="ony-summary-v2-dropdown-arrow"
                    style={{ opacity: 0.4 }}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
                      <path d="M7 10l5 5 5-5H7z" fill="currentColor" />
                    </svg>
                  </div>
                </div>
              </div>

              <div
                className="ony-summary-v2-input-block"
                style={{ marginTop: "16px" }}
              >
                <label className="ony-summary-v2-field-label">
                  All Services*
                </label>

                <div
                  className="ony-summary-v2-select-box-wrapper"
                  style={{
                    position: "relative",
                    cursor: "pointer",
                  }}
                  onClick={() => {
                    setIsAllServicesDropdownOpen((prev) => !prev);
                  }}
                >
                  <div className="ony-summary-v2-selected-tag">
                    <span className="ony-summary-v2-tag-text">
                      {selectedAllServiceIds.length > 0
                        ? `${selectedAllServiceIds.length} selected`
                        : "Select All Services"}
                    </span>
                    {selectedAllServiceIds.length > 0 && (
                      <button
                        type="button"
                        className="ony-summary-v2-tag-close-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedAllServiceIds([]);
                        }}
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 24 24"
                        >
                          <path
                            d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
                            fill="currentColor"
                          />
                        </svg>
                      </button>
                    )}
                  </div>

                  <div className="ony-summary-v2-dropdown-arrow">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
                      <path d="M7 10l5 5 5-5H7z" fill="currentColor" />
                    </svg>
                  </div>

                  {isAllServicesDropdownOpen && (
                    <div
                      style={{
                        position: "absolute",
                        top: "100%",
                        left: 0,
                        right: 0,
                        backgroundColor: "#fff",
                        border: "1px solid #ddd",
                        borderRadius: "8px",
                        boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
                        zIndex: 200,
                        maxHeight: "260px",
                        overflowY: "auto",
                        marginTop: "4px",
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isLoadingAllServices ? (
                        <div
                          style={{
                            padding: "10px 14px",
                            fontSize: "13px",
                            color: "#888",
                          }}
                        >
                          Loading services...
                        </div>
                      ) : availableAllServices.length > 0 ? (
                        <>
                          {availableAllServices.map((item) => {
                            const isSelected = selectedAllServiceIds.some(
                              (id) => String(id) === String(item.id)
                            );
                            return (
                              <label
                                key={item.id}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "8px",
                                  padding: "10px 14px",
                                  cursor: isAddingSelectedServices
                                    ? "not-allowed"
                                    : "pointer",
                                  fontSize: "14px",
                                  borderBottom: "1px solid #eee",
                                  backgroundColor: isSelected
                                    ? "#f0f4f8"
                                    : "#fff",
                                  color: "#333",
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  disabled={isAddingSelectedServices}
                                  onChange={() => {
                                    if (isSelected) {
                                      setSelectedAllServiceIds((selected) =>
                                        selected.filter(
                                          (id) => String(id) !== String(item.id)
                                        )
                                      );
                                    } else {
                                      setSelectedAllServiceIds((selected) =>
                                        selected.some(
                                          (id) => String(id) === String(item.id)
                                        )
                                          ? selected
                                          : [...selected, item.id]
                                      );
                                    }
                                  }}
                                  style={{ accentColor: "#704f5a" }}
                                />
                                <span>
                                  {item.name}
                                  {item.service_price !== undefined &&
                                    item.service_price !== null &&
                                    item.service_price !== "" &&
                                    ` (${formatCurrencyValue(
                                      item.service_price
                                    )})`}
                                </span>
                              </label>
                            );
                          })}
                          <div
                            style={{
                              padding: "12px",
                              borderTop: "1px solid #eee",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "10px",
                              position: "sticky",
                              bottom: 0,
                              backgroundColor: "#fff",
                            }}
                          >
                            <span style={{ fontSize: "12px", color: "#666" }}>
                              {selectedAllServiceIds.length} services selected
                            </span>

                            {/* <button
                              type="button"
                              disabled={
                                selectedAllServiceIds.length === 0 ||
                                isAddingSelectedServices
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                handleAddSelectedServices();
                              }}
                              style={{
                                background: "#6c2b3b",
                                color: "#fff",
                                border: "none",
                                borderRadius: "6px",
                                padding: "8px 14px",
                                fontSize: "13px",
                                fontWeight: 500,
                                cursor:
                                  selectedAllServiceIds.length === 0 ||
                                    isAddingSelectedServices
                                    ? "not-allowed"
                                    : "pointer",
                                opacity:
                                  selectedAllServiceIds.length === 0 ||
                                    isAddingSelectedServices
                                    ? 0.6
                                    : 1,
                              }}
                            >
                              {isAddingSelectedServices
                                ? "Adding..."
                                : "Add Selected Services"}
                            </button> */}
                          </div>
                        </>
                      ) : (
                        <div
                          style={{
                            padding: "10px 14px",
                            fontSize: "13px",
                            color: "#888",
                          }}
                        >
                          All available services added
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
          {/* SHIVM NEW CHANGE END */}

          {/* Previous Sessions & Financial Details Accordion Card */}
          <div className="financial-details-card">
            <div className="container ps-sessions-page-container">
              <div
                className="accordion ps-sessions-accordion"
                id="accordionExample"
              >
                <div className="accordion-item">
                  <h2 className="accordion-header" id="headingOne">
                    <button
                      className="accordion-button"
                      type="button"
                      data-bs-toggle="collapse"
                      data-bs-target="#collapseOne"
                      aria-expanded="true"
                      aria-controls="collapseOne"
                    >
                      <div className="ps-sessions-header-main d-flex align-items-center">
                        <div className="ps-sessions-header-icon">
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25"
                            />
                          </svg>
                        </div>
                        <span className="ps-sessions-title">
                          Previous Sessions
                        </span>
                      </div>
                    </button>
                  </h2>

                  <div
                    id="collapseOne"
                    className="accordion-collapse collapse show"
                    aria-labelledby="headingOne"
                    data-bs-parent="#accordionExample"
                  >
                    <div className="accordion-body">
                      <div className="ps-sessions-search-wrapper">
                        <svg
                          className="ps-sessions-search-icon"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                          ></path>
                        </svg>
                        <input
                          type="text"
                          className="ps-sessions-search-input"
                          placeholder="Search"
                          value={prevSessionSearch}
                          onChange={(e) => setPrevSessionSearch(e.target.value)}
                        />
                      </div>

                      <div className="ps-sessions-inner-box">
                        {filteredPreviousSessions.length === 0 ? (
                          <div className="p-3 text-muted">
                            No previous sessions found.
                          </div>
                        ) : (
                          filteredPreviousSessions.map(
                            (session: any, idx: number) => (
                              <div
                                className="ps-sessions-list-item"
                                key={session.id || idx}
                              >
                                <div className="ps-sessions-col-name">
                                  <span className="ps-sessions-dot"></span>{" "}
                                  {session.name ||
                                    session.title ||
                                    `Session ${idx + 1}`}
                                </div>
                                <div className="ps-sessions-col-date">
                                  <svg
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    viewBox="0 0 24 24"
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 002-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                                    ></path>
                                  </svg>
                                  {formatDate(
                                    session.session_date || session.date
                                  )}
                                </div>
                                <div className="ps-sessions-col-details">
                                  <span className="ps-sessions-muted-prefix">
                                    Session Details -:
                                  </span>{" "}
                                  {session.session_details ||
                                    session.details ||
                                    "No details available"}
                                </div>
                              </div>
                            )
                          )
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="financial-card-header">
              <div className="financial-header-icon-box">
                <img src="images/payment-profile-icon.svg" alt="" />
              </div>
              <h3 className="financial-header-title">
                Payment & Financial Details
              </h3>
            </div>

            <hr className="financial-card-divider" />

            <div className="financial-card-content">
              <div className="financial-info-row">
                <span className="financial-row-label">Session Type Price</span>
                <span className="financial-row-value">
                  {formatCurrencyValue(sessionData?.session_price)}
                </span>
              </div>

              <div className="financial-info-row">
                <span className="financial-row-label">Payment Method</span>
                <span className="financial-row-value">
                  {displayedPaymentMethod}
                </span>
              </div>

              <div className="financial-info-row financial-row-align-top">
                <span className="financial-row-label">Service Added</span>
                <div className="financial-row-value-group">
                  {
                    displayedAdditionalServices.length > 0 ? (
                      displayedAdditionalServices.map((srv: any, idx: number) => (
                        <div key={srv.id || srv.service_id || idx}>
                          <span className="financial-row-value">
                            +€
                            {parseFloat(
                              srv.service_price || srv.price || "0"
                            ).toFixed(2)}
                          </span>
                          <span
                            className="financial-row-subtext"
                            style={{ display: "block" }}
                          >
                            - {srv.service_name || srv.name}
                          </span>
                        </div>
                      ))
                    ) : (
                      <span className="financial-row-value">
                        {sessionData?.service_name || "None"}
                      </span>
                    )
                  }
                </div>
              </div>
            </div>
          </div>

          {/* Collect Payment Section */}
          {/* SHIVM NEW CHANGE START: Hide Collect Payment section when patientType is client */}
          {!isClientPatient && (
            <div className="collect-payment-wrapper">
              <div className="cp-header">
                <div className="cp-header-left">
                  <div className="cp-icon-circle">
                    <img src="images/collect-payment-icon.svg" alt="" />
                  </div>
                  <h2>Collect Payment</h2>
                </div>
                <div className="cp-remaining-badge">
                  Remaining: {formattedRemainingAmount}
                </div>
              </div>

              <hr className="cp-divider" />

              <div className="cp-body">
                <div className="cp-total-row">
                  <span className="cp-total-label">Total Session Amount</span>
                  <span className="cp-total-val">{formattedTotalAmount}</span>
                </div>

                <div className="cp-grid">
                  <div className="cp-form-group">
                    <label>Payment Mode</label>
                    <div className="cp-select-wrapper">
                      <select
                        value={paymentMode}
                        onChange={(e) => setPaymentMode(e.target.value)}
                      >
                        <option value="cash">Cash</option>
                        <option value="credit_card">Credit Card</option>
                        <option value="debit_card">Debit Card</option>
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="other">Other Payment Methods</option>
                      </select>
                    </div>
                  </div>

                  <div className="cp-form-group">
                    <label>Payment Type</label>
                    <div className="cp-select-wrapper">
                      <select
                        value={paymentType}
                        onChange={(e) => handlePaymentTypeChange(e.target.value)}
                      >
                        <option value="full_payment">Full Payment</option>
                        <option value="partial_payment">Partial Payment</option>
                        <option value="pay_later">Pay Later</option>
                      </select>
                    </div>
                  </div>

                  <div className="cp-form-group">
                    <label>
                      {paymentType === "partial_payment"
                        ? "Partial Payment Amount (€) *"
                        : "Collected Amount"}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      placeholder={
                        paymentType === "partial_payment"
                          ? "Enter partial amount"
                          : "Enter amount"
                      }
                      value={amount}
                      onKeyDown={(e) => {
                        if (["e", "E", "+", "-"].includes(e.key)) {
                          e.preventDefault();
                        }
                      }}
                      onChange={(e) => handleAmountChange(e.target.value)}
                      disabled={paymentType === "pay_later"}
                      style={
                        paymentType === "partial_payment"
                          ? {
                            borderColor: showAmountError
                              ? "#dc3545"
                              : "#ffc107",
                            backgroundColor: "#fffdf5",
                          }
                          : {}
                      }
                    />
                    {paymentType === "partial_payment" && showAmountError && (
                      <small
                        style={{
                          color: "#d97706",
                          display: "block",
                          marginTop: "4px",
                          fontSize: "12px",
                          fontWeight: 500,
                        }}
                      >
                        * Enter partial payment amount to collect now
                      </small>
                    )}
                  </div>

                  <div className="cp-form-group">
                    <label>Session</label>
                    <div className="cp-select-wrapper">
                      {/* SHIVM NEW CHANGE START: Clickable Session dropdown listing valid patient sessions */}
                      <select
                        value={activePaymentSessionId}
                        onChange={(e) =>
                          setSelectedPaymentSessionId(e.target.value)
                        }
                        disabled={validPatientSessions.length === 0}
                      >
                        {validPatientSessions.length > 0 ? (
                          validPatientSessions.map((srvSession) => (
                            <option key={srvSession.id} value={srvSession.id}>
                              {srvSession.label}
                            </option>
                          ))
                        ) : (
                          <option value="">
                            {sessionData?.service_name || "Choose Session"}
                          </option>
                        )}
                      </select>
                      {/* SHIVM NEW CHANGE END */}
                    </div>
                  </div>
                </div>

                {paymentType === "full_payment" && isFirstTimePayment && (
                  <div className="cp-checkbox-row">
                    <input
                      type="checkbox"
                      id="bonus-discount"
                      checked={isBonusApplied}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setIsBonusApplied(checked);
                        setAmount(
                          getFullPaymentAmount(
                            totalSessionAmountNum,
                            remainingAmountNum,
                            isFirstTimePayment,
                            checked
                          )
                        );
                      }}
                    />
                    <label htmlFor="bonus-discount">
                      Add Bonus up to 10% OFF.
                    </label>
                  </div>
                )}

                <div className="cp-actions-row">
                  {/* SHIVM NEW CHANGE START: Disable Collect Payment button until session is completed and once payment is done */}
                  <button
                    type="button"
                    className="cp-btn-primary"
                    onClick={handleCollectPayment}
                    disabled={!isCompleted || isPaymentDone || isCollectingPayment}
                    style={{
                      opacity:
                        !isCompleted || isPaymentDone || isCollectingPayment
                          ? 0.6
                          : 1,
                      cursor:
                        !isCompleted || isPaymentDone || isCollectingPayment
                          ? "not-allowed"
                          : "pointer",
                      border: "none",
                    }}
                    title={
                      !isCompleted
                        ? "Payment can only be collected after the session is completed."
                        : isPaymentDone
                          ? "Payment has already been completed for this session."
                          : undefined
                    }
                  >
                    {isCollectingPayment ? "Processing..." : "Collect Payment"}
                  </button>
                  {/* SHIVM NEW CHANGE END */}
                  <button
                    type="button"
                    className="cp-btn-primary"
                    onClick={handleRequestInvoice}
                    disabled={isRequestingInvoice}
                    style={{
                      opacity: isRequestingInvoice ? 0.7 : 1,
                      cursor: isRequestingInvoice ? "not-allowed" : "pointer",
                      border: "none",
                    }}
                  >
                    {isRequestingInvoice ? "Requesting..." : "Request Invoice"}
                  </button>
                </div>

                {/* SHIVM NEW CHANGE START: Conditional Payment Status Cards matching UI */}
                {clinicPaymentList.length > 0 && (
                  <div className="cp-info-cards-stack">
                    {clinicPaymentList.map((item: any, idx: number) => {
                      const pType = item.payment_type || "partial_payment";
                      const pAmount = parseFloat(item.amount || "0");
                      const formattedItemAmount = `€${pAmount.toFixed(2)}`;

                      if (pType === "full_payment") {
                        return (
                          <div
                            key={item.id || idx}
                            className="cp-status-card cp-card-green"
                            style={{
                              border:
                                paymentType === "full_payment"
                                  ? "2px solid #28a745"
                                  : undefined,
                            }}
                          >
                            <div className="cp-status-card-header">
                              <h4>Full Payment</h4>
                              <span className="cp-dot"></span>
                            </div>
                            <p>Patient pays the complete session amount now.</p>
                            <div className="cp-card-amount">
                              {formattedItemAmount} Paid
                            </div>
                          </div>
                        );
                      } else if (pType === "partial_payment") {
                        return (
                          <div
                            key={item.id || idx}
                            className="cp-status-card cp-card-yellow"
                            style={{
                              border:
                                paymentType === "partial_payment"
                                  ? "2px solid #ffc107"
                                  : undefined,
                            }}
                          >
                            <div className="cp-status-card-header">
                              <h4>Partial Payment</h4>
                              <span className="cp-dot"></span>
                            </div>
                            <p>
                              Collect a partial amount and carry forward remaining
                              balance.
                            </p>
                            <div className="cp-card-amount">
                              {formattedItemAmount} Paid
                            </div>
                          </div>
                        );
                      } else {
                        return (
                          <div
                            key={item.id || idx}
                            className="cp-status-card cp-card-red"
                            style={{
                              border:
                                paymentType === "pay_later"
                                  ? "2px solid #dc3545"
                                  : undefined,
                            }}
                          >
                            <div className="cp-status-card-header">
                              <h4>Pay Later</h4>
                              <span className="cp-dot"></span>
                            </div>
                            <p>
                              Entire payment will be collected in the next
                              session.
                            </p>
                            <div className="cp-card-amount">
                              {formattedTotalAmount} Pending
                            </div>
                          </div>
                        );
                      }
                    })}
                  </div>
                )}
                {/* SHIVM NEW CHANGE END */}
              </div>
            </div>
          )}
          {/* SHIVM NEW CHANGE END */}
        </div>
      </main>

      <CancelSessionPopup sessionId={session_id} sessionData={sessionData} />
      <AgendaCalendarPopup
        isOpen={showRescheduleModal}
        onClose={() => setShowRescheduleModal(false)}
      />
      <ClinicPatientEndSession
        sessionId={session_id || undefined}
        onConfirmEnd={() => fetchSessionDetails()}
      />
    </>
  );
};

const BackToAgenda = () => {
  return (
    <Suspense fallback={<div className="p-4 text-center">Loading...</div>}>
      <BackToAgendaContent />
    </Suspense>
  );
};

export default BackToAgenda;
