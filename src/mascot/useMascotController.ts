import { useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";

import { useSettings } from "../hooks/useSettings";
import { MascotController, type MascotOptions } from "./MascotController";

/**
 * Membuat satu MascotController untuk komponen pemanggil dan menjaga siklus hidupnya.
 * Animasi mengikuti pengaturan `appearance.animationsEnabled` dan preferensi reduced-motion sistem.
 * Controller dihentikan saat window tidak terlihat.
 */
export function useMascotController(options: MascotOptions = {}): MascotController {
  const [controller] = useState(() => new MascotController(options));

  const { settings } = useSettings();
  const reducedMotion = useReducedMotion();
  const motion = (settings?.appearance.animationsEnabled ?? true) && !reducedMotion;

  useEffect(() => {
    const syncVisibility = () => {
      controller.setContext({ visible: !document.hidden });
    };

    controller.connect();
    syncVisibility();

    document.addEventListener("visibilitychange", syncVisibility);

    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
      controller.disconnect();
    };
  }, [controller]);

  useEffect(() => {
    controller.setContext({ motion });
  }, [controller, motion]);

  return controller;
}