"use client";
import React, { useState, useEffect, useRef } from "react";
import earningData from "@/src/data/earningData.json";
import Pagination from "@/src/component/common/Pagintion";
import { requestApi } from "@/src/utils/api";
import { formatCurrency as formatBaseCurrency } from "@/src/config";
import { Base_image_url } from "@/src/config";
import { formatDate as dateFormat } from "@/src/utils/dateFormat";
import toast from "react-hot-toast";

import DateRangePicker from "@/src/component/DateRangePicker";
import Link from "next/link";
import * as XLSX from "xlsx";
import { saveAs } from "file-saver";

const formatCurrency = (
  value: Parameters<typeof formatBaseCurrency>[0],
  fallback: string
) =>
  formatBaseCurrency(value, fallback.replace(/^\$/, "€")).replace(/^\$/, "€");

const DEFAULT_PROFILE_IMAGE = "/images/Minimalist Gray User Avatar Icon.png";

const getEarningPatientAvatar = (avatar: unknown): string => {
  let imagePath = "";
  if (typeof avatar === "string") {
    imagePath = avatar.trim();
  } else if (avatar && typeof avatar === "object") {
    const image = avatar as Record<string, unknown>;
    const source = image.url || image.src;
    imagePath = typeof source === "string" ? source.trim() : "";
  }

  if (!imagePath) return DEFAULT_PROFILE_IMAGE;
  if (/^(https?:\/\/|data:)/i.test(imagePath)) return imagePath;
  return `${Base_image_url}${imagePath.replace(/^\/+/, "")}`;
};

const handleEarningPatientAvatarError = (
  event: React.SyntheticEvent<HTMLImageElement>
) => {
  event.currentTarget.onerror = null;
  event.currentTarget.src = DEFAULT_PROFILE_IMAGE;
};

const getSavedEarningPage = (key: string): number => {
  if (typeof window === "undefined") return 1;

  try {
    const savedPage = Number(window.sessionStorage.getItem(key));
    return Number.isInteger(savedPage) && savedPage > 0 ? savedPage : 1;
  } catch (error) {
    console.error("Error restoring earning report page:", error);
    return 1;
  }
};

const saveEarningPage = (key: string, page: number) => {
  try {
    window.sessionStorage.setItem(key, String(page));
  } catch (error) {
    console.error("Error saving earning report page:", error);
  }
};

const EarningReport = () => {
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [paymentTypeFilter, setPaymentTypeFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [sessionModeFilter, setSessionModeFilter] = useState("All");
  const [sessionTypeFilter, setSessionTypeFilter] = useState("All");
  const [selectedPatients, setSelectedPatients] = useState<number[]>([]);
  const [isInvoiceSubmitted, setIsInvoiceSubmitted] = useState(false);

  const [dateRange, setDateRange] = useState({
    startDate: null as Date | null,
    endDate: null as Date | null,
  });

  const [ledgerPage, setLedgerPage] = useState(() =>
    getSavedEarningPage("earning-report-ledger-page")
  );
  const [remunPage, setRemunPage] = useState(() =>
    getSavedEarningPage("earning-report-remuneration-page")
  );
  const previousLedgerFilters = useRef({
    debouncedSearch,
    paymentTypeFilter,
    statusFilter,
    sessionModeFilter,
    sessionTypeFilter,
    dateRange,
  });
  const ITEMS_PER_PAGE = 5;

  useEffect(() => {
    saveEarningPage("earning-report-ledger-page", ledgerPage);
    saveEarningPage("earning-report-remuneration-page", remunPage);
  }, [ledgerPage, remunPage]);

  // previous-month-invoices states
  const [remunInvoices, setRemunInvoices] = useState<any[]>([]);
  const [remunTotalPages, setRemunTotalPages] = useState<number>(1);
  const [isRemunLoading, setIsRemunLoading] = useState<boolean>(true);
  const [isRemunLoaded, setIsRemunLoaded] = useState<boolean>(false);
  const [remunDateRange, setRemunDateRange] = useState({
    startDate: null as Date | null,
    endDate: null as Date | null,
  });

  // submit-monthly-bill state
  const [isSubmittingBill, setIsSubmittingBill] = useState<boolean>(false);

  // get-earning-cards API states
  const [earningCards, setEarningCards] = useState<any>(null);
  const [isLoadingCards, setIsLoadingCards] = useState<boolean>(true);
  const [isUploading, setIsUploading] = useState<boolean>(false);

  useEffect(() => {
    const fetchEarningCards = async () => {
      try {
        setIsLoadingCards(true);
        const response = await requestApi({
          endpoint: "get-earning-cards",
          method: "POST",
        });
        console.log("get-earning-cards response:", response);
        if (
          response &&
          (response.success || response.code === 200 || response.status)
        ) {
          const data = response.data || response;
          setEarningCards(data);
        } else if (response?.data) {
          setEarningCards(response.data);
        }
      } catch (error) {
        console.error("Error fetching earning cards:", error);
      } finally {
        setIsLoadingCards(false);
      }
    };

    fetchEarningCards();
  }, []);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadExcel = (): void => {
    fileInputRef.current?.click();
  };


  // const handleExcelChange = async (e: any) => {
  //   const file = e.target.files?.[0];

  //   if (!file) return;

  //   try {
  //     setIsUploading(true);

  //     const formData = new FormData();
  //     formData.append("excel_sheet", file);

  //     const response = await requestApi({

  //       endpoint: "/upload-monthly-bill-csv",
  //       method: "POST",
  //       data: formData,
  //     }
  //     );

  //     console.log("Excel uploaded successfully:", response.data);

  //   } catch (error) {
  //     console.error("Excel upload failed:", error);
  //   } finally {
  //     setIsUploading(false);
  //     e.target.value = "";
  //   }
  // };




  const handleExcelChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];

    if (!file) return;

    try {
      setIsUploading(true);

      const formData = new FormData();
      formData.append("excel_sheet", file);

      const response = await requestApi({
        endpoint: "/upload-monthly-bill-csv",
        method: "POST",
        data: formData,
      });

      console.log("Excel uploaded successfully:", response);

      if (
        response &&
        (response.success || response.code === 200 || response.status)
      ) {
        toast.success(response.message || "Excel uploaded successfully.");

        // shivm new changes: Refresh current month invoice after upload
        await fetchMonthlyBillSummary();
      } else {
        toast.error(response?.message || "Excel upload failed.");
      }
    } catch (error: any) {
      console.error("Excel upload failed:", error);
      toast.error(
        error?.response?.data?.message || "Excel upload failed."
      );
    } finally {
      setIsUploading(false);
      e.target.value = "";
    }
  };


  const generateInvoice = async (patientId: string) => {
    const newTab = window.open("about:blank", "_blank");

    try {
      const response = await requestApi({
        endpoint: "/generate-patient-invoice",
        method: "POST",
        data: { patient_id: patientId },
      });

      console.log("FULL INVOICE RESPONSE:", response);

      // Handle different response structures
      const invoiceData =
        response?.data?.data ||
        response?.data ||
        response;

      console.log("INVOICE DATA:", invoiceData);

      const invoiceUrl = invoiceData?.invoice_url;

      if (!invoiceUrl) {
        newTab?.close();
        toast.error("Invoice URL not found.");
        return;
      }

      const fullInvoiceUrl = `${Base_image_url}${invoiceUrl}`;

      if (newTab) {
        newTab.location.replace(fullInvoiceUrl);
      } else {
        window.open(fullInvoiceUrl, "_blank");
      }

    } catch (error) {
      newTab?.close();
      console.error("Error generating invoice:", error);
      toast.error("Failed to generate invoice. Please try again.");
    }
  };




  // get-earning API states
  const [ledgerList, setLedgerList] = useState<any[]>([]);
  const [ledgerTotalPages, setLedgerTotalPages] = useState<number>(1);
  const [isLedgerLoading, setIsLedgerLoading] = useState<boolean>(true);
  const [isLedgerLoaded, setIsLedgerLoaded] = useState<boolean>(false);

  // Debounce search input
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 500);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  // Format Date helper for API (YYYY-MM-DD)
  const formatApiDate = (date: Date | null) => {
    if (!date) return "";
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  // Reset ledger page on filter change
  useEffect(() => {
    const previous = previousLedgerFilters.current;
    const filtersChanged =
      previous.debouncedSearch !== debouncedSearch ||
      previous.paymentTypeFilter !== paymentTypeFilter ||
      previous.statusFilter !== statusFilter ||
      previous.sessionModeFilter !== sessionModeFilter ||
      previous.sessionTypeFilter !== sessionTypeFilter ||
      previous.dateRange !== dateRange;

    previousLedgerFilters.current = {
      debouncedSearch,
      paymentTypeFilter,
      statusFilter,
      sessionModeFilter,
      sessionTypeFilter,
      dateRange,
    };

    if (filtersChanged) setLedgerPage(1);
  }, [
    debouncedSearch,
    paymentTypeFilter,
    statusFilter,
    sessionModeFilter,
    sessionTypeFilter,
    dateRange,
  ]);

  // Fetch ledger from get-earning API
  const fetchEarnings = async () => {
    try {
      setIsLedgerLoading(true);
      const payload = new FormData();
      payload.append("page", String(ledgerPage));
      payload.append("limit", String(ITEMS_PER_PAGE));
      payload.append("search", debouncedSearch || "");
      payload.append(
        "payment_type",
        paymentTypeFilter !== "All" ? paymentTypeFilter : ""
      );
      payload.append("status", statusFilter !== "All" ? statusFilter : "");
      payload.append(
        "session_mode",
        sessionModeFilter !== "All" ? sessionModeFilter : ""
      );
      payload.append(
        "session_type",
        sessionTypeFilter !== "All" ? sessionTypeFilter : ""
      );
      payload.append("start_date", formatApiDate(dateRange.startDate));
      payload.append("end_date", formatApiDate(dateRange.endDate));

      const response = await requestApi({
        endpoint: "get-earning",
        method: "POST",
        data: payload,
        isFormData: true,
      });

      console.log("get-earning response:", response);

      if (
        response &&
        (response.success || response.code === 200 || response.status)
      ) {
        const resData = response.data;
        const items = Array.isArray(resData?.data)
          ? resData.data
          : Array.isArray(resData)
            ? resData
            : [];
        setLedgerList(items);
        setIsLedgerLoaded(true);

        const pages =
          items.length === 0
            ? 0
            : resData?.last_page ||
            resData?.pagination?.last_page ||
            Math.ceil((resData?.total || items.length) / ITEMS_PER_PAGE);
        setLedgerTotalPages(pages || 0);
      }
    } catch (error) {
      console.error("Error fetching earnings ledger:", error);
      setLedgerTotalPages(0);
    } finally {
      setIsLedgerLoading(false);
    }
  };

  useEffect(() => {
    fetchEarnings();
  }, [
    ledgerPage,
    debouncedSearch,
    paymentTypeFilter,
    statusFilter,
    sessionModeFilter,
    sessionTypeFilter,
    dateRange,
  ]);

  const handleReset = (e: React.MouseEvent) => {
    e.preventDefault();
    setSearchQuery("");
    setDebouncedSearch("");
    setPaymentTypeFilter("All");
    setStatusFilter("All");
    setSessionModeFilter("All");
    setSessionTypeFilter("All");
    setDateRange({ startDate: null, endDate: null });
    setLedgerPage(1);
  };

  const handleLedgerPageChange = (page: number) => {
    saveEarningPage("earning-report-ledger-page", page);
    setLedgerPage(page);
  };

  const handleRemunPageChange = (page: number) => {
    saveEarningPage("earning-report-remuneration-page", page);
    setRemunPage(page);
  };

  const filteredLedger = earningData.sessionLedger.filter((session) => {
    if (
      searchQuery &&
      !session.patientName.toLowerCase().includes(searchQuery.toLowerCase()) &&
      !session.historyNo.includes(searchQuery)
    )
      return false;
    if (
      paymentTypeFilter !== "All" &&
      session.paymentType !== paymentTypeFilter
    )
      return false;
    if (statusFilter !== "All" && session.status !== statusFilter) return false;
    if (sessionModeFilter !== "All" && session.mode !== sessionModeFilter)
      return false;
    if (
      sessionTypeFilter !== "All" &&
      session.sessionType !== sessionTypeFilter
    )
      return false;

    if (dateRange.startDate && dateRange.endDate) {
      const sessionDate = new Date(session.date);
      if (
        sessionDate < dateRange.startDate ||
        sessionDate > dateRange.endDate
      ) {
        return false;
      }
    }

    return true;
  });

  const ledgerMockTotalPages =
    filteredLedger.length > 0
      ? Math.ceil(filteredLedger.length / ITEMS_PER_PAGE)
      : 0;
  const validLedgerPage =
    ledgerMockTotalPages > 0 ? Math.min(ledgerPage, ledgerMockTotalPages) : 1;
  const paginatedLedger =
    ledgerMockTotalPages > 0
      ? filteredLedger.slice(
        (validLedgerPage - 1) * ITEMS_PER_PAGE,
        validLedgerPage * ITEMS_PER_PAGE
      )
      : [];

  const displayLedger = isLedgerLoaded ? ledgerList : paginatedLedger;
  const displayLedgerTotalPages = isLedgerLoaded
    ? ledgerTotalPages
    : ledgerMockTotalPages;

  // Fetch previous month invoices from /previous-month-invoices API
  const fetchPreviousMonthInvoices = async () => {
    try {
      setIsRemunLoading(true);
      const payload = new FormData();
      payload.append("page", String(remunPage));
      payload.append("limit", String(ITEMS_PER_PAGE));
      if (remunDateRange.startDate) {
        payload.append("start_date", formatApiDate(remunDateRange.startDate));
      }
      if (remunDateRange.endDate) {
        payload.append("end_date", formatApiDate(remunDateRange.endDate));
      }

      const response = await requestApi({
        endpoint: "previous-month-invoices",
        method: "POST",
        data: payload,
        isFormData: true,
      });

      console.log("previous-month-invoices response:", response);

      if (
        response &&
        (response.success || response.code === 200 || response.status)
      ) {
        const resData = response.data?.invoices;


        console.log("previous-month-invoices data:", resData);
        const items = Array.isArray(resData)
          ? resData
          : Array.isArray(resData)
            ? resData
            : [];
        setRemunInvoices(items);
        setIsRemunLoaded(true);

        const pages =
          items.length === 0
            ? 0
            : resData?.last_page ||
            resData?.pagination?.last_page ||
            Math.ceil((resData?.total || items.length) / ITEMS_PER_PAGE);
        setRemunTotalPages(pages || 0);
      }
    } catch (error) {
      console.error("Error fetching previous month invoices:", error);
      setRemunTotalPages(0);
    } finally {
      setIsRemunLoading(false);
    }
  };

  useEffect(() => {
    fetchPreviousMonthInvoices();
  }, [remunPage, remunDateRange]);

  // Current month invoice API states
  const [monthlyBillSummaryData, setMonthlyBillSummaryData] =
    useState<any>(null);
  const [isLoadingMonthlyBill, setIsLoadingMonthlyBill] =
    useState<boolean>(true);
  const [monthlyBillBonus, setMonthlyBillBonus] = useState("0");
  const [isEditingBonus, setIsEditingBonus] = useState(false);

  const fetchMonthlyBillSummary = async () => {
    try {
      setIsLoadingMonthlyBill(true);
      const response = await requestApi({
        endpoint: "get-current-month-invoice",
        method: "POST",
      });
      console.log("get-current-month-invoice response:", response);
      if (
        response &&
        (response.success ||
          response.code === 200 ||
          response.status ||
          response.data)
      ) {
        const data = response.data || response;
        setMonthlyBillSummaryData(data);

        if (data.bonus !== undefined && data.bonus !== null) {
          setMonthlyBillBonus(String(data.bonus));
        }
      }
    } catch (error) {
      console.error("Error fetching current month invoice:", error);
    } finally {
      setIsLoadingMonthlyBill(false);
    }
  };

  useEffect(() => {
    fetchMonthlyBillSummary();
  }, []);

  // Summary values from the current month invoice API
  const mbTotalSessions = monthlyBillSummaryData?.total_sessions ?? 0;

  const mbSubtotal =
    monthlyBillSummaryData?.session_fees ??
    monthlyBillSummaryData?.total_session_amount ??
    monthlyBillSummaryData?.subtotal ??
    0;

  const mbPatientPaid =
    monthlyBillSummaryData?.total_patient_paid ??
    monthlyBillSummaryData?.total_paid_amount ??
    monthlyBillSummaryData?.patient_paid ??
    0;

  const mbBonus = Number(monthlyBillBonus) || 0;
  const originalBonus = Number(monthlyBillSummaryData?.bonus ?? 0) || 0;

  const mbTaxDeductions =
    monthlyBillSummaryData?.tax_deduction ??
    monthlyBillSummaryData?.tax_deductions ??
    0;

  const clinicPatientData = monthlyBillSummaryData?.clinic_patient_paid ?? 0;

  const calculatedTotalAmount =
    Number(mbSubtotal || 0) +
    Number(mbBonus || 0) -
    Number(mbTaxDeductions || 0);
  const hasBonusChanged = mbBonus !== originalBonus;
  const mbTotalAmount =
    !hasBonusChanged &&
      monthlyBillSummaryData?.total_amount !== undefined &&
      monthlyBillSummaryData?.total_amount !== null
      ? Number(monthlyBillSummaryData.total_amount)
      : calculatedTotalAmount;

  const handleSubmitMonthlyBill = async () => {
    try {
      setIsSubmittingBill(true);
      const payload = new FormData();
      payload.append("bonus", String(mbBonus));
      payload.append("clinic_patient_paid", String(clinicPatientData));

      const response = await requestApi({
        endpoint: "submit-current-month-invoice",
        method: "POST",
        data: payload,
        isFormData: true,
      });

      console.log("submit-current-month-invoice response:", response);

      if (
        response &&
        (response.success || response.code === 200 || response.status)
      ) {
        setIsInvoiceSubmitted(true);
        toast.success(response.message || "Invoice submitted successfully.");
        fetchMonthlyBillSummary();
        fetchPreviousMonthInvoices();


      } else {
        toast.error(response?.message || "Failed to submit invoice.");
      }
    } catch (error: any) {
      console.error("Error submitting monthly bill:", error);
      toast.error(
        error?.response?.data?.message ||
        error?.message ||
        "Failed to submit current month invoice."
      );
    } finally {
      setIsSubmittingBill(false);
    }
  };

  // Export Previous Month Remuneration to Excel
  const handleExportRemuneration = () => {
    const rowsToExport = isRemunLoaded
      ? remunInvoices
      : earningData.previousRemuneration;
    if (!rowsToExport || rowsToExport.length === 0) {
      toast.error("No remuneration data to export.");
      return;
    }

    const dataToExport = rowsToExport.map((item: any) => ({
      "Invoice No.": item.invoice_no || item.invoiceNo || "",
      "Date & Time": item.date_time || item.dateRange || "",
      Sessions: item.sessions ?? 0,
      "Total Amount": item.total_amount ?? item.totalAmount ?? 0,
      "Gross Earnings": item.gross_earnings ?? item.grossEarning ?? 0,
      "Tax Deductions": item.tax_deductions ?? item.taxDeduction ?? 0,
      "Net Earnings": item.net_earnings ?? item.netEarnings ?? 0,
      Bonus: item.bonus ?? 0,
      Date: item.paid_at || item.date_time || item.date || "",
      Status: item.status || "Pending",
    }));

    const worksheet = XLSX.utils.json_to_sheet(dataToExport);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Previous Invoices");

    const excelBuffer = XLSX.write(workbook, {
      bookType: "xlsx",
      type: "array",
    });

    const fileData = new Blob([excelBuffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8",
    });

    saveAs(fileData, `Previous_Month_Invoices_${Date.now()}.xlsx`);
    toast.success(`Exported ${dataToExport.length} record(s) successfully!`);
  };

  const displayRemun = isRemunLoaded
    ? remunInvoices
    : earningData.previousRemuneration.slice(
      (remunPage - 1) * ITEMS_PER_PAGE,
      remunPage * ITEMS_PER_PAGE
    );
  const displayRemunTotalPages = isRemunLoaded
    ? remunTotalPages
    : earningData.previousRemuneration.length > 0
      ? Math.ceil(earningData.previousRemuneration.length / ITEMS_PER_PAGE)
      : 0;

  const handleExport = () => {
    const rowsToExport =
      selectedPatients.length > 0
        ? displayLedger.filter((session: any) =>
          selectedPatients.includes(session.id)
        )
        : displayLedger;

    if (!rowsToExport || rowsToExport.length === 0) {
      toast.error("No ledger data to export.");
      return;
    }

    const dataToExport = rowsToExport.map((session: any) => {
      const historyNo =
        session.history_no ||
        session.historyNo ||
        session.patient_id ||
        session.id ||
        "";
      const patientName =
        session.patient_name ||
        session.patientName ||
        session.patient?.name ||
        session.name ||
        "N/A";
      const sessionType =
        session.session_type || session.sessionType || session.type || "Adult";
      const sessionTime =
        session.time ||
        session.session_time ||
        (session.start_time && session.end_time
          ? `${session.start_time} - ${session.end_time}`
          : session.start_time) ||
        "";
      const sessionDate =
        session.date ||
        session.session_date ||
        (session.created_at
          ? new Date(session.created_at).toLocaleDateString("en-US")
          : "");
      const mode =
        session.session_mode || session.sessionMode || session.mode || "Online";
      const paymentType = session.payment_type || session.paymentType || "—";
      const rawStatus =
        session.patient_paid ??
        session.patientPaid ??
        session.amount ??
        session.paid_amount ??
        session.status ??
        "—";
      const paymentStatus =
        typeof rawStatus === "number" ||
          (!isNaN(Number(rawStatus)) && !String(rawStatus).includes("$"))
          ? formatCurrency(rawStatus, "€0")
          : typeof rawStatus === "string"
            ? rawStatus.replace(/\$/g, "€")
            : rawStatus;

      return {
        "History No.": historyNo,
        "Patient Name": patientName,
        "Appointment Type": sessionType,
        "Appointment Time": sessionTime,
        "Appointment Date": sessionDate,
        "Session Mode": mode,
        "Payment Type": paymentType,
        "Payment Status / Amount": paymentStatus,
      };
    });

    // Create Excel
    const worksheet = XLSX.utils.json_to_sheet(dataToExport);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Session Payment Ledger");

    const excelBuffer = XLSX.write(workbook, {
      bookType: "xlsx",
      type: "array",
    });

    const file = new Blob([excelBuffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8",
    });

    saveAs(
      file,
      `session-payment-ledger-${new Date().toISOString().slice(0, 10)}.xlsx`
    );
    toast.success(`Exported ${dataToExport.length} record(s) successfully!`);
  };

  const handleCheckboxChange = (id: number) => {
    setSelectedPatients((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const renderTrend = (percentage: any, fallback: string) => {
    if (percentage === undefined || percentage === null) return fallback;
    const num = Number(percentage);
    if (isNaN(num)) return `${percentage}`;
    if (num > 0) return `↑ ${num}% vs last month`;
    if (num < 0) return `↓ ${Math.abs(num)}% vs last month`;
    return `${num}% vs last month`;
  };

  const isCardsLoading = isLoadingCards;

  const totalEarningsVal = isCardsLoading
    ? "..."
    : formatCurrency(earningCards?.total_earnings, "€0");

  const totalEarningsTrend = isCardsLoading
    ? "..."
    : renderTrend(earningCards?.total_earnings_percentage, "0% vs last month");

  const netEarningVal = isCardsLoading
    ? "..."
    : formatCurrency(earningCards?.net_earnings, "€0");

  const netEarningTrend = isCardsLoading
    ? "..."
    : renderTrend(earningCards?.net_earnings_percentage, "0% vs last month");

  const sessionThisMonthData =
    earningCards?.session_this_month ?? earningCards?.sessions_this_month;

  const sessionsThisMonthVal = isCardsLoading
    ? "..."
    : sessionThisMonthData?.count ?? 0;

  const sessionsThisMonthSubtext = isCardsLoading
    ? "..."
    : `Avg ${formatCurrency(sessionThisMonthData?.average ?? 0, "€0")}/session`;

  const pendingPaymentsData =
    earningCards?.pending_payments ??
    earningCards?.pednding_payments ??
    earningCards?.pending_payment ??
    earningCards?.pednding_payment;

  const pendingPaymentsVal = isCardsLoading
    ? "..."
    : formatCurrency(pendingPaymentsData?.amount, "€0");

  const pendingDayCycle = pendingPaymentsData?.day_cycle ?? 15;
  const pendingCount = pendingPaymentsData?.count ?? 0;
  const pendingPaymentsSubtext = isCardsLoading
    ? "..."
    : `${pendingCount} ${pendingCount === 1 ? "session" : "sessions"
    } · ${pendingDayCycle}-day cycle`;

  const reservedSessionsData =
    earningCards?.reserved_sessions ??
    earningCards?.reserved_session ??
    earningCards?.reserved_revenue;

  const reservedRevenueVal = isCardsLoading
    ? "..."
    : formatCurrency(reservedSessionsData?.amount, "€0");

  const reservedRevenueCount = reservedSessionsData?.count ?? 0;
  const reservedRevenueSubtext = isCardsLoading
    ? "..."
    : `${reservedRevenueCount} upcoming ${reservedRevenueCount === 1 ? "session" : "sessions"
    }`;

  return (
    <>
      <main className="gl-content-body">
        <div className="earnings-wrp">
          <div className="db-card-wrapper-layout earnings-reports">
            <div className="db-card-item-box">
              <div className="db-card-top-row">
                <div className="db-card-info-block">
                  <span className="db-card-label-text">Total Earnings</span>
                  <span className="db-card-main-value db-color-olive-dark">
                    {totalEarningsVal}
                  </span>
                </div>
                <div className="db-card-icon-badge db-bg-olive-light">
                  <img src="images/earning-icon.svg" alt="" />
                </div>
              </div>
              <a href="#" className="db-card-action-link">
                {totalEarningsTrend}
              </a>
            </div>

            <div className="db-card-item-box">
              <div className="db-card-top-row">
                <div className="db-card-info-block">
                  <span className="db-card-label-text">Net Earning</span>
                  <span className="db-card-main-value db-color-olive-dark">
                    {netEarningVal}
                  </span>
                </div>
                <div className="db-card-icon-badge db-bg-olive-net">
                  <img src="images/dashg-net-earning.svg" alt="" />
                </div>
              </div>
              <a href="#" className="db-card-action-link">
                {netEarningTrend}
              </a>
            </div>

            <div className="db-card-item-box">
              <div className="db-card-top-row">
                <div className="db-card-info-block">
                  <span className="db-card-label-text">
                    Sessions This Month
                  </span>
                  <span className="db-card-main-value db-color-olive-dark">
                    {sessionsThisMonthVal}
                  </span>
                </div>
                <div className="db-card-icon-badge db-bg-olive-net">
                  <img src="images/fluent-class--regular.svg" alt="" />
                </div>
              </div>
              <a href="#" className="db-card-action-link">
                {sessionsThisMonthSubtext}
              </a>
            </div>

            <div className="db-card-item-box">
              <div className="db-card-top-row">
                <div className="db-card-info-block">
                  <span className="db-card-label-text">Pending Payments</span>
                  <span className="db-card-main-value db-color-alert-red">
                    {pendingPaymentsVal}
                  </span>
                </div>
                <div className="db-card-icon-badge db-bg-alert-red-light db-text-alert-red-bold">
                  <img src="images/dash-pending-notes.svg" alt="" />
                </div>
              </div>
              <a href="#" className="db-card-action-link">
                {pendingPaymentsSubtext}
              </a>
            </div>
          </div>

          <div className="db-reserved-revenue-card-body">
            <div className="db-reserved-revenue-main-data">
              <div className="db-reserved-revenue-title">Reserved revenue</div>
              <div className="db-reserved-revenue-amount">
                {reservedRevenueVal}
              </div>
              <div className="db-reserved-revenue-subtext">
                {reservedRevenueSubtext}
              </div>
            </div>

            <div className="db-reserved-revenue-icon-button">
              <img src="images/tabler-reserved-line.svg" alt="" />
            </div>
          </div>

          <div className="dbt-main-wrapper-patients">
            <div className="mbs-header-row">
              <div className="mbs-title-side">
                <div className="mbs-icon-circle">
                  <img src="images/remuneration.svg" alt="" />
                </div>
                <h2 className="mbs-main-heading">Session payment ledger</h2>
              </div>
              <button
                type="button"
                className="mbs-action-btn"
                onClick={handleExport}
              >
                Export
              </button>
            </div>

            <div className="dbt4-filter-bar mt-4">
              <div className="dbt4-search-box">
                <span className="dbt4-search-icon">
                  <img src="images/search-icon.svg" alt="" />
                </span>
                <input
                  type="text"
                  placeholder="Search"
                  className="dbt4-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <div className="dbt4-right-filters1">
                <div className="dropdown dbt4-bs-dropdown-wrapper">
                  <button
                    className="dbt4-filter-dropdown dropdown-toggle dbt4-remove-arrow"
                    type="button"
                    data-bs-toggle="dropdown"
                    aria-expanded="false"
                  >
                    Payment Type{" "}
                    {paymentTypeFilter !== "All"
                      ? `(${paymentTypeFilter})`
                      : ""}{" "}
                    <span className="dbt4-arrow-icon1">
                      <img src="images/dropdown-icon.svg" alt="" />
                    </span>
                  </button>
                  <ul className="dropdown-menu dbt4-bs-menu-custom">
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${paymentTypeFilter === "All" ? "active-filter" : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setPaymentTypeFilter("All");
                        }}
                      >
                        All
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${paymentTypeFilter === "Credit Card"
                          ? "active-filter"
                          : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setPaymentTypeFilter("Credit Card");
                        }}
                      >
                        Credit Card
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${paymentTypeFilter === "Cash" ? "active-filter" : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setPaymentTypeFilter("Cash");
                        }}
                      >
                        Cash
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${paymentTypeFilter === "Bank Transfer"
                          ? "active-filter"
                          : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setPaymentTypeFilter("Bank Transfer");
                        }}
                      >
                        Bank Transfer
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${paymentTypeFilter === "TPV Virtual (QR)"
                          ? "active-filter"
                          : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setPaymentTypeFilter("TPV Virtual (QR)");
                        }}
                      >
                        TPV Virtual (QR)
                      </a>
                    </li>
                  </ul>
                </div>
                <div className="dropdown dbt4-bs-dropdown-wrapper">
                  <button
                    className="dbt4-filter-dropdown dropdown-toggle dbt4-remove-arrow"
                    type="button"
                    data-bs-toggle="dropdown"
                    aria-expanded="false"
                  >
                    Status {statusFilter !== "All" ? `(${statusFilter})` : ""}{" "}
                    <span className="dbt4-arrow-icon1">
                      <img src="images/dropdown-icon.svg" alt="" />
                    </span>
                  </button>
                  <ul className="dropdown-menu dbt4-bs-menu-custom">
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${statusFilter === "All" ? "active-filter" : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setStatusFilter("All");
                        }}
                      >
                        All
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${statusFilter === "Paid" ? "active-filter" : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setStatusFilter("Paid");
                        }}
                      >
                        Paid
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${statusFilter === "Partially Paid"
                          ? "active-filter"
                          : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setStatusFilter("Partially Paid");
                        }}
                      >
                        Partially Paid
                      </a>
                    </li>
                  </ul>
                </div>
                <div className="dropdown dbt4-bs-dropdown-wrapper">
                  <button
                    className="dbt4-filter-dropdown dropdown-toggle dbt4-remove-arrow"
                    type="button"
                    data-bs-toggle="dropdown"
                    aria-expanded="false"
                  >
                    Session Mode{" "}
                    {sessionModeFilter !== "All"
                      ? `(${sessionModeFilter})`
                      : ""}{" "}
                    <span className="dbt4-arrow-icon1">
                      <img src="images/dropdown-icon.svg" alt="" />
                    </span>
                  </button>
                  <ul className="dropdown-menu dbt4-bs-menu-custom">
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${sessionModeFilter === "All" ? "active-filter" : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setSessionModeFilter("All");
                        }}
                      >
                        All
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${sessionModeFilter === "Online" ? "active-filter" : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setSessionModeFilter("Online");
                        }}
                      >
                        Online
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${sessionModeFilter === "In-person"
                          ? "active-filter"
                          : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setSessionModeFilter("In-person");
                        }}
                      >
                        In-person
                      </a>
                    </li>
                  </ul>
                </div>
                <div className="dropdown dbt4-bs-dropdown-wrapper">
                  <button
                    className="dbt4-filter-dropdown dropdown-toggle dbt4-remove-arrow"
                    type="button"
                    data-bs-toggle="dropdown"
                    aria-expanded="false"
                  >
                    Session Type{" "}
                    {sessionTypeFilter !== "All"
                      ? `(${sessionTypeFilter})`
                      : ""}{" "}
                    <span className="dbt4-arrow-icon1">
                      <img src="images/dropdown-icon.svg" alt="" />
                    </span>
                  </button>
                  <ul className="dropdown-menu dbt4-bs-menu-custom">
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${sessionTypeFilter === "All" ? "active-filter" : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setSessionTypeFilter("All");
                        }}
                      >
                        All
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${sessionTypeFilter === "Adult" ? "active-filter" : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setSessionTypeFilter("Adult");
                        }}
                      >
                        Adult
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${sessionTypeFilter === "Couple" ? "active-filter" : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setSessionTypeFilter("Couple");
                        }}
                      >
                        Couple
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${sessionTypeFilter === "Child" ? "active-filter" : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setSessionTypeFilter("Child");
                        }}
                      >
                        Child
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${sessionTypeFilter === "Family" ? "active-filter" : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setSessionTypeFilter("Family");
                        }}
                      >
                        Family
                      </a>
                    </li>
                    <li>
                      <a
                        className={`dropdown-item dbt4-bs-item ${sessionTypeFilter === "Coaching"
                          ? "active-filter"
                          : ""
                          }`}
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          setSessionTypeFilter("Coaching");
                        }}
                      >
                        Coaching
                      </a>
                    </li>
                  </ul>
                </div>
                <DateRangePicker
                  value={dateRange}
                  onChange={(range) => {
                    setDateRange(range);
                  }}
                >
                  <button className="dbt4-filter-dropdown" type="button">
                    Date Range{" "}
                    <span className="dbt4-cal-icon">
                      <img src="/images/date-icon.svg" alt="" />
                    </span>
                  </button>
                </DateRangePicker>
                <a
                  href="#"
                  className="dbt4-cta-add-patient"
                  onClick={handleReset}
                >
                  {" "}
                  Reset
                </a>
              </div>
            </div>

            <div className="dbt-main-wrapper patients">
              <table className="dbt-data-table dbt4-full-patients-table">
                <thead>
                  <tr className="dbt3-th-row">
                    <th className="dbt3-th-cell dbt4-pad-left dbt4-th-sno">
                      <div className="custom-payment-checkbox-wrapper">
                        <label className="custom-payment-checkbox-label">
                          <input
                            type="checkbox"
                            className="custom-payment-checkbox-input"
                            checked={
                              displayLedger.length > 0 &&
                              displayLedger.every((s: any) =>
                                selectedPatients.includes(s.id)
                              )
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedPatients(
                                  displayLedger.map((s: any) => s.id)
                                );
                              } else {
                                setSelectedPatients([]);
                              }
                            }}
                          />
                          <span className="custom-payment-checkbox-box"></span>
                        </label>
                      </div>
                    </th>
                    <th className="dbt3-th-cell dbt4-th-name">History No.</th>
                    <th className="dbt3-th-cell dbt4-th-dni">Patient Name</th>
                    <th className="dbt3-th-cell dbt4-th-phone">Appointment</th>
                    <th className="dbt3-th-cell dbt4-th-last-session">
                      Session Mode
                    </th>
                    <th className="dbt3-th-cell dbt4-th-status">
                      Payment Type
                    </th>
                    <th className="dbt3-th-cell dbt4-pad-right dbt4-th-action">
                      Payment Status
                    </th>
                    <th className="dbt3-th-cell">Action</th>
                    <th className="dbt3-th-cell">Invoice</th>
                  </tr>
                </thead>
                <tbody>
                  {isLedgerLoading ? (
                    <tr>
                      <td
                        colSpan={9}
                        style={{
                          textAlign: "center",
                          padding: "30px",
                          color: "#6c757d",
                        }}
                      >
                        Loading ledger...
                      </td>
                    </tr>
                  ) : displayLedger.length === 0 ? (
                    <tr>
                      <td
                        colSpan={9}
                        style={{
                          textAlign: "center",
                          padding: "30px",
                          color: "#6c757d",
                        }}
                      >
                        No sessions found in ledger.
                      </td>
                    </tr>
                  ) : (
                    displayLedger.map((session: any, idx: number) => {
                      const sessionId = session.id ?? idx;
                      const historyNo =
                        session.history_no ||
                        session.historyNo ||
                        session.patient_id ||
                        session.id ||
                        "—";
                      const patientName =
                        session.patient_name ||
                        session.patientName ||
                        session.patient?.name ||
                        session.patient?.full_name ||
                        session.name ||
                        "N/A";
                      const patientAvatar = getEarningPatientAvatar(
                        session?.profile_image ||
                        session.patient?.avatar
                      );
                      const patientAge =
                        session.age ||
                        session.patient_age ||
                        session.patient?.age;
                      const sessionType =
                        session.session_type ||
                        session.sessionType ||
                        session.type ||
                        "Adult";
                      const sessionTime =
                        (session.session_start_time && session.session_end_time
                          ? `${session.session_start_time} - ${session.session_end_time}`
                          : session.session_start_time) ||
                        "";
                      const sessionDate =
                        session.date ||
                        session.session_date ||
                        (session.created_at
                          ? new Date(session.created_at).toLocaleDateString(
                            "en-US",
                            {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            }
                          )
                          : "");
                      const mode =
                        session.session_mode ||
                        session.sessionMode ||
                        session.mode ||
                        "Online";
                      const normalizedMode = String(mode)
                        .trim()
                        .replace(/[_-]+/g, " ")
                        .replace(/\s+/g, " ");
                      const modeLabel = normalizedMode.replace(
                        /\b\w/g,
                        (letter) => letter.toUpperCase()
                      );
                      const modeClass = normalizedMode
                        .toLowerCase()
                        .replace(/\s+/g, "-");
                      const paymentType =
                        session.payment_method || "—";
                      const rawStatus =
                        // session.patient_paid ??
                        // session.patientPaid ??
                        // session.amount ??
                        // session.paid_amount ??
                        session.status ??
                        "—";
                      const paymentStatus =
                        typeof rawStatus === "number" ||
                          (!isNaN(Number(rawStatus)) &&
                            !String(rawStatus).includes("$"))
                          ? formatCurrency(rawStatus, "€0")
                          : typeof rawStatus === "string"
                            ? rawStatus.replace(/\$/g, "€")
                            : rawStatus;

                      const paymentAmount = session.amount ?? "-";
                      const patientId = session.patient_id || session.id;
                      const invoiceUrl =
                        session.invoice_url ||
                        session.invoice_pdf ||
                        session.invoice ||
                        null;

                      return (
                        <tr className="dbt-table-row" key={sessionId}>
                          <td className="dbt4-pad-left dbt4-sno-text">
                            <div className="custom-payment-checkbox-wrapper">
                              <label className="custom-payment-checkbox-label">
                                <input
                                  type="checkbox"
                                  className="custom-payment-checkbox-input"
                                  checked={selectedPatients.includes(sessionId)}
                                  onChange={() =>
                                    handleCheckboxChange(sessionId)
                                  }
                                />
                                <span className="custom-payment-checkbox-box"></span>
                              </label>
                            </div>
                          </td>
                          <td>{historyNo}</td>
                          <td>
                            <img
                              src={patientAvatar}
                              alt="User"
                              className="dbt-avatar"
                              onError={handleEarningPatientAvatarError}
                            />
                            <div className="dbt-profile-info">
                              <span className="dbt-name">{patientName}</span>
                              {patientAge && (
                                <span className="dbt-subtext">
                                  {patientAge}
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <span className="dbt-day">{sessionType} Session</span>
                            {sessionTime && (
                              <span className="dbt-subtext">{sessionTime}</span>
                            )}
                            {sessionDate && (
                              <span className="dbt-subtext">{dateFormat(sessionDate)}</span>
                            )}
                          </td>
                          <td>
                            <span
                              className={`status ${modeClass}`}
                            >
                              <span></span>
                              {modeLabel}
                            </span>
                          </td>
                          <td className="dbt4-regular-cell">{paymentType.charAt(0).toUpperCase() + paymentType.slice(1)}</td>
                          {/* <td className="dbt4-regular-cell">{paymentStatus.charAt(0).toUpperCase() + paymentStatus.slice(1)}</td> */}
                          <td className="dbt4-regular-cell">
                            <span
                              // className={`payment-status-badge ${
                              //   paymentStatus?.toLowerCase() === "paid"
                              //     ? "paid"
                              //     : paymentStatus?.toLowerCase() === "partially paid"
                              //     ? "partially-paid"
                              //     :paymentStatus?.toLowerCase() === "pending"
                              //     ? "pending"
                              //     : ""
                              // }`}
                              // <span
                              className={`status ${String(paymentStatus)
                                .toLowerCase()
                                .replace(/\s+/g, "-")}`}
                            >

                              {/* {paymentStatus.charAt(0).toUpperCase() + paymentStatus.slice(1)} */}
                              {paymentAmount !== "-" ? formatCurrency(paymentAmount, "€0") : paymentStatus.charAt(0).toUpperCase() + paymentStatus.slice(1)}

                            </span>
                          </td>
                          <td>
                            <Link
                              href={`/patient-profile${patientId ? `?id=${patientId}` : ""
                                }`}
                              className="earnig-view-btn"
                            >
                              View Details
                            </Link>
                          </td>
                          <td>
                            {/* {invoiceUrl ? ( */}
                            {/* <a
                                 onClick={()=>generateInvoice(patientId)}
                                // href={ `${Base_image_url}${invoiceUrl}` }
                                href="#"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="earnig-view-btn"
                              >
                                View
                              </a> */}

                            <a
                              href="#"
                              onClick={(e) => {
                                e.preventDefault();
                                generateInvoice(patientId);
                              }}
                              className="earnig-view-btn"
                            >
                              View
                            </a>
                            {/* ) : (
                              <button
                                type="button"
                                className="earnig-view-btn"
                                disabled
                                aria-label="Invoice unavailable"
                                style={{
                                  border: "1px solid #4c2834",
                                  padding: "10px 20px",
                                  color: "#999",
                                  borderRadius: "20px",
                                  background: "transparent",
                                  cursor: "not-allowed",
                                  opacity: 0.6,
                                }}
                              >
                                View
                              </button>
                            )} */}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {displayLedger.length > 0 && displayLedgerTotalPages > 0 && (
              <Pagination
                currentPage={ledgerPage}
                totalPages={displayLedgerTotalPages}
                totalRecords={displayLedger.length}
                hasData={displayLedger.length > 0}
                onPageChange={handleLedgerPageChange}
              />
            )}
          </div>

          <div className="mbs-card-wrapper">
            <div className="mbs-header-row">
              <div className="mbs-title-side">
                <div className="mbs-icon-circle">
                  <img src="images/remuneration.svg" alt="" />
                </div>
                <h2 className="mbs-main-heading">Monthly Bill Summary</h2>
                <div
                  style={{
                    padding: "6px 12px 6px 15px",
                    backgroundColor: "#DEDFD2",
                    borderRadius: "25px",
                  }}
                >

                  <input
                    type="file"
                    ref={fileInputRef}
                    accept=".xlsx,.xls,.csv"
                    style={{ display: "none" }}
                    onChange={handleExcelChange}
                  />

                  <img
                    onClick={uploadExcel}
                    src="/images/upload-excel.png"
                    alt="Upload Excel"
                    style={{ cursor: "pointer" }}
                  />
                  {/* <img   onClick={()=>uploadExcel()} src="/images/upload-excel.png" alt="" /> */}
                  {/* <img src="/images/view-excel.png" alt="" /> */}

                </div>

                {/* <button
                type="button"
                className="mbs-action-btn"
                // onClick={handleSubmitMonthlyBill}
                // disabled={
                //   isSubmittingBill ||
                //   Boolean(monthlyBillSummaryData?.is_invoice_submitted) ||
                //   Number(mbTotalAmount) <= 0
                // }
              >
                Download Sample
              </button> */}

                <button
                  type="button"
                  className="mbs-action-btn"
                  onClick={() => window.open("/monthly_bill_blank_template.csv", "_blank")}
                >
                  Download Sample
                </button>

              </div>
              {/* <button
                type="button"
                className="mbs-action-btn"
                onClick={handleSubmitMonthlyBill}
                disabled={
                  isSubmittingBill ||
                  Boolean(monthlyBillSummaryData?.is_invoice_submitted) ||
                  Number(mbTotalAmount) <= 0
                }
              >
                {isSubmittingBill
                  ? "Submitting..."
                  : monthlyBillSummaryData?.is_invoice_submitted
                    ? "Invoice Submitted"
                    : "Submit Current Month Invoice to Admin"}
              </button> */}

              <button
                type="button"
                className="mbs-action-btn"
                onClick={handleSubmitMonthlyBill}
                disabled={
                  isSubmittingBill ||
                  isInvoiceSubmitted ||
                  Number(mbTotalAmount) <= 0
                }

                style={{
                  opacity: isInvoiceSubmitted ? 0.5 : 1,
                  cursor: isInvoiceSubmitted ? "not-allowed" : "pointer",
                }}
              >
                {isSubmittingBill
                  ? "Submitting..."
                  : isInvoiceSubmitted
                    ? "Invoice Submitted"
                    : "Submit Current Month Invoice to Admin"}
              </button>
            </div>

            <div className="mbs-details-body">
              <div className="mbs-statement-line">
                <span className="mbs-label-col">Total Sessions</span>
                <span className="mbs-value-col">
                  {isLoadingMonthlyBill ? "..." : mbTotalSessions}
                </span>
              </div>

              <div className="mbs-statement-line">
                <span className="mbs-label-col">Subtotal (Session Fees)</span>
                <span className="mbs-value-col">
                  {isLoadingMonthlyBill
                    ? "..."
                    : formatCurrency(mbSubtotal, "€0.00")}
                </span>
              </div>

              <div className="mbs-statement-line">
                <span className="mbs-label-col">Total Patient Paid</span>
                <span className="mbs-value-col">
                  {isLoadingMonthlyBill
                    ? "..."
                    : formatCurrency(mbPatientPaid, "€0.00")}
                </span>
              </div>

              <div className="mbs-statement-line">
                <span className="mbs-label-col">Bonus</span>
                <span
                  className="mbs-value-col"
                  style={{
                    display: "flex",
                    justifyContent: "flex-end",
                    alignItems: "center",
                    gap: "8px",
                  }}
                >
                  {isLoadingMonthlyBill
                    ? "..."
                    : isEditingBonus ? (
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={monthlyBillBonus}
                        onChange={(event) =>
                          setMonthlyBillBonus(event.target.value)
                        }
                        aria-label="Bonus"
                        autoFocus
                        style={{
                          width: "120px",
                          textAlign: "right",
                        }}
                      />
                    ) : (
                      <span>{formatCurrency(mbBonus, "€0.00")}</span>
                    )}
                  {!isLoadingMonthlyBill && (
                    <button
                      type="button"
                      onClick={() => setIsEditingBonus((editing) => !editing)}
                      aria-label={
                        isEditingBonus ? "Finish editing bonus" : "Edit bonus"
                      }
                      title={isEditingBonus ? "Done" : "Edit bonus"}
                      style={{
                        border: 0,
                        padding: 0,
                        background: "transparent",
                        color: "inherit",
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                      }}
                    >
                      {isEditingBonus ? (
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="m5 12 4 4L19 6" />
                        </svg>
                      ) : (
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z" />
                        </svg>
                      )}
                    </button>
                  )}
                </span>
              </div>


              <div className="mbs-statement-line">
                <span className="mbs-label-col">Clinic Patient Paid</span>
                <span className="mbs-value-col">
                  {isLoadingMonthlyBill && clinicPatientData === undefined
                    ? "..."
                    : formatCurrency(clinicPatientData, "€0.00")}
                </span>
              </div>


              <div className="mbs-statement-line">
                <span className="mbs-label-col">Tax Deduction</span>
                <span className="mbs-value-col">
                  {isLoadingMonthlyBill
                    ? "..."
                    : formatCurrency(mbTaxDeductions, "€0.00")}
                </span>
              </div>
            </div>

            <div className="mbs-total-highlight-strip">
              <span className="mbs-total-label">Total Amount</span>
              <span className="mbs-total-value">
                {isLoadingMonthlyBill
                  ? "..."
                  : formatCurrency(mbTotalAmount, "€0.00")}
              </span>
            </div>
          </div>

          <div className="dbt-main-wrapper-patients header-part">
            <div className="pmr-header-wrapper">
              <div className="pmr-title-side">
                <div className="pmr-icon-circle">
                  <img src="images/remuneration.svg" alt="" />
                </div>
                <h2 className="pmr-main-heading">
                  Previous Month’s Remuneration
                </h2>
              </div>

              <div style={{ display: "flex", gap: "15px" }}>
                <DateRangePicker
                  value={remunDateRange}
                  onChange={(range) => {
                    setRemunDateRange(range);
                    setRemunPage(1);
                  }}
                >
                  <button className="dbt4-filter-dropdown" type="button">
                    {remunDateRange.startDate && remunDateRange.endDate
                      ? `${formatApiDate(
                        remunDateRange.startDate
                      )} - ${formatApiDate(remunDateRange.endDate)}`
                      : "Date Range"}{" "}
                    <span className="dbt4-cal-icon">
                      <img src="/images/date-icon.svg" alt="" />
                    </span>
                  </button>
                </DateRangePicker>
                <button
                  type="button"
                  className="mbs-action-btn"
                  onClick={handleExportRemuneration}
                >
                  Export
                </button>
              </div>
            </div>

            <div className="dbt-main-wrapper patients header-part">
              <table className="dbt-data-table dbt4-full-patients-table">
                <thead>
                  <tr className="dbt3-th-row">
                    <th className="dbt3-th-cell dbt4-pad-left dbt4-th-sno">
                      Invoice No.
                    </th>
                    <th className="dbt3-th-cell dbt4-th-name">Date & Time</th>
                    <th className="dbt3-th-cell dbt4-th-dni">Sessions</th>
                    <th className="dbt3-th-cell dbt4-th-email">Total Amount</th>
                    <th className="dbt3-th-cell dbt4-th-phone">
                      Gross Earnings
                    </th>
                    <th className="dbt3-th-cell dbt4-th-phone">
                      Tax Deductions
                    </th>
                    <th className="dbt3-th-cell dbt4-th-phone">Net Earnings</th>
                    <th className="dbt3-th-cell dbt4-th-last-session">Bonus</th>
                    <th className="dbt3-th-cell dbt4-th-next-session">
                      Paid At / Date
                    </th>
                    <th className="dbt3-th-cell dbt4-th-total">Status</th>
                    <th className="dbt3-th-cell dbt4-th-status">Invoice</th>
                  </tr>
                </thead>
                <tbody>
                  {isRemunLoading && !isRemunLoaded ? (
                    <tr>
                      <td
                        colSpan={11}
                        style={{
                          textAlign: "center",
                          padding: "30px",
                          color: "#888",
                        }}
                      >
                        Loading previous month invoices...
                      </td>
                    </tr>
                  ) : displayRemun.length === 0 ? (
                    <tr>
                      <td
                        colSpan={11}
                        style={{
                          textAlign: "center",
                          padding: "30px",
                          color: "#888",
                        }}
                      >
                        No previous month invoices found.
                      </td>
                    </tr>
                  ) : (
                    displayRemun.map((remun: any, idx: number) => {
                      const invoiceNo =
                        remun.invoice_no || remun.invoiceNo || `INV-${idx + 1}`;
                      const dateTime =
                        remun.date_time || "-";
                      const sessions = remun.sessions ?? 0;
                      const totalAmount = formatCurrency(
                        remun.total_amount ?? remun.totalAmount,
                        "€0"
                      );
                      const grossEarnings = formatCurrency(
                        remun.gross_earnings ?? remun.grossEarning,
                        "€0"
                      );
                      const taxDeductions =
                        remun.tax_deductions !== undefined &&
                          remun.tax_deductions !== null
                          ? formatCurrency(remun.tax_deductions, "€0")
                          : formatCurrency(remun.taxDeduction, "€0");
                      const netEarnings = formatCurrency(
                        remun.net_earnings ?? remun.netEarnings,
                        "€0"
                      );
                      const bonus = formatCurrency(remun.bonus, "€0");
                      const paidAtOrDate =
                        remun.paid_at || "-";
                      const status = remun.status.charAt(0).toUpperCase() + remun.status.slice(1) || "-";
                      const invoiceUrl = remun.invoice_path;

                      return (
                        <tr className="dbt-table-row" key={remun.id || idx}>
                          <td className="dbt4-pad-left dbt4-sno-text">
                            {/* {invoiceNo} */}
                            {invoiceNo?.replace(/\.pdf$/i, "")}
                          </td>
                          <td>{dateTime}</td>
                          <td>{sessions}</td>
                          <td>{totalAmount}</td>
                          <td>{grossEarnings}</td>
                          <td>{taxDeductions}</td>
                          <td>{netEarnings}</td>
                          <td>{bonus}</td>
                          <td>{paidAtOrDate}</td>
                          <td>
                            <span
                              className={`status ${String(status)
                                .toLowerCase()
                                .replace(/\s+/g, "-")}`}
                            >
                              {status}
                            </span>
                          </td>
                          {/* <td>
                            <a
                              href={invoiceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="earnig-view-btn"
                            >
                              View
                            </a>
                          </td> */}

                          <td>
                            <a
                              href={`${Base_image_url}${invoiceUrl}` || undefined}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`earnig-view-btn ${!invoiceUrl ? "disabled" : ""}`}
                              onClick={(e) => {
                                if (!invoiceUrl) e.preventDefault();
                              }}
                              aria-disabled={!invoiceUrl}
                            >
                              View
                            </a>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {displayRemun.length > 0 && displayRemunTotalPages > 0 && (
              <Pagination
                currentPage={remunPage}
                totalPages={displayRemunTotalPages}
                totalRecords={displayRemun.length}
                hasData={displayRemun.length > 0}
                onPageChange={handleRemunPageChange}
              />
            )}
          </div>
        </div>
      </main>
    </>
  );
};

export default EarningReport;
