export const timeFormat = (timeStr?: string | null) => {
  if (!timeStr) return "—";

  try {
    let cleanTime = timeStr;

    if (cleanTime.includes("T")) {
      try {
        const d = new Date(cleanTime);

        if (!isNaN(d.getTime())) {
          const h = String(d.getHours()).padStart(2, "0");
          const m = String(d.getMinutes()).padStart(2, "0");
          const s = String(d.getSeconds()).padStart(2, "0");

          return `${h}:${m}:${s}`;
        }
      } catch {}

      const timePart = cleanTime.split("T")[1];

      if (timePart) {
        cleanTime = timePart.split(".")[0].split("Z")[0];
      }
    }

    const [hourStr, minuteStr, secondStr] = cleanTime.split(":");

    const hour = parseInt(hourStr, 10);

    if (isNaN(hour)) return timeStr;

    const h = String(hour).padStart(2, "0");
    const m = minuteStr ? minuteStr.padStart(2, "0") : "00";
    const s = secondStr ? secondStr.padStart(2, "0") : "00";

    return `${h}:${m}:${s}`;
  } catch (e) {
    return timeStr;
  }
};