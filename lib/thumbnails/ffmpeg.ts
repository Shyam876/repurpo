/**
 * FFmpeg frame extraction for thumbnails/posters.
 * Day 8 Task 2 — see docs/day8_tasks.md.
 * Requires ffmpeg on PATH or FFMPEG_PATH in .env.
 */
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

function getFfmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || "ffmpeg";
}

/**
 * Extract a single frame from the source video to an image file.
 * Uses first frame if timeSeconds is 0 or omitted; otherwise seeks to that time.
 * Writes PNG to outputPath. Caller must delete the file when done.
 * Use maxWidth for faster extraction (e.g. 640 for analysis); omit for original resolution.
 */
export async function extractFrame(options: {
  sourcePath: string;
  /** Time in seconds; default 0 (first frame). Use e.g. 10% of duration for a "key" frame. */
  timeSeconds?: number;
  outputPath: string;
  /** If set, scale frame to this width (height auto) for faster extraction; omit for full resolution. */
  maxWidth?: number;
}): Promise<void> {
  const { sourcePath, timeSeconds = 0, outputPath, maxWidth } = options;
  const ffmpegPath = getFfmpegPath();

  // -ss before -i for fast seek; -vframes 1 to get one frame; -q:v 2 for good quality PNG
  const args = [
    "-y",
    "-ss",
    String(timeSeconds),
    "-i",
    sourcePath,
    "-vframes",
    "1",
  ];
  if (maxWidth != null && maxWidth > 0) {
    args.push("-vf", `scale=${maxWidth}:-1`);
  }
  args.push("-q:v", "2", outputPath);

  try {
    await execFileAsync(ffmpegPath, args, {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (err: unknown) {
    const code = err && typeof err === "object" && "code" in err ? (err as NodeJS.ErrnoException).code : null;
    if (code === "ENOENT") {
      throw new Error(
        "ffmpeg not found. Install FFmpeg (e.g. brew install ffmpeg). Set FFMPEG_PATH in .env if needed."
      );
    }
    throw err;
  }
}
