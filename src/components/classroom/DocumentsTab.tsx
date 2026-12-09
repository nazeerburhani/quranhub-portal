// Document tab (P2 #15): the teacher shares a file as a document in the
// classroom — upload a PDF or image, the class opens it here in a viewer
// with the Annotate overlay (same pattern as the Lesson tab).
// Files live in the `attachments` Storage bucket
// (path `class-docs/<classId>/…`); metadata lives in `class_documents`
// (migration 005). 10 MB per file — the Storage free tier is 1 GB total.
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser } from "@/lib/session-browser";
import Whiteboard from "./Whiteboard";
import type { ClassDocument } from "@/lib/types";

const MAX_DOC_BYTES = 10 * 1024 * 1024;

/** The old /api/class-documents mayUseClass check, run in the browser. */
async function mayUseClass(userId: string, role: string, classId: string): Promise<boolean> {
  if (role === "admin") return true;
  const supabase = createClientBrowser();
  const { data: cls } = await supabase
    .from("classes")
    .select("teacher_id, student_id")
    .eq("id", classId)
    .maybeSingle();
  if (!cls) return false;
  if (role === "teacher") return (cls as { teacher_id: string }).teacher_id === userId;
  if (role === "parent") {
    const { data: student } = await supabase
      .from("students")
      .select("parent_id")
      .eq("id", (cls as { student_id: string }).student_id)
      .maybeSingle();
    return (student as { parent_id?: string } | null)?.parent_id === userId;
  }
  return false;
}

interface DocumentsTabProps {
  classId: string;
  userId: string;
  userName: string;
  isTeacher: boolean;
  canDraw: boolean;
}

export default function DocumentsTab({ classId, userId, userName, isTeacher, canDraw }: DocumentsTabProps) {
  const [docs, setDocs] = useState<ClassDocument[]>([]);
  const [selected, setSelected] = useState<ClassDocument | null>(null);
  const [viewUrl, setViewUrl] = useState<string | null>(null);
  const [annotate, setAnnotate] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in.");
      if (!(await mayUseClass(user.id, user.role, classId))) {
        throw new Error("You are not part of this class");
      }
      const supabase = createClientBrowser();
      const { data, error } = await supabase
        .from("class_documents")
        .select("*")
        .eq("class_id", classId)
        .order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      setDocs((data ?? []) as ClassDocument[]);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load documents");
    } finally {
      setLoading(false);
    }
  }, [classId]);

  useEffect(() => {
    load();
  }, [load]);

  // Sign the selected document's storage path on demand (the bucket is
  // private — paths are never public links).
  useEffect(() => {
    if (!selected) {
      setViewUrl(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClientBrowser();
        const { data, error } = await supabase.storage
          .from("attachments")
          .createSignedUrl(selected.storage_path, 3600);
        if (!cancelled && !error && data) setViewUrl(data.signedUrl);
        else if (!cancelled) setError("Could not open this document.");
      } catch {
        if (!cancelled) setError("Could not open this document.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const upload = async (file: File) => {
    if (file.size > MAX_DOC_BYTES) {
      setError("That file is over the 10 MB limit — share a smaller file.");
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const supabase = createClientBrowser();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not signed in.");
      const safeName = file.name.replace(/[^A-Za-z0-9._-]+/g, "_");
      const path = `class-docs/${classId}/${user.id}/${Date.now()}-${safeName}`;
      const { error: upErr } = await supabase.storage.from("attachments").upload(path, file);
      if (upErr) throw new Error(upErr.message);
      // The old POST /api/class-documents — direct Supabase insert.
      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .single();
      const role = (profile as { role?: string } | null)?.role ?? "";
      if (!(await mayUseClass(user.id, role, classId))) {
        throw new Error("You are not part of this class");
      }
      const { data, error } = await supabase
        .from("class_documents")
        .insert({
          class_id: classId,
          name: file.name,
          storage_path: path,
          mime_type: file.type || null,
          size_bytes: file.size,
          uploaded_by: user.id,
        })
        .select("*")
        .single();
      if (error || !data) throw new Error(error?.message ?? "Could not save the document.");
      await load();
      setSelected(data as ClassDocument);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const remove = async (doc: ClassDocument) => {
    if (!window.confirm(`Remove "${doc.name}" from this class?`)) return;
    try {
      // The old DELETE /api/class-documents?id=… — direct Supabase
      // delete + best-effort Storage cleanup.
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in.");
      const supabase = createClientBrowser();
      const { data: existing } = await supabase
        .from("class_documents")
        .select("id, class_id, storage_path")
        .eq("id", doc.id)
        .maybeSingle();
      if (!existing) throw new Error("Document not found");
      if (!(await mayUseClass(user.id, user.role, (existing as { class_id: string }).class_id))) {
        throw new Error("You are not part of this class");
      }
      const { error } = await supabase.from("class_documents").delete().eq("id", doc.id);
      if (error) throw new Error(error.message);
      // Best-effort Storage cleanup — the row is gone either way.
      await supabase.storage
        .from("attachments")
        .remove([(existing as { storage_path: string }).storage_path])
        .catch(() => undefined);
      if (selected?.id === doc.id) setSelected(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove the document.");
    }
  };

  const isPdf = selected?.mime_type === "application/pdf" || selected?.name.toLowerCase().endsWith(".pdf");
  const isImage = (selected?.mime_type ?? "").startsWith("image/");

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <p className="text-xs font-semibold text-slate-500">Class documents</p>
        {isTeacher ? (
          <>
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void upload(file);
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              title="Upload a PDF or image to share in this class (max 10 MB)"
            >
              {uploading ? "Uploading…" : "＋ Upload PDF / image"}
            </button>
          </>
        ) : null}
        {selected && isTeacher ? (
          <button
            type="button"
            onClick={() => setAnnotate((a) => !a)}
            title="Draw over the document — the ink sits on top of the document, it does not hide it"
            className={`ml-auto rounded-lg border px-2.5 py-1 text-xs font-semibold ${
              annotate
                ? "border-gold-500 bg-gold-100 text-gold-700"
                : "border-slate-200 bg-white text-slate-700 hover:bg-emerald-50"
            }`}
          >
            {annotate ? "Annotate: on — hide" : "Annotate"}
          </button>
        ) : null}
      </div>

      {error ? (
        <p className="border-b border-red-100 bg-red-50 px-3 py-1.5 text-xs text-red-700">{error}</p>
      ) : null}

      {loading ? (
        <p className="p-4 text-sm text-slate-500">Loading documents…</p>
      ) : docs.length === 0 ? (
        <p className="p-4 text-sm text-slate-500">
          {isTeacher
            ? "No documents yet — upload a PDF or image to share it here, then annotate over it."
            : "Your teacher has not shared a document in this class yet."}
        </p>
      ) : (
        <div className="flex h-full flex-col">
          <div className="flex flex-wrap gap-1.5 border-b border-slate-100 px-3 py-2">
            {docs.map((d) => (
              <span key={d.id} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSelected(d)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                    selected?.id === d.id
                      ? "border-brand-600 bg-brand-50 text-brand-800"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  📄 {d.name}
                </button>
                {isTeacher ? (
                  <button
                    type="button"
                    onClick={() => void remove(d)}
                    title={`Remove ${d.name}`}
                    className="rounded-lg px-1.5 py-1 text-xs font-semibold text-red-600 hover:bg-red-50"
                  >
                    ✕
                  </button>
                ) : null}
              </span>
            ))}
          </div>
          {selected ? (
            <div className="relative min-h-[420px] flex-1">
              {viewUrl ? (
                isPdf ? (
                  <iframe
                    src={viewUrl}
                    title={selected.name}
                    className="absolute inset-0 h-full w-full border-0 bg-white"
                  />
                ) : isImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={viewUrl} alt={selected.name} className="absolute inset-0 h-full w-full object-contain bg-white" />
                ) : (
                  <p className="p-4 text-sm text-slate-600">
                    This file cannot be previewed here.{" "}
                    <a href={viewUrl} target="_blank" rel="noreferrer" className="font-semibold text-brand-700 underline">
                      Download {selected.name}
                    </a>
                  </p>
                )
              ) : (
                <p className="p-4 text-sm text-slate-500">Opening document…</p>
              )}
              {annotate ? (
                <div className="absolute inset-0 z-10">
                  <Whiteboard
                    classId={classId}
                    userId={userId}
                    userName={userName}
                    isTeacher={isTeacher}
                    canDraw={canDraw}
                    transparent
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <p className="p-4 text-sm text-slate-500">Pick a document above to open it.</p>
          )}
        </div>
      )}
    </div>
  );
}
