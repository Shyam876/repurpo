/**
 * FFmpeg clip rendering: trim segment and scale to 9:16 or 1:1.
 * Day 7 Task 5 — see docs/day7_tasks.md.
 * Requires ffmpeg on PATH or FFMPEG_PATH in .env.
 */
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

function getFfmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || "ffmpeg";
}

/** Aspect ratio: "9:16" (vertical Shorts/Reels/TikTok) or "1:1" (LinkedIn). */
export type ClipAspectRatio = "9:16" | "1:1";

const OUTPUT_SIZE: Record<ClipAspectRatio, { w: number; h: number }> = {
  "9:16": { w: 1080, h: 1920 },
  "1:1": { w: 1080, h: 1080 },
};

/**
 * Trim the source video to [startSeconds, endSeconds] and scale/pad to the target aspect ratio.
 * Writes the result to outputPath. Uses scale+pad to letterbox (no crop).
 */
export async function renderClip(options: {
  sourcePath: string;
  startSeconds: number;
  endSeconds: number;
  aspectRatio: ClipAspectRatio;
  outputPath: string;
}): Promise<void> {
  const { sourcePath, startSeconds, endSeconds, aspectRatio, outputPath } = options;
  const { w, h } = OUTPUT_SIZE[aspectRatio];
  const ffmpegPath = getFfmpegPath();

  // -ss before -i for fast seek (input seek); then -to for end time
  // scale: scale to fit within w:h, then pad to exact w x h (letterbox)
  const filter = `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black`;
  const argsWithAudio = [
    "-y",
    "-ss",
    String(startSeconds),
    "-i",
    sourcePath,
    "-to",
    String(endSeconds - startSeconds),
    "-vf",
    filter,
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    outputPath,
  ];

  const argsNoAudio = [
    "-y",
    "-ss",
    String(startSeconds),
    "-i",
    sourcePath,
    "-to",
    String(endSeconds - startSeconds),
    "-vf",
    filter,
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-an",
    "-movflags",
    "+faststart",
    outputPath,
  ];

  function runFfmpeg(args: string[]) {
    return execFileAsync(ffmpegPath, args, {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });
  }

  try {
    await runFfmpeg(argsWithAudio);
  } catch (err: unknown) {
    const code = err && typeof err === "object" && "code" in err ? (err as NodeJS.ErrnoException).code : null;
    if (code === "ENOENT") {
      throw new Error(
        "ffmpeg not found. Install FFmpeg (e.g. brew install ffmpeg). Set FFMPEG_PATH in .env if needed."
      );
    }
    const stderr = err && typeof err === "object" && "stderr" in err ? String((err as { stderr: unknown }).stderr) : "";
    const message = err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message) : "";
    const combined = `${message} ${stderr}`;
    if (
      combined.includes("does not contain any stream") ||
      combined.includes("Output file does not contain any stream") ||
      /Stream.*audio.*not found/i.test(combined)
    ) {
      await runFfmpeg(argsNoAudio);
    } else {
      throw err;
    }
  }
}
