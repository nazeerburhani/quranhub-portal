// WhatsApp one-tap share (wa.me) — the approved free route for sending reports
// to parents (spec Q4, recommended option). No Business API, no setup, no cost.
// The parent opens WhatsApp with a prefilled message + the report PDF link.
export function waLink(phone: string, message: string): string {
  const digits = phone.replace(/[^\d]/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function reportWhatsAppMessage(opts: {
  studentName: string;
  monthLabel: string;
  reportUrl: string;
}): string {
  return (
    `Assalamu alaikum! Here is the Monthly Progress Report for ${opts.studentName} ` +
    `(${opts.monthLabel}) from QuranHub Online Quran Academy.\n\n` +
    `Download the PDF here: ${opts.reportUrl}\n\n` +
    `Any questions, just reply here — WhatsApp +1 917 722 5120 · quranhub.online`
  );
}

/** The academy's WhatsApp number (public, from the website). */
export const ACADEMY_WHATSAPP = "+1 917 722 5120";
