import { fal } from "@fal-ai/client";

import type { Rect } from "../../contracts/ThumbnailBriefHybrid";
import { configureFal, hasFalKey } from "../fal-config";

/** Default fal object-detection model. Override with FAL_PERSON_DETECT_MODEL (e.g. a YOLO endpoint from the fal catalog). */
export const FAL_PERSON_DETECT_DEFAULT = "fal-ai/florence-2-large/object-detection";

interface DetectionHit {
  rect: Rect;
  label: string;
  score: number;
  classId?: number;
}

function num(x: unknown): number {
  if (typeof x === "number" && Number.isFinite(x)) return x;
  if (typeof x === "string") {
    const n = Number(x);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function boxFromRecord(o: Record<string, unknown>): Rect | null {
  const x1d = num(o.x_min ?? o.x1);
  const y1d = num(o.y_min ?? o.y1);
  const x2d = num(o.x_max ?? o.x2);
  const y2d = num(o.y_max ?? o.y2);
  if (x2d > x1d && y2d > y1d) {
    return {
      x: Math.round(x1d),
      y: Math.round(y1d),
      width: Math.round(x2d - x1d),
      height: Math.round(y2d - y1d),
    };
  }

  const bbox = (o.bbox ?? o.box ?? o.bounds) as Record<string, unknown> | unknown;
  if (Array.isArray(bbox) && bbox.length >= 4) {
    const x = num(bbox[0]);
    const y = num(bbox[1]);
    const w = num(bbox[2]);
    const h = num(bbox[3]);
    if (w > 1 && h > 1) return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
  }

  if (bbox && typeof bbox === "object") {
    const b = bbox as Record<string, unknown>;
    const x = num(b.x ?? b.left ?? b.x_min);
    const y = num(b.y ?? b.top ?? b.y_min);
    const w = num(b.width ?? b.w);
    const h = num(b.height ?? b.h);
    const x1 = num(b.x1 ?? b.x_min);
    const y1 = num(b.y1 ?? b.y_min);
    const x2 = num(b.x2 ?? b.x_max);
    const y2 = num(b.y2 ?? b.y_max);

    if (w > 1 && h > 1 && x >= 0 && y >= 0) {
      return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
    }
    if (x2 > x1 && y2 > y1) {
      return {
        x: Math.round(x1),
        y: Math.round(y1),
        width: Math.round(x2 - x1),
        height: Math.round(y2 - y1),
      };
    }
  }
  return null;
}

function extractLabel(o: Record<string, unknown>): string {
  const l =
    o.label ??
    o.class_name ??
    o.className ??
    o.name ??
    o.category ??
    o.class ??
    o.detection_class;
  if (typeof l === "string") return l;
  if (typeof l === "number") return String(l);
  return "";
}

function extractScore(o: Record<string, unknown>): number {
  const s = o.confidence ?? o.score ?? o.conf ?? o.probability;
  return num(s);
}

function tryParseDetection(o: unknown): DetectionHit | null {
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  const rect = boxFromRecord(r);
  if (!rect || rect.width < 4 || rect.height < 4) return null;
  const cidRaw = r.class_id ?? r.classId ?? r.cls ?? r.category_id;
  let classId: number | undefined;
  if (typeof cidRaw === "number" && Number.isFinite(cidRaw)) classId = cidRaw;
  else if (typeof cidRaw === "string") {
    const n = Number(cidRaw);
    if (Number.isFinite(n)) classId = n;
  }
  return {
    rect,
    label: extractLabel(r),
    score: Math.min(1, Math.max(0, extractScore(r) || 0.5)),
    classId,
  };
}

const MAX_DEPTH = 12;

function walkForDetections(val: unknown, depth: number, out: DetectionHit[]): void {
  if (depth > MAX_DEPTH) return;
  if (val == null) return;

  const parsed = tryParseDetection(val);
  if (parsed) {
    out.push(parsed);
    return;
  }

  if (Array.isArray(val)) {
    for (const el of val) walkForDetections(el, depth + 1, out);
    return;
  }
  if (typeof val !== "object") return;
  for (const v of Object.values(val as object)) {
    walkForDetections(v, depth + 1, out);
  }
}

function parseFalDetectionResponse(raw: unknown): DetectionHit[] {
  const root = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const data = (root.data ?? root.output ?? root.result ?? root) as Record<string, unknown> | undefined;
  const arrays = [
    data?.predictions,
    data?.detections,
    data?.objects,
    data?.results,
    data?.labels,
  ];
  const out: DetectionHit[] = [];
  for (const arr of arrays) {
    if (Array.isArray(arr)) {
      for (const el of arr) {
        const p = tryParseDetection(el);
        if (p) out.push(p);
      }
    }
  }
  if (out.length) return out;
  walkForDetections(data ?? root, 0, out);
  return out;
}

function isPersonHit(d: DetectionHit): boolean {
  const s = d.label.trim().toLowerCase();
  if (/person|pedestrian|human|man|woman|face/.test(s)) return true;
  if (d.classId === 0) return true;
  return false;
}

function area(r: Rect): number {
  return Math.max(0, r.width) * Math.max(0, r.height);
}

/**
 * Runs configured fal object-detection model and returns the best person box, if any.
 */
export async function detectBestPersonBox(input: {
  imageUrl: string;
  onFallback: (code: string) => void;
}): Promise<{ rect: Rect; confidence: number; label: string } | null> {
  if (!hasFalKey()) {
    input.onFallback("person_detect_no_fal_key");
    return null;
  }
  const model =
    process.env.FAL_PERSON_DETECT_MODEL?.trim() || process.env.FAL_YOLO_MODEL?.trim() || FAL_PERSON_DETECT_DEFAULT;

  configureFal();
  const subscribeInput: Record<string, unknown> = {
    image_url: input.imageUrl,
  };
  if (model.includes("florence")) {
    subscribeInput.prompt = process.env.FAL_PERSON_DETECT_PROMPT?.trim() || "person";
  }
  let raw: unknown;
  try {
    raw = await fal.subscribe(model, {
      input: subscribeInput,
      logs: false,
    });
  } catch (e) {
    input.onFallback("person_detect_fal_subscribe_failed");
    return null;
  }

  const dets = parseFalDetectionResponse(raw);
  const persons = dets.filter(isPersonHit);

  if (persons.length === 0) {
    input.onFallback("person_detect_no_person_class");
    return null;
  }

  persons.sort((a, b) => b.score * area(b.rect) - a.score * area(a.rect));
  const best = persons[0]!;
  return { rect: best.rect, confidence: best.score, label: best.label };
}
