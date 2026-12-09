// Interactive whiteboard (tldraw) with live sync over Supabase Realtime.
//
// Channel: `classroom-<id>-board`
//   event "board"            -> full store snapshot (throttled ~500ms on change)
//   event "board-sync-request" -> a newcomer asks for the current snapshot
//   event "cursor"           -> live cursor position (+ spotlight flag)
//
// tldraw already provides: select, draw pen, text, shapes, highlighter (draw
// with a transparent colour), sticky notes, eraser, undo/redo, clear.
// Custom tools on top: Stamp (✓ / ★ / ✗), Vanishing Pen (a shape that deletes
// itself after 5 seconds), Spotlight (a gold ring following the presenter's
// cursor), and Save snapshot (SVG + PNG download).
//
// The student is read-only unless the teacher enables "student can draw".
// Save snapshot (P1 #11) downloads the board as SVG + PNG AND stores the
// PNG as a class document, so it survives the lesson and shows in the
// Documents tab.
//
// Board persistence (C1): the latest board is also saved to the
// `whiteboard_snapshots` table (migration 004 — one row per class) from
// the teacher's client, debounced while drawing and once on leave. When
// the board opens, a newcomer first asks the live channel for the board;
// if no live peer answers within ~2s, the saved snapshot is loaded from
// the DB instead — so the board survives after everyone leaves. The
// teacher's store receives every live update (including a student's
// drawings), so the teacher's saved copy is the whole board.
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Tldraw, getSnapshot, loadSnapshot, type Editor, type TLStoreSnapshot } from "@tldraw/tldraw";
import "tldraw/tldraw.css";
import { createClientBrowser } from "@/lib/supabase-browser";

interface WhiteboardProps {
  classId: string;
  userId: string;
  userName: string;
  isTeacher: boolean;
  /** Student may draw only when the teacher allows it. Teachers always can. */
  canDraw: boolean;
  /** C5 — transparent canvas: the board draws OVER the lesson/document
   *  underneath instead of hiding it behind a white sheet. Used by the
   *  Annotate overlays in the Lesson and Documents tabs. The main
   *  Whiteboard tab keeps its white canvas (transparent not passed). */
  transparent?: boolean;
}

interface RemoteCursor {
  x: number; // fraction of the board width (0..1)
  y: number; // fraction of the board height (0..1)
  name: string;
  spotlight: boolean;
  at: number;
}

type StampMark = "✓" | "★" | "✗";

const STAMP_COLOR: Record<StampMark, "green" | "yellow" | "red"> = {
  "✓": "green",
  "★": "yellow",
  "✗": "red",
};

export default function Whiteboard({ classId, userId, userName, isTeacher, canDraw, transparent = false }: WhiteboardProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClientBrowser>["channel"]> | null>(null);
  const applyingRef = useRef(false);
  const lastSentRef = useRef("");
  const lastReceivedRef = useRef("");
  const broadcastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const knownShapeIdsRef = useRef<Set<string>>(new Set());
  const lastCursorSentRef = useRef(0);
  // C1 — DB persistence: did a live peer answer the sync request, and
  // did we already restore the saved snapshot this mount?
  const liveBoardReceivedRef = useRef(false);
  const restoredRef = useRef(false);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [spotlightOn, setSpotlightOn] = useState(false);
  const [vanishingOn, setVanishingOn] = useState(false);
  // The store listener is registered once at mount, so the toggle must be
  // read through a ref — state captured in the closure would go stale.
  const vanishingRef = useRef(false);
  useEffect(() => {
    vanishingRef.current = vanishingOn;
  }, [vanishingOn]);
  const [remoteCursors, setRemoteCursors] = useState<Record<string, RemoteCursor>>({});
  const [localCursor, setLocalCursor] = useState<{ x: number; y: number } | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed">("idle");

  const editable = isTeacher || canDraw;

  const sendSnapshot = useCallback(() => {
    const editor = editorRef.current;
    const channel = channelRef.current;
    if (!editor || !channel) return;
    const snap = getSnapshot(editor.store);
    const json = JSON.stringify(snap);
    if (json === lastSentRef.current) return;
    lastSentRef.current = json;
    void channel.send({
      type: "broadcast",
      event: "board",
      payload: { snapshot: snap, from: userId },
    });
  }, [userId]);

  const scheduleBroadcast = useCallback(() => {
    if (broadcastTimerRef.current) clearTimeout(broadcastTimerRef.current);
    broadcastTimerRef.current = setTimeout(sendSnapshot, 500);
  }, [sendSnapshot]);

  // C1 — persist the board to the DB (teacher only: the write RLS
  // policy allows the teacher of the class or the admin, and the
  // teacher's store holds every live update). Debounced while drawing;
  // called directly once on leave.
  const persistSnapshot = useCallback(() => {
    if (!isTeacher) return;
    const editor = editorRef.current;
    if (!editor) return;
    const snap = getSnapshot(editor.store);
    const supabase = createClientBrowser();
    void supabase.from("whiteboard_snapshots").upsert({
      class_id: classId,
      snapshot: snap,
      updated_by: userId,
    });
  }, [classId, isTeacher, userId]);

  const schedulePersist = useCallback(() => {
    if (!isTeacher) return;
    if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
    persistTimerRef.current = setTimeout(persistSnapshot, 2000);
  }, [isTeacher, persistSnapshot]);

  // C1 — restore the saved board when nobody live answers the sync
  // request. Only when the local board is still empty, so a live board
  // that arrives late still wins.
  const restoreFromDatabase = useCallback(() => {
    if (liveBoardReceivedRef.current || restoredRef.current) return;
    restoredRef.current = true;
    const supabase = createClientBrowser();
    void supabase
      .from("whiteboard_snapshots")
      .select("snapshot")
      .eq("class_id", classId)
      .maybeSingle()
      .then(({ data }) => {
        const snap = (data as { snapshot?: TLStoreSnapshot } | null)?.snapshot;
        if (!snap) return;
        const editor = editorRef.current;
        if (!editor) return;
        if (editor.getCurrentPageShapeIds().size > 0) return;
        applyingRef.current = true;
        try {
          loadSnapshot(editor.store, snap);
          lastReceivedRef.current = JSON.stringify(snap);
        } catch {
          // A snapshot from a mismatched editor version is ignored.
        } finally {
          applyingRef.current = false;
        }
      });
  }, [classId]);

  const applySnapshot = useCallback(
    (snapshot: TLStoreSnapshot, from: string) => {
      const editor = editorRef.current;
      if (!editor || from === userId) return;
      const json = JSON.stringify(snapshot);
      if (json === lastReceivedRef.current || json === lastSentRef.current) return;
      lastReceivedRef.current = json;
      liveBoardReceivedRef.current = true;
      applyingRef.current = true;
      try {
        loadSnapshot(editor.store, snapshot);
      } catch {
        // A snapshot from a mismatched editor version is ignored, not fatal.
      } finally {
        applyingRef.current = false;
      }
    },
    [userId],
  );

  // --- Realtime channel -------------------------------------------------
  useEffect(() => {
    const supabase = createClientBrowser();
    const channel = supabase.channel(`classroom-${classId}-board`);
    channelRef.current = channel;

    channel
      .on("broadcast", { event: "board" }, ({ payload }) => {
        const p = payload as { snapshot?: TLStoreSnapshot; from?: string };
        if (p.snapshot && p.from) applySnapshot(p.snapshot, p.from);
      })
      .on("broadcast", { event: "board-sync-request" }, ({ payload }) => {
        const p = payload as { from?: string };
        if (p.from && p.from !== userId) sendSnapshot();
      })
      .on("broadcast", { event: "cursor" }, ({ payload }) => {
        const p = payload as { userId?: string; name?: string; x?: number; y?: number; spotlight?: boolean };
        if (!p.userId || p.userId === userId || typeof p.x !== "number" || typeof p.y !== "number") return;
        setRemoteCursors((prev) => ({
          ...prev,
          [p.userId as string]: {
            x: p.x as number,
            y: p.y as number,
            name: p.name ?? "Guest",
            spotlight: !!p.spotlight,
            at: Date.now(),
          },
        }));
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void channel.send({
            type: "broadcast",
            event: "board-sync-request",
            payload: { from: userId },
          });
        }
      });

    return () => {
      persistSnapshot();
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [classId, userId, applySnapshot, sendSnapshot, persistSnapshot]);

  // Drop stale remote cursors.
  useEffect(() => {
    const timer = setInterval(() => {
      const cutoff = Date.now() - 4000;
      setRemoteCursors((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const [id, c] of Object.entries(next)) {
          if (c.at < cutoff) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  // --- Editor setup -----------------------------------------------------
  const handleMount = useCallback(
    (editor: Editor) => {
      editorRef.current = editor;
      editor.updateInstanceState({ isReadonly: !editable });
      knownShapeIdsRef.current = new Set(
        [...editor.getCurrentPageShapeIds()].map((id) => id.toString()),
      );

      editor.store.listen(
        (entry: {
          changes: { added: Record<string, { id: string }> };
        }) => {
          if (applyingRef.current) return;
          // Vanishing Pen: anything created while it is on deletes itself
          // after 5 seconds.
          if (vanishingRef.current) {
            const addedIds = Object.keys(entry.changes.added ?? {});
            for (const id of addedIds) {
              if (knownShapeIdsRef.current.has(id)) continue;
              setTimeout(() => {
                try {
                  editor.deleteShapes([id as never]);
                } catch {
                  /* shape already gone */
                }
              }, 5000);
            }
          }
          knownShapeIdsRef.current = new Set(
            [...editor.getCurrentPageShapeIds()].map((id) => id.toString()),
          );
          scheduleBroadcast();
          schedulePersist();
        },
        { scope: "document", source: "user" },
      );

      // C1 — if no live peer answers the sync request, restore the
      // saved board from the DB (2s grace for a live answer).
      setTimeout(restoreFromDatabase, 2000);
    },
    [editable, scheduleBroadcast, schedulePersist, restoreFromDatabase],
  );

  // Read-only follows the teacher's "student can draw" switch live.
  useEffect(() => {
    editorRef.current?.updateInstanceState({ isReadonly: !editable });
  }, [editable]);

  // --- Custom tools -----------------------------------------------------
  const insertStamp = (mark: StampMark) => {
    const editor = editorRef.current;
    if (!editor || !editable) return;
    const center = editor.getViewportPageBounds().center;
    editor.createShape({
      type: "text",
      x: center.x - 18,
      y: center.y - 24,
      props: { text: mark, size: "xl", color: STAMP_COLOR[mark] },
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) {
      setLocalCursor(null);
      return;
    }
    setLocalCursor({ x, y });
    const now = Date.now();
    if (now - lastCursorSentRef.current < 120) return;
    lastCursorSentRef.current = now;
    void channelRef.current?.send({
      type: "broadcast",
      event: "cursor",
      payload: { userId, name: userName, x, y, spotlight: isTeacher && spotlightOn },
    });
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const saveSnapshot = async () => {
    const editor = editorRef.current;
    if (!editor) return;
    setSaveState("saving");
    try {
      const ids = [...editor.getCurrentPageShapeIds()];
      const svg = await editor.getSvg(ids, { background: true });
      if (!svg) throw new Error("No board content to export");
      const svgText = new XMLSerializer().serializeToString(svg);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      downloadBlob(new Blob([svgText], { type: "image/svg+xml" }), `whiteboard-${classId}-${stamp}.svg`);
      // PNG as well (best-effort: rasterise the exported SVG).
      let pngBlob: Blob | null = null;
      try {
        const svgUrl = URL.createObjectURL(new Blob([svgText], { type: "image/svg+xml" }));
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error("SVG rasterise failed"));
          img.src = svgUrl;
        });
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || 1200;
        canvas.height = img.naturalHeight || 800;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("No canvas context");
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(svgUrl);
        pngBlob = await new Promise<Blob | null>((resolve) => {
          canvas.toBlob((blob) => resolve(blob), "image/png");
        });
        if (pngBlob) downloadBlob(pngBlob, `whiteboard-${classId}-${stamp}.png`);
      } catch {
        // SVG already downloaded — a failed PNG is not fatal.
      }
      // P1 #11 — store the snapshot with the class so it survives the
      // lesson: upload the PNG to the attachments bucket and register it
      // as a class document directly in Supabase (the old POST
      // /api/class-documents route is gone in the static build). It then
      // shows in the Documents tab (and the parent can open it there
      // after class). A failed upload does not undo the local downloads
      // above.
      if (pngBlob) {
        try {
          const supabase = createClientBrowser();
          const path = `class-docs/class-${classId}/whiteboard-${stamp}.png`;
          const { error: upErr } = await supabase.storage
            .from("attachments")
            .upload(path, pngBlob, { contentType: "image/png" });
          if (upErr) throw upErr;
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (!user) throw new Error("Not signed in.");
          const { error } = await supabase.from("class_documents").insert({
            class_id: classId,
            name: `Whiteboard snapshot — ${new Date().toLocaleString("en-GB", {
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}`,
            storage_path: path,
            mime_type: "image/png",
            size_bytes: pngBlob.size,
            uploaded_by: user.id,
          });
          if (error) throw error;
        } catch {
          // Local downloads already happened — the snapshot is not lost.
        }
      }
      setSaveState("saved");
    } catch {
      setSaveState("failed");
    } finally {
      setTimeout(() => setSaveState("idle"), 3000);
    }
  };

  return (
    <div className={`flex h-full flex-col${transparent ? " whiteboard-transparent" : ""}`}>
      {/* C5 — tldraw paints its canvas white (.tl-background); make it
        transparent so the lesson/document underneath shows through.
        Scoped to this board only — the main Whiteboard tab stays white. */}
      {transparent ? (
        <style>{`.whiteboard-transparent .tl-background { background-color: transparent !important; }`}</style>
      ) : null}
      {/* Custom toolbar — on top of tldraw's built-ins. */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-white px-2 py-2">
        <span className="mr-1 text-xs font-semibold text-slate-500">Tools:</span>
        {(["✓", "★", "✗"] as StampMark[]).map((mark) => (
          <button
            key={mark}
            type="button"
            onClick={() => insertStamp(mark)}
            disabled={!editable}
            title={`Stamp ${mark === "✓" ? "correct" : mark === "★" ? "star" : "wrong"}`}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-sm font-bold text-slate-700 hover:bg-emerald-50 disabled:opacity-40"
          >
            {mark}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setVanishingOn((v) => !v)}
          disabled={!editable}
          title="Vanishing Pen — what you draw disappears after 5 seconds"
          className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
            vanishingOn
              ? "border-gold-500 bg-gold-100 text-gold-700"
              : "border-slate-200 bg-white text-slate-700 hover:bg-emerald-50"
          } disabled:opacity-40`}
        >
          Vanishing Pen {vanishingOn ? "on" : "off"}
        </button>
        {isTeacher ? (
          <button
            type="button"
            onClick={() => setSpotlightOn((v) => !v)}
            title="Spotlight — a gold ring follows your cursor so the student sees where you point"
            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
              spotlightOn
                ? "border-gold-500 bg-gold-100 text-gold-700"
                : "border-slate-200 bg-white text-slate-700 hover:bg-emerald-50"
            }`}
          >
            Spotlight {spotlightOn ? "on" : "off"}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void saveSnapshot()}
          disabled={saveState === "saving"}
          className="ml-auto rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-emerald-50 disabled:opacity-40"
        >
          {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved ✓ (in Documents)" : saveState === "failed" ? "Save failed — retry" : "Save snapshot"}
        </button>
      </div>

      <div
        ref={containerRef}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setLocalCursor(null)}
        className="relative min-h-[420px] flex-1"
      >
        <Tldraw persistenceKey={`classroom-${classId}`} onMount={handleMount} />

        {/* Live cursors + spotlight rings (overlay, pointer-events none). */}
        {Object.entries(remoteCursors).map(([id, c]) =>
          c.spotlight ? (
            <div
              key={id}
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-gold-500"
              style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: 56, height: 56 }}
              title={c.name}
            />
          ) : (
            <div
              key={id}
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}
            >
              <span className="block h-3 w-3 rounded-full border-2 border-white bg-emerald-600" />
              <span className="ml-2 rounded bg-emerald-700 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                {c.name}
              </span>
            </div>
          ),
        )}
        {isTeacher && spotlightOn && localCursor ? (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-gold-500"
            style={{ left: `${localCursor.x * 100}%`, top: `${localCursor.y * 100}%`, width: 56, height: 56 }}
          />
        ) : null}
        {!editable ? (
          <p className="pointer-events-none absolute bottom-2 left-2 z-10 rounded bg-white/90 px-2 py-1 text-xs text-slate-500">
            Read-only — the teacher can let you draw.
          </p>
        ) : null}
      </div>
    </div>
  );
}
