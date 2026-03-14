/**
 * Audio extraction for transcription: produce a mono WAV from video.
 * Day 5 Task 3 — see docs/day5_tasks.md.
 * Caller is responsible for deleting the returned audioPath when done.
 */
import { execFile } from "child_process";
import { promisify } from "util";
import path from "path";
import os from "os";

const execFileAsync = promisify(execFile);

export interface ExtractedAudio {
  /** Temp file path on disk; caller must unlink or rm when done */
  audioPath: string;
  /** e.g. "wav" */
  format: string;
}

/** Sample rate and channels suitable for Whisper / AssemblyAI */
const SAMPLE_RATE = 16000;
const CHANNELS = 1;

/** Use FFMPEG_PATH from .env if set, else "ffmpeg" from PATH. */
function getFfmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || "ffmpeg";
}

/** Use FFPROBE_PATH from .env if set, else "ffprobe" from PATH. */
function getFfprobePath(): string {
  return process.env.FFPROBE_PATH?.trim() || "ffprobe";
}

/** Return true if the file has at least one audio stream. */
async function videoHasAudioStream(videoPath: string): Promise<boolean> {
  const ffprobePath = getFfprobePath();
  try {
    const result = await execFileAsync(
      ffprobePath,
      [
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=codec_type",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        videoPath,
      ],
      { encoding: "utf8", maxBuffer: 10 * 1024 }
    );
    const out = (result.stdout ?? "").trim();
    return out === "audio";
  } catch {
    return false;
  }
}

const NO_AUDIO_MESSAGE =
  "This video has no audio track. Transcription requires an audio track. Use a file with sound (e.g. voice, music) or add an audio track to your recording.";

/**
 * Extract audio from a video file to a temp WAV (16 kHz mono).
 * Requires ffmpeg; set FFMPEG_PATH in .env if the worker can't find it on PATH.
 * Fails with a clear error if the video has no audio stream (e.g. video-only screen recording).
 *
 * @param videoPath - Path to the source video file
 * @returns Path to the extracted WAV and format; caller must delete the file when done
 */
export async function extractAudioForTranscription(
  videoPath: string
): Promise<ExtractedAudio> {
  const hasAudio = await videoHasAudioStream(videoPath);
  if (!hasAudio) {
    throw new Error(NO_AUDIO_MESSAGE);
  }

  const audioPath = path.join(
    os.tmpdir(),
    `repurpo-audio-${Date.now()}-${Math.random().toString(36).slice(2, 9)}.wav`
  );

  const ffmpegPath = getFfmpegPath();
  try {
    await execFileAsync(
      ffmpegPath,
      [
        "-i",
        videoPath,
        "-vn",
        "-acodec",
        "pcm_s16le",
        "-ar",
        String(SAMPLE_RATE),
        "-ac",
        String(CHANNELS),
        "-y",
        audioPath,
      ],
      { encoding: "utf8", maxBuffer: 2 * 1024 * 1024 }
    );
  } catch (err: unknown) {
    const code = err && typeof err === "object" && "code" in err ? (err as NodeJS.ErrnoException).code : null;
    const message = err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message) : "";
    const stderr = err && typeof err === "object" && "stderr" in err ? String((err as { stderr: unknown }).stderr) : "";
    const combined = `${message} ${stderr}`;

    if (code === "ENOENT") {
      throw new Error(
        "ffmpeg not found. Install FFmpeg (e.g. brew install ffmpeg). If it's installed but the worker still fails, set FFMPEG_PATH in .env to the full path (run 'which ffmpeg' in your terminal and use that path)."
      );
    }
    if (
      combined.includes("does not contain any stream") ||
      combined.includes("Output file does not contain any stream")
    ) {
      throw new Error(NO_AUDIO_MESSAGE);
    }
    throw err;
  }

  return { audioPath, format: "wav" };
}
