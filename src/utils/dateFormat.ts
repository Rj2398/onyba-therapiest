export const formatDate = (
  date: string | Date | null | undefined
): string => {
  if (!date) return "—";

  // Handle date range: Dec 02 - Dec 31, 2026
  const rangeMatch =
    typeof date === "string" &&
    date.match(
      /^([A-Za-z]{3})\s+(\d{1,2})\s*-\s*([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})$/
    );

  if (rangeMatch) {
    const [, startMonth, startDay, endMonth, endDay, year] = rangeMatch;

    return `${startMonth} ${startDay} - ${endMonth} ${endDay}, ${year}`;
  }

  // Handle normal dates
  let parsedDate: Date;

  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const [year, month, day] = date.split("-").map(Number);
    parsedDate = new Date(year, month - 1, day);
  } else {
    parsedDate = new Date(date);
  }

  if (isNaN(parsedDate.getTime())) return "—";

  return parsedDate.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};