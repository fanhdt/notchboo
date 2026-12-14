export interface RigFrame {
  gazeX: number;
  gazeY: number;
  /** 0 = mata terbuka, 1 = tertutup. */
  blink: number;
  leftHandY: number;
  rightHandX: number;
  rightHandY: number;
  rightHandRotate: number;
}

export const NEUTRAL_FRAME: RigFrame = {
  gazeX: 0,
  gazeY: 0,
  blink: 0,
  leftHandY: 0,
  rightHandX: 0,
  rightHandY: 0,
  rightHandRotate: 0,
};

const PARTS = ["left-eyes", "right-eyes", "left-hand", "right-hand", "mouth"] as const;

type PartName = (typeof PARTS)[number];

/** Mulut ikut bergeser sedikit mengikuti arah pandang agar terasa berdimensi. */
const MOUTH_FOLLOW = 0.35;
const BLINK_DEPTH = 0.88;

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Adapter DOM untuk pose dasar.
 * Hanya menulis transform pada elemen yang ditandai data-part, dan hanya saat nilainya berubah.
 */
export class MascotRig {
  private readonly parts = new Map<PartName, SVGElement>();
  private readonly written = new Map<PartName, string>();

  constructor(root: Element) {
    for (const name of PARTS) {
      const element = root.querySelector<SVGElement>(`[data-part="${name}"]`);

      if (!element) continue;

      element.style.transformBox = "fill-box";
      element.style.transformOrigin = "center";

      this.parts.set(name, element);
    }
  }

  apply(frame: RigFrame): void {
    const eyes = `translate(${round(frame.gazeX)}px, ${round(frame.gazeY)}px) scaleY(${round(1 - BLINK_DEPTH * frame.blink)})`;

    this.write("left-eyes", eyes);
    this.write("right-eyes", eyes);
    this.write("mouth", `translate(${round(frame.gazeX * MOUTH_FOLLOW)}px, ${round(frame.gazeY * MOUTH_FOLLOW)}px)`);
    this.write("left-hand", `translate(0px, ${round(frame.leftHandY)}px)`);
    this.write("right-hand", `translate(${round(frame.rightHandX)}px, ${round(frame.rightHandY)}px) rotate(${round(frame.rightHandRotate)}deg)`);
  }

  private write(name: PartName, value: string): void {
    const element = this.parts.get(name);

    if (!element || this.written.get(name) === value) return;

    element.style.transform = value;
    this.written.set(name, value);
  }
}