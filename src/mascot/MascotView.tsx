import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";

import type { MascotController } from "./MascotController";
import { MASCOT_VIEW_BOX, getPoseHtml, type PoseId } from "./poses";

const FADE_MS = 220;
const POINTER_RANGE_PX = 420;

const KEYFRAMES = `
@keyframes mochi-mascot-in{from{opacity:0}to{opacity:1}}
@keyframes mochi-mascot-out{from{opacity:1}to{opacity:0}}
@keyframes mochi-mascot-breathe{0%,100%{transform:scale(1,1)}50%{transform:scale(0.988,1.045)}}
@keyframes mochi-mascot-pop-a{0%{transform:scale(1)}35%{transform:scale(1.14,0.9)}70%{transform:scale(0.95,1.08)}100%{transform:scale(1)}}
@keyframes mochi-mascot-pop-b{0%{transform:scale(1)}35%{transform:scale(1.14,0.9)}70%{transform:scale(0.95,1.08)}100%{transform:scale(1)}}
`;

type Phase = "steady" | "in" | "out";

interface LayerProps {
  pose: PoseId;
  phase: Phase;
  rigRef: (element: SVGGElement | null) => void;
}

function PoseLayer({ pose, phase, rigRef }: LayerProps) {
  const style: CSSProperties | undefined = phase === "in" ? { animation: `mochi-mascot-in ${FADE_MS}ms ease-out both` } : phase === "out" ? { animation: `mochi-mascot-out ${FADE_MS}ms ease-in both` } : undefined;

  return <g ref={pose === "idle" ? rigRef : undefined} style={style} dangerouslySetInnerHTML={{ __html: getPoseHtml(pose) }} />;
}

interface MascotViewProps {
  controller: MascotController;
  className?: string;
  label?: string;
  /** Mata mengikuti pointer di dalam window ini. Jangan dipakai di window click-through seperti Island. */
  trackPointer?: boolean;
  /** Klik pada mascot memicu reaksi. */
  interactive?: boolean;
}

export default function MascotView({ controller, className, label = "Mochi", trackPointer = false, interactive = false }: MascotViewProps) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  const hostRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<PoseId>(snapshot.pose);
  const [leaving, setLeaving] = useState<PoseId | null>(null);

  // Pose berganti: pose lama dipertahankan sebentar untuk crossfade (disetel saat render, sebelum paint).
  if (snapshot.pose !== shown) {
    setShown(snapshot.pose);
    setLeaving(snapshot.motion ? shown : null);
  }

  useEffect(() => {
    if (leaving === null) return;

    const id = window.setTimeout(() => setLeaving(null), FADE_MS + 40);

    return () => window.clearTimeout(id);
  }, [leaving, shown]);

  const attachRig = useCallback(
    (element: SVGGElement | null) => {
      controller.attachRig(element);
    },
    [controller],
  );

  useEffect(() => {
    if (!trackPointer || !snapshot.motion) return;

    let frame = 0;
    let pointerX = 0;
    let pointerY = 0;

    const flush = () => {
      frame = 0;

      const host = hostRef.current;

      if (!host) return;

      const rect = host.getBoundingClientRect();

      controller.setGaze((pointerX - (rect.left + rect.width / 2)) / POINTER_RANGE_PX, (pointerY - (rect.top + rect.height * 0.55)) / POINTER_RANGE_PX);
    };

    const onMove = (event: PointerEvent) => {
      pointerX = event.clientX;
      pointerY = event.clientY;

      if (!frame) frame = requestAnimationFrame(flush);
    };

    const onLeave = () => controller.setGaze(0, 0);

    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("mouseleave", onLeave);

    return () => {
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("mouseleave", onLeave);

      if (frame) cancelAnimationFrame(frame);
    };
  }, [controller, trackPointer, snapshot.motion]);

  const current = snapshot.pose;
  const fading = leaving !== null && leaving !== current;
  const breathing = snapshot.motion && current !== "peek";
  const breatheMs = current === "sleep" ? 4_200 : 3_200;
  const pop = snapshot.motion && snapshot.pulse > 0 ? `mochi-mascot-pop-${snapshot.pulse % 2 === 0 ? "a" : "b"} 420ms ease-out` : undefined;

  return (
    <div ref={hostRef} className={className} onClick={interactive ? () => controller.react("interact") : undefined}>
      <div className="h-full w-full" style={{ transformOrigin: "50% 100%", animation: pop }}>
        <div className="h-full w-full" style={{ transformOrigin: "50% 100%", animation: breathing ? `mochi-mascot-breathe ${breatheMs}ms ease-in-out infinite` : undefined }}>
          <svg viewBox={MASCOT_VIEW_BOX} role="img" aria-label={label} className="h-full w-full overflow-visible">
            <style>{KEYFRAMES}</style>

            {fading && leaving !== null && <PoseLayer key={leaving} pose={leaving} phase="out" rigRef={attachRig} />}

            <PoseLayer key={current} pose={current} phase={fading ? "in" : "steady"} rigRef={attachRig} />
          </svg>
        </div>
      </div>
    </div>
  );
}