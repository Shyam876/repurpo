import sharp from "sharp";
import type { TranscriptPayload, AnalysisMomentsPayload } from "../../job-output-types";

export interface CandidateAsset {
  kind: "frame" | "photo";
  id: string;
  timestampMs: number | null;
  localPath: string;
  source: string;
  baseScoreBoost?: number;
}

export interface ScoredCandidateAsset extends CandidateAsset {
  sharpnessRaw: number;
  sharpnessNorm: number;
  faceQuality: number;
  lighting: number;
  composition: number;
  audioEnergy: number;
  finalScore: number;
  disqualified: boolean;
  reasons: string[];
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function percentile(sortedAsc: number[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.max(0, Math.min(sortedAsc.length - 1, Math.floor((sortedAsc.length - 1) * q)));
  return sortedAsc[idx] ?? 0;
}

function extractAudioMarkers(transcript: TranscriptPayload | null, moments: AnalysisMomentsPayload | null): number[] {
  const markersSec: number[] = [];
  const tokenRegex = /\b(look|wait|actually|important|breaking|secret|truth|but|however|now)\b|!/i;
  if (transcript?.segments?.length) {
    for (const seg of transcript.segments) {
      if (tokenRegex.test(seg.text ?? "")) {
        markersSec.push(seg.start);
      }
    }
  }
  if (moments?.moments?.length) {
    for (const m of moments.moments) {
      markersSec.push((Number(m.start) + Number(m.end)) / 2);
    }
  }
  return markersSec.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
}

function audioEnergyScore(timestampMs: number | null, audioMarkersSeconds: number[]): number {
  if (timestampMs == null || audioMarkersSeconds.length === 0) return 0.4;
  const t = timestampMs / 1000;
  let minDelta = Infinity;
  for (const marker of audioMarkersSeconds) {
    const d = Math.abs(marker - t);
    if (d < minDelta) minDelta = d;
  }
  const baseline = clamp01(1 - Math.min(minDelta, 12) / 12);
  const bonus = minDelta <= 3 ? 0.3 : 0;
  return clamp01(baseline + bonus);
}

async function computeImageSignals(localPath: string): Promise<{
  sharpnessRaw: number;
  faceQuality: number;
  lighting: number;
  composition: number;
}> {
  const { data, info } = await sharp(localPath)
    .resize(256, 256, { fit: "cover" })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  if (w < 8 || h < 8) {
    return { sharpnessRaw: 0, faceQuality: 0, lighting: 0.3, composition: 0.3 };
  }

  const cx0 = Math.floor(w * 0.3);
  const cx1 = Math.floor(w * 0.7);
  const cy0 = Math.floor(h * 0.2);
  const cy1 = Math.floor(h * 0.8);

  let centerEdgeSum = 0;
  let centerPixels = 0;
  let edgeTotal = 0;
  const lap: number[] = [];
  const hist = new Array<number>(256).fill(0);
  let thirdsMass = 0;
  let centerMass = 0;
  let totalMass = 0;

  const thirds = [
    [Math.floor(w / 3), Math.floor(h / 3)],
    [Math.floor((2 * w) / 3), Math.floor(h / 3)],
    [Math.floor(w / 3), Math.floor((2 * h) / 3)],
    [Math.floor((2 * w) / 3), Math.floor((2 * h) / 3)],
  ] as const;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const c = data[i] ?? 0;
      const l = data[i - 1] ?? 0;
      const r = data[i + 1] ?? 0;
      const u = data[i - w] ?? 0;
      const d = data[i + w] ?? 0;

      hist[c] = (hist[c] ?? 0) + 1;

      const gx = r - l;
      const gy = d - u;
      const grad = Math.sqrt(gx * gx + gy * gy);
      edgeTotal += grad;

      if (x >= cx0 && x <= cx1 && y >= cy0 && y <= cy1) {
        centerEdgeSum += grad;
        centerPixels += 1;
      }

      const lapVal = 4 * c - l - r - u - d;
      lap.push(lapVal);

      const mass = grad;
      totalMass += mass;
      const dxCenter = Math.abs(x - w / 2);
      const dyCenter = Math.abs(y - h / 2);
      if (dxCenter < w * 0.12 && dyCenter < h * 0.12) {
        centerMass += mass;
      }
      let minThirdsDist = Infinity;
      for (const [tx, ty] of thirds) {
        const dist = Math.abs(x - tx) + Math.abs(y - ty);
        if (dist < minThirdsDist) minThirdsDist = dist;
      }
      if (minThirdsDist < w * 0.08) {
        thirdsMass += mass;
      }
    }
  }

  const meanLap = lap.reduce((a, b) => a + b, 0) / Math.max(1, lap.length);
  const varianceLap = lap.reduce((a, b) => a + (b - meanLap) ** 2, 0) / Math.max(1, lap.length);
  const sharpnessRaw = Math.max(0, varianceLap);

  const lowClip = (hist.slice(0, 13).reduce((a, b) => a + b, 0) || 0) / Math.max(1, w * h);
  const highClip = (hist.slice(243).reduce((a, b) => a + b, 0) || 0) / Math.max(1, w * h);
  const clippingPenalty = clamp01(lowClip * 2.2 + highClip * 2.2);
  const lighting = clamp01(1 - clippingPenalty);

  const centerFaceSignal = centerPixels > 0 ? centerEdgeSum / centerPixels : 0;
  const globalEdgeSignal = edgeTotal / Math.max(1, (w - 2) * (h - 2));
  let faceQuality = clamp01(globalEdgeSignal === 0 ? 0 : centerFaceSignal / (globalEdgeSignal * 1.2));
  if (sharpnessRaw < 60) {
    faceQuality *= 0.7;
  }

  const thirdsRatio = totalMass > 0 ? thirdsMass / totalMass : 0;
  const centerRatio = totalMass > 0 ? centerMass / totalMass : 0;
  const ruleOfThirdsReward = clamp01(thirdsRatio * 2.2);
  const deadCenterPenalty = clamp01(centerRatio * 1.8);
  const composition = clamp01(0.5 + ruleOfThirdsReward - deadCenterPenalty);

  return { sharpnessRaw, faceQuality, lighting, composition };
}

export async function scoreCandidateAssets(options: {
  assets: CandidateAsset[];
  transcript: TranscriptPayload | null;
  moments: AnalysisMomentsPayload | null;
}): Promise<ScoredCandidateAsset[]> {
  const audioMarkers = extractAudioMarkers(options.transcript, options.moments);
  const prelim = await Promise.all(
    options.assets.map(async (asset) => {
      const signals = await computeImageSignals(asset.localPath);
      return { asset, ...signals };
    })
  );

  const sharpnessSorted = prelim.map((r) => r.sharpnessRaw).sort((a, b) => a - b);
  const sharpnessP20 = percentile(sharpnessSorted, 0.2);
  const sharpnessP95 = percentile(sharpnessSorted, 0.95);
  const denom = Math.max(1e-6, sharpnessP95 - sharpnessP20);

  return prelim.map((r) => {
    const sharpnessNorm = clamp01((r.sharpnessRaw - sharpnessP20) / denom);
    const audioEnergy = audioEnergyScore(r.asset.timestampMs, audioMarkers);
    const reasons: string[] = [];

    let faceScore = r.faceQuality;
    let lightingScore = r.lighting;
    let compositionScore = r.composition;

    let disqualified = false;
    if (r.sharpnessRaw <= sharpnessP20) {
      disqualified = true;
      reasons.push("sharpness_below_20th_percentile");
    }
    if (faceScore < 0.22) {
      faceScore *= 0.7;
      reasons.push("face_blur_or_occlusion_penalty");
    }
    if (lightingScore < 0.45) {
      lightingScore *= 0.75;
      reasons.push("highlight_shadow_clipping_penalty");
    }
    if (compositionScore < 0.4) {
      reasons.push("dead_center_symmetry_penalty");
    }
    if (audioEnergy >= 0.8) {
      reasons.push("audio_marker_proximity_bonus");
    }

    let finalScore =
      faceScore * 0.3 +
      sharpnessNorm * 0.2 +
      lightingScore * 0.2 +
      compositionScore * 0.15 +
      audioEnergy * 0.15;
    finalScore = clamp01(finalScore + (r.asset.baseScoreBoost ?? 0));

    return {
      ...r.asset,
      sharpnessRaw: r.sharpnessRaw,
      sharpnessNorm,
      faceQuality: faceScore,
      lighting: lightingScore,
      composition: compositionScore,
      audioEnergy,
      finalScore,
      disqualified,
      reasons,
    };
  });
}
