import rigSource from "../assets/mascot.svg?raw";

export const MASCOT_VIEW_BOX = "0 0 1080 1080";

const POSE_FILES = {
  tired: "Capek-02.svg",
  indifferent: "Cuek acuh-02.svg",
  sulky: "Cuek atau ngambek-02.svg",
  disconnect: "Disconnect-02.svg",
  dontTouch: "Ga mau disentuh-02.svg",
  thirsty: "Haus-02.svg",
  working: "Kerja Keras-02.svg",
  loading: "Loading-02.svg",
  angry: "Marah-02.svg",
  music: "Musik-02.svg",
  peek: "Ngintip-02.svg",
  notifyA: "Notif 1.svg",
  notifyB: "Notif 2-02-02.svg",
  satisfied: "Puas-02.svg",
  cheer: "Semangat-02.svg",
  happy: "Senang-02.svg",
  serious: "Serius-02.svg",
  sleep: "Tidur-02.svg",
  shocked: "syok atau kaget-02.svg",
} as const;

export type StaticPoseId = keyof typeof POSE_FILES;
export type PoseId = "idle" | StaticPoseId;

// Gooning-02.svg berisi gambar raster 500 KB (tidak bisa dianimasikan) dan Idle-02.svg
// identik dengan mascot.svg, jadi keduanya tidak dimuat.
const SOURCES = import.meta.glob<string>(["../assets/*-02.svg", "../assets/Notif*.svg", "!../assets/Gooning-02.svg", "!../assets/Idle-02.svg"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const FONT_STACK = '"Nunito Variable", Nunito, system-ui, sans-serif';

const RIG_PARTS = /\sid="(right-hand|left-hand|mouth|left-eyes|right-eyes)"/g;

/**
 * Mengubah file SVG menjadi potongan markup yang aman di-inline.
 * Class `cls-N` dan id gradient diberi prefix unik per pose agar tidak bentrok antar pose.
 */
function toHtml(source: string, prefix: string): string {
  const css = source.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? "";

  const body = source
    .replace(/<\?xml[\s\S]*?\?>/, "")
    .replace(/^[\s\S]*?<svg\b[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/g, "")
    .replace(/<defs>\s*<\/defs>/g, "");

  const rename = (text: string) => text.replace(/\bcls-(\d+)/g, `${prefix}-c$1`).replace(/\blinear-gradient(-\d+)?/g, `${prefix}-g$1`);

  const styles = rename(css).replace(/font-family:[^;}]*/g, `font-family:${FONT_STACK}`);

  return `<defs><style>${styles}</style></defs>${rename(body)}`;
}

/** Pose dasar dengan bagian yang bisa dianimasikan lewat atribut data-part. */
const RIG_HTML = toHtml(rigSource, "mp-idle").replace(RIG_PARTS, ' data-part="$1"');

const cache = new Map<StaticPoseId, string | null>();

function staticHtml(id: StaticPoseId): string | null {
  const cached = cache.get(id);

  if (cached !== undefined) return cached;

  const source = SOURCES[`../assets/${POSE_FILES[id]}`];
  let html: string | null = null;

  if (typeof source === "string") {
    html = toHtml(source, `mp-${id}`);
  } else {
    console.warn(`[Mascot] Aset pose tidak ditemukan: ${POSE_FILES[id]}`);
  }

  cache.set(id, html);

  return html;
}

export function isPoseAvailable(id: PoseId): boolean {
  return id === "idle" || staticHtml(id) !== null;
}

/** Markup pose. Bila aset hilang, pose dasar dipakai sebagai cadangan. */
export function getPoseHtml(id: PoseId): string {
  if (id === "idle") return RIG_HTML;

  return staticHtml(id) ?? RIG_HTML;
}