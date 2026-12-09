// Monthly Progress Report — v4 format (LOCKED, approved 17 Nov 2026).
// Layout matches the approved sample PDF exactly:
//   logo top · "Monthly Progress Report" · student + teacher + month
//   progress ONLY as from→to lines · attendance "X of Y classes"
//   footer "WhatsApp +1 917 722 5120 · quranhub.online · info@quranhub.online"
//   emerald/gold, soft cards. NO charts, NO graphs, NO percentages — ever.
//
// STATIC-EXPORT VERSION: this file is browser-safe (no fs — the old
// /api/reports/[id]/pdf route read public/logo.jpg with fs; the browser
// helper below fetches /logo.jpg instead). downloadReportPdf() renders
// the same document in the browser with @react-pdf/renderer and
// triggers a download — it replaces the dead PDF API route.
import React from "react";
import { Document, Image, Page, StyleSheet, Text, View, pdf } from "@react-pdf/renderer";
import { createClientBrowser } from "./supabase-browser";
import type { ProgressReport } from "./types";

const styles = StyleSheet.create({
  page: { padding: 40, fontFamily: "Helvetica", backgroundColor: "#ffffff" },
  sampleMark: {
    position: "absolute",
    top: 24,
    right: 24,
    color: "#b91c1c",
    fontSize: 16,
    fontWeight: "bold",
    letterSpacing: 2,
  },
  logoWrap: { alignItems: "center", marginBottom: 8 },
  logo: { width: 96, height: 96, borderRadius: 48 },
  title: {
    textAlign: "center",
    fontSize: 26,
    fontWeight: "bold",
    color: "#065f46",
    marginTop: 8,
    marginBottom: 4,
  },
  rule: { height: 3, backgroundColor: "#d4a017", marginVertical: 12, borderRadius: 2 },
  row: { flexDirection: "row", marginBottom: 6 },
  label: { width: 90, fontSize: 12, color: "#6b7280" },
  value: { fontSize: 12, color: "#111827", fontWeight: "bold" },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "bold",
    color: "#065f46",
    marginTop: 16,
    marginBottom: 8,
    textDecoration: "underline",
  },
  card: {
    backgroundColor: "#ecfdf5",
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
    border: "1pt solid #d1fae5",
  },
  lineLabel: { fontSize: 12, color: "#065f46", fontWeight: "bold", marginBottom: 2 },
  lineText: { fontSize: 13, color: "#111827" },
  attendance: { fontSize: 14, fontWeight: "bold", color: "#111827", marginTop: 10 },
  note: { fontSize: 11, color: "#4b5563", marginTop: 8, lineHeight: 1.5 },
  footer: {
    marginTop: 24,
    paddingTop: 12,
    borderTop: "1pt solid #d1fae5",
    textAlign: "center",
    fontSize: 11,
    color: "#065f46",
    fontWeight: "bold",
  },
});

export function ReportDocument({
  report,
  studentName,
  teacherName,
  logoDataUri,
  sample = false,
}: {
  report: ProgressReport;
  studentName: string;
  teacherName: string;
  logoDataUri: string;
  sample?: boolean;
}) {
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {sample ? <Text style={styles.sampleMark}>SAMPLE</Text> : null}
        <View style={styles.logoWrap}>
          <Image src={logoDataUri} style={styles.logo} />
        </View>
        <Text style={styles.title}>Monthly Progress Report</Text>
        <View style={styles.rule} />
        <View style={styles.row}>
          <Text style={styles.label}>Student</Text>
          <Text style={styles.value}>{studentName}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Teacher</Text>
          <Text style={styles.value}>{teacherName}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Month</Text>
          <Text style={styles.value}>{report.month_label}</Text>
        </View>

        <Text style={styles.sectionTitle}>Progress this month</Text>
        {report.progress_lines.map((line, i) => (
          <View key={i} style={styles.card}>
            <Text style={styles.lineLabel}>{line.label}</Text>
            <Text style={styles.lineText}>
              from {line.from} to {line.to}
            </Text>
          </View>
        ))}

        <Text style={styles.attendance}>
          Attendance: {report.attended} of {report.total} classes
        </Text>
        {report.note ? <Text style={styles.note}>{report.note}</Text> : null}
        <Text style={styles.note}>
          A short monthly update for parents — more detail any time on WhatsApp.
        </Text>
        <Text style={styles.footer}>
          WhatsApp +1 917 722 5120 · quranhub.online · info@quranhub.online
        </Text>
      </Page>
    </Document>
  );
}

/** Filename for a report PDF, same as the old /api/reports/[id]/pdf route. */
export function reportPdfFilename(studentName: string, month: string): string {
  return `QuranHub-Report-${studentName.replace(/[^A-Za-z0-9]+/g, "-")}-${month}.pdf`;
}

/** Load the public logo as a data URI (the browser cannot read files with fs). */
async function logoDataUriBrowser(): Promise<string> {
  const res = await fetch("/logo.jpg");
  if (!res.ok) throw new Error("Could not load the QuranHub logo.");
  const blob = await res.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("Could not read the QuranHub logo."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Download one report as a PDF, rendered in the browser (replaces
 * GET /api/reports/[id]/pdf). Loads the report + student + teacher
 * names through the browser client under the signed-in user's RLS
 * policies; throws with a user-facing message when the report cannot
 * be seen. Accepts either a report id or a full report row (callers
 * that already have the row — e.g. ProgressCard — pass it directly).
 */
export async function downloadReportPdf(
  reportIdOrRow: string | ProgressReport,
): Promise<void> {
  const supabase = createClientBrowser();
  let report: ProgressReport;
  if (typeof reportIdOrRow === "string") {
    const { data, error } = await supabase
      .from("progress_reports")
      .select("*")
      .eq("id", reportIdOrRow)
      .single();
    if (error || !data) throw new Error("Report not found");
    report = data as ProgressReport;
  } else {
    report = reportIdOrRow;
  }

  const { data: student } = await supabase
    .from("students")
    .select("full_name")
    .eq("id", report.student_id)
    .single();
  const studentName = (student as { full_name?: string } | null)?.full_name ?? "Student";

  let teacherName = "QuranHub Teacher";
  const { data: teacherProfile } = await supabase
    .from("profiles")
    .select("full_name")
    .eq("id", report.teacher_id)
    .single();
  if (teacherProfile) teacherName = (teacherProfile as { full_name: string }).full_name;

  const logoDataUri = await logoDataUriBrowser();
  const blob = await pdf(
    ReportDocument({ report, studentName, teacherName, logoDataUri }),
  ).toBlob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = reportPdfFilename(studentName, report.month);
  a.click();
  URL.revokeObjectURL(url);
}
