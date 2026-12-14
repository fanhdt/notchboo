import { MascotRig, NEUTRAL_FRAME, type RigFrame } from "./MascotRig";
import { isPoseAvailable, type PoseId, type StaticPoseId } from "./poses";

export type MascotEvent = "focus-started" | "focus-completed" | "task-completed" | "notification" | "interact" | "water-due" | "error" | "shock" | "busy";

export interface MascotContext {
  /** Island sedang mengintip dari tepi layar. */
  peeking: boolean;
  /** Sesi fokus sedang berjalan. */
  focusRunning: boolean;
  mediaPlaying: boolean;
  /** Animasi diizinkan (pengaturan aplikasi dan reduced-motion). */
  motion: boolean;
  /** Mascot terlihat oleh pengguna. */
  visible: boolean;
}

export interface MascotOptions {
  /** Gerakan tangan halus saat diam. Berguna hanya pada ukuran yang cukup besar. */
  ambient?: boolean;
  /** Pengali jangkauan gerak mata. */
  gazeStrength?: number;
}

export interface MascotSnapshot {
  readonly pose: PoseId;
  readonly pulse: number;
  readonly motion: boolean;
}

type Mood = "awake" | "drowsy" | "asleep";

const GAZE_X = 34;
const GAZE_Y = 18;
const GAZE_TAU_MS = 90;
const GAZE_EPSILON = 0.04;

const DROWSY_AFTER_MS = 20_000;
const SLEEP_AFTER_MS = 35_000;

const EXCURSION_DELAY_MS = [14_000, 32_000] as const;
const EXCURSION_HOLD_MS = [2_600, 4_200] as const;
const BLINK_DELAY_MS = [2_800, 6_500] as const;
const BLINK_MS = 150;

const WAVE_MS = 1_500;
const WAVE_LIFT = 170;
const WAVE_SHIFT = 24;
const WAVE_SWING_DEG = 18;

const AMBIENT_FRAME_MS = 33;
const AMBIENT_BOB = 5;

const SPAM_WINDOW_MS = 3_000;
const SPAM_COUNT = 4;

const EXCURSIONS: ReadonlyArray<{ pose: StaticPoseId; weight: number }> = [
  { pose: "happy", weight: 30 },
  { pose: "satisfied", weight: 20 },
  { pose: "serious", weight: 18 },
  { pose: "indifferent", weight: 18 },
  { pose: "cheer", weight: 8 },
];

const REACTIONS: Record<Exclude<MascotEvent, "interact">, { poses: readonly StaticPoseId[]; hold: number }> = {
  "focus-started": { poses: ["cheer"], hold: 2_200 },
  "focus-completed": { poses: ["satisfied"], hold: 4_000 },
  "task-completed": { poses: ["cheer"], hold: 3_000 },
  notification: { poses: ["notifyA", "notifyB"], hold: 3_200 },
  "water-due": { poses: ["thirsty"], hold: 4_200 },
  error: { poses: ["disconnect"], hold: 4_200 },
  shock: { poses: ["shocked"], hold: 2_400 },
  busy: { poses: ["loading"], hold: 3_000 },
};

const between = (range: readonly [number, number]) => range[0] + Math.random() * (range[1] - range[0]);

const clamp = (value: number) => (Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0);

const easeOut = (value: number) => 1 - (1 - value) ** 3;

const controllers = new Set<MascotController>();

/** Mengirim event ke seluruh mascot yang aktif di window ini. Komponen tidak perlu menyentuh SVG. */
export function dispatchMascotEvent(event: MascotEvent): void {
  for (const controller of controllers) {
    controller.react(event);
  }
}

/**
 * Satu-satunya pengendali state dan animasi mascot.
 * Berperan sebagai external store untuk React (useSyncExternalStore) dan menggerakkan elemen SVG lewat MascotRig.
 */
export class MascotController {
  private context: MascotContext = {
    peeking: false,
    focusRunning: false,
    mediaPlaying: false,
    motion: true,
    visible: true,
  };

  private snapshot: MascotSnapshot = { pose: "idle", pulse: 0, motion: true };
  private readonly listeners = new Set<() => void>();

  private connected = false;
  private mood: Mood = "awake";
  private reactionPose: StaticPoseId | null = null;
  private excursionPose: StaticPoseId | null = null;
  private lastExcursion: StaticPoseId | null = null;
  private pulse = 0;
  private rotation = 0;
  private interactTimes: number[] = [];
  private lastActivity = performance.now();

  private rig: MascotRig | null = null;
  private gazeX = 0;
  private gazeY = 0;
  private targetX = 0;
  private targetY = 0;
  private blinkStart = -1;
  private wave: { start: number } | null = null;

  private raf = 0;
  private lastFrame = 0;
  private ambientTimer = 0;
  private reactionTimer = 0;
  private excursionTimer = 0;
  private inactivityTimer = 0;
  private blinkTimer = 0;

  constructor(private readonly options: MascotOptions = {}) {}

  // -------------------------------------------------------------------------
  // Store untuk React
  // -------------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): MascotSnapshot => this.snapshot;

  // -------------------------------------------------------------------------
  // Siklus hidup
  // -------------------------------------------------------------------------

  connect(): void {
    if (this.connected) return;

    this.connected = true;
    this.lastActivity = performance.now();
    controllers.add(this);

    this.sync();
  }

  disconnect(): void {
    if (!this.connected) return;

    this.connected = false;
    controllers.delete(this);

    window.clearTimeout(this.reactionTimer);
    this.reactionTimer = 0;
    this.reactionPose = null;
    this.wave = null;

    this.clearScheduling();
  }

  setContext(patch: Partial<MascotContext>): void {
    const next = { ...this.context, ...patch };
    const changed = (Object.keys(next) as Array<keyof MascotContext>).some((key) => next[key] !== this.context[key]);

    if (!changed) return;

    this.context = next;

    if (!next.motion) {
      this.wave = null;
      this.targetX = 0;
      this.targetY = 0;
      this.gazeX = 0;
      this.gazeY = 0;
      this.rig?.apply(NEUTRAL_FRAME);
    }

    this.sync();
  }

  /** Dipanggil oleh MascotView saat lapisan pose dasar dipasang atau dilepas. */
  attachRig(root: Element | null): void {
    this.cancelLoop();

    if (!root) {
      this.rig = null;
      return;
    }

    this.rig = new MascotRig(root);
    this.rig.apply(this.context.motion ? this.compose(performance.now(), 0) : NEUTRAL_FRAME);

    this.ensureLoop();
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  /** Arah pandang ternormalisasi, masing-masing sumbu dalam rentang -1 sampai 1. */
  setGaze(nx: number, ny: number): void {
    const strength = this.options.gazeStrength ?? 1;

    this.targetX = clamp(nx) * GAZE_X * strength;
    this.targetY = clamp(ny) * GAZE_Y * strength;

    this.noteActivity();
    this.ensureLoop();
  }

  react(event: MascotEvent): void {
    if (!this.isActive()) return;

    this.noteActivity();

    if (event === "interact") {
      this.handleInteract();
      return;
    }

    const spec = REACTIONS[event];
    const pose = spec.poses[this.rotation % spec.poses.length];

    this.rotation += 1;
    this.playReaction(pose, spec.hold);
  }

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------

  private isActive(): boolean {
    return this.connected && this.context.visible;
  }

  private resolve(): PoseId {
    if (this.context.peeking) return "peek";
    if (this.reactionPose) return this.reactionPose;
    if (this.context.focusRunning) return "working";
    if (this.mood === "asleep") return "sleep";
    if (this.mood === "drowsy") return "tired";
    if (this.context.mediaPlaying) return "music";
    if (this.excursionPose) return this.excursionPose;

    return "idle";
  }

  private commit(): void {
    const pose = this.resolve();
    const { motion } = this.context;
    const current = this.snapshot;

    if (current.pose === pose && current.pulse === this.pulse && current.motion === motion) return;

    this.snapshot = { pose, pulse: this.pulse, motion };

    for (const listener of this.listeners) {
      listener();
    }
  }

  private sync(): void {
    this.clearScheduling();

    if (this.isActive()) {
      this.scheduleInactivity();

      if (this.context.motion) {
        this.scheduleExcursion();
        this.scheduleBlink();
        this.ensureLoop();
      }
    }

    this.commit();
  }

  private noteActivity(): void {
    this.lastActivity = performance.now();

    if (this.mood === "awake") return;

    this.scheduleInactivity();
    this.scheduleExcursion();
    this.commit();
  }

  private handleInteract(): void {
    const now = performance.now();

    this.interactTimes = this.interactTimes.filter((time) => now - time < SPAM_WINDOW_MS);
    this.interactTimes.push(now);

    if (this.interactTimes.length >= SPAM_COUNT) {
      this.interactTimes = [];
      this.playReaction("dontTouch", 2_400);
      return;
    }

    if (this.context.motion && this.resolve() === "idle") {
      this.wave = { start: now };
      this.ensureLoop();
      return;
    }

    this.playReaction("cheer", 1_600);
  }

  private playReaction(pose: StaticPoseId, hold: number): void {
    if (!isPoseAvailable(pose)) return;

    window.clearTimeout(this.reactionTimer);

    this.reactionPose = pose;
    this.pulse += 1;
    this.commit();

    this.reactionTimer = window.setTimeout(() => {
      this.reactionTimer = 0;
      this.reactionPose = null;
      this.commit();
      this.scheduleExcursion();
    }, hold);
  }

  // -------------------------------------------------------------------------
  // Penjadwalan
  // -------------------------------------------------------------------------

  private clearScheduling(): void {
    window.clearTimeout(this.inactivityTimer);
    window.clearTimeout(this.excursionTimer);
    window.clearTimeout(this.blinkTimer);

    this.inactivityTimer = 0;
    this.excursionTimer = 0;
    this.blinkTimer = 0;
    this.excursionPose = null;

    this.cancelLoop();
  }

  /** Menentukan mood dari lamanya tidak ada aktivitas, lalu menjadwalkan perubahan berikutnya. */
  private scheduleInactivity(): void {
    window.clearTimeout(this.inactivityTimer);
    this.inactivityTimer = 0;

    if (!this.isActive()) return;

    const idle = performance.now() - this.lastActivity;

    this.mood = idle >= SLEEP_AFTER_MS ? "asleep" : idle >= DROWSY_AFTER_MS ? "drowsy" : "awake";

    const wait = idle < DROWSY_AFTER_MS ? DROWSY_AFTER_MS - idle : idle < SLEEP_AFTER_MS ? SLEEP_AFTER_MS - idle : -1;

    if (wait < 0) return;

    this.inactivityTimer = window.setTimeout(() => {
      this.inactivityTimer = 0;
      this.scheduleInactivity();
      this.commit();
    }, wait + 25);
  }

  private canExcurse(): boolean {
    const { peeking, focusRunning, mediaPlaying } = this.context;

    return this.mood === "awake" && !peeking && !focusRunning && !mediaPlaying && this.reactionPose === null;
  }

  private pickExcursion(): StaticPoseId | null {
    const pool = EXCURSIONS.filter((entry) => entry.pose !== this.lastExcursion && isPoseAvailable(entry.pose));
    const total = pool.reduce((sum, entry) => sum + entry.weight, 0);

    if (total <= 0) return null;

    let roll = Math.random() * total;

    for (const entry of pool) {
      roll -= entry.weight;

      if (roll < 0) return entry.pose;
    }

    return pool[0]?.pose ?? null;
  }

  /** Variasi idle yang jarang dan tidak berulang, bukan siklus tetap. */
  private scheduleExcursion(): void {
    window.clearTimeout(this.excursionTimer);
    this.excursionTimer = 0;

    if (!this.isActive() || !this.context.motion) return;

    this.excursionTimer = window.setTimeout(() => {
      this.excursionTimer = 0;

      const pose = this.canExcurse() ? this.pickExcursion() : null;

      if (!pose) {
        this.scheduleExcursion();
        return;
      }

      this.excursionPose = pose;
      this.lastExcursion = pose;
      this.commit();

      this.excursionTimer = window.setTimeout(() => {
        this.excursionTimer = 0;
        this.excursionPose = null;
        this.commit();
        this.scheduleExcursion();
      }, between(EXCURSION_HOLD_MS));
    }, between(EXCURSION_DELAY_MS));
  }

  private scheduleBlink(): void {
    window.clearTimeout(this.blinkTimer);
    this.blinkTimer = 0;

    if (!this.isActive() || !this.context.motion) return;

    this.blinkTimer = window.setTimeout(() => {
      this.blinkTimer = 0;
      this.blinkStart = performance.now();
      this.ensureLoop();
      this.scheduleBlink();
    }, between(BLINK_DELAY_MS));
  }

  // -------------------------------------------------------------------------
  // Loop animasi (hanya berjalan bila ada yang perlu digerakkan)
  // -------------------------------------------------------------------------

  private cancelLoop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);

    window.clearTimeout(this.ambientTimer);

    this.raf = 0;
    this.ambientTimer = 0;
  }

  private ensureLoop(): void {
    if (!this.rig || !this.isActive() || !this.context.motion) return;

    if (this.ambientTimer) {
      window.clearTimeout(this.ambientTimer);
      this.ambientTimer = 0;
    }

    if (this.raf) return;

    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.raf = 0;

    const rig = this.rig;

    if (!rig || !this.isActive() || !this.context.motion) return;

    const dt = Math.min(Math.max(now - this.lastFrame, 0), 64);

    this.lastFrame = now;

    rig.apply(this.compose(now, dt));

    if (this.isBusy()) {
      this.raf = requestAnimationFrame(this.tick);
    } else if (this.options.ambient) {
      this.ambientTimer = window.setTimeout(() => {
        this.ambientTimer = 0;
        this.ensureLoop();
      }, AMBIENT_FRAME_MS);
    }
  };

  private isBusy(): boolean {
    return this.gazeX !== this.targetX || this.gazeY !== this.targetY || this.blinkStart >= 0 || this.wave !== null;
  }

  private compose(now: number, dt: number): RigFrame {
    const k = 1 - Math.exp(-dt / GAZE_TAU_MS);

    this.gazeX += (this.targetX - this.gazeX) * k;
    this.gazeY += (this.targetY - this.gazeY) * k;

    if (Math.abs(this.targetX - this.gazeX) < GAZE_EPSILON) this.gazeX = this.targetX;
    if (Math.abs(this.targetY - this.gazeY) < GAZE_EPSILON) this.gazeY = this.targetY;

    let blink = 0;

    if (this.blinkStart >= 0) {
      const progress = (now - this.blinkStart) / BLINK_MS;

      if (progress >= 1) {
        this.blinkStart = -1;
      } else {
        blink = progress < 0.4 ? progress / 0.4 : (1 - progress) / 0.6;
      }
    }

    let lift = 0;
    let shift = 0;
    let rotate = 0;

    if (this.wave) {
      const progress = (now - this.wave.start) / WAVE_MS;

      if (progress >= 1) {
        this.wave = null;
      } else {
        const rise = progress < 0.18 ? easeOut(progress / 0.18) : progress > 0.84 ? easeOut((1 - progress) / 0.16) : 1;
        const swing = progress > 0.18 && progress < 0.84 ? Math.sin(((progress - 0.18) / 0.66) * Math.PI * 6) : 0;

        lift = -WAVE_LIFT * rise;
        shift = WAVE_SHIFT * rise;
        rotate = swing * WAVE_SWING_DEG * rise;
      }
    }

    const bob = this.options.ambient ? Math.sin(now / 1_700) * AMBIENT_BOB : 0;
    const bobRight = this.options.ambient ? Math.sin(now / 1_700 + 1.4) * AMBIENT_BOB : 0;

    return {
      gazeX: this.gazeX,
      gazeY: this.gazeY,
      blink,
      leftHandY: bob,
      rightHandX: shift,
      rightHandY: bobRight + lift,
      rightHandRotate: rotate,
    };
  }
}