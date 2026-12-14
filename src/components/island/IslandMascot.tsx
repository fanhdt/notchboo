import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";

import MascotView from "../../mascot/MascotView";
import { useMascotController } from "../../mascot/useMascotController";

type CursorMoved = { dx: number; dy: number };

type IslandMascotProps = {
  peeking?: boolean;
  focusRunning?: boolean;
};

// Window Island bersifat click-through, jadi arah pandang berasal dari event Rust `cursor-moved`.
// Pada ukuran kecil, gerak mata diperbesar sedikit dan gerak tangan idle dimatikan.
const ISLAND_OPTIONS = { ambient: false, gazeStrength: 1.5 } as const;

export default function IslandMascot({ peeking = false, focusRunning = false }: IslandMascotProps) {
  const controller = useMascotController(ISLAND_OPTIONS);

  useEffect(() => {
    controller.setContext({ peeking, focusRunning });
  }, [controller, peeking, focusRunning]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    listen<CursorMoved>("cursor-moved", ({ payload }) => {
      if (active) controller.setGaze(payload.dx, payload.dy);
    })
      .then((stopListening) => {
        if (active) {
          unlisten = stopListening;
        } else {
          stopListening();
        }
      })
      .catch((error) => {
        if (active) console.error("[Mascot] Gagal memasang listener cursor:", error);
      });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [controller]);

  return <MascotView controller={controller} label="Mochi" className={`h-7 w-7 shrink-0 transition-transform duration-300 ${peeking ? "translate-y-1" : ""}`} />;
}