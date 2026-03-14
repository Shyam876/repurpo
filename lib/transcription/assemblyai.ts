/**
 * AssemblyAI transcription provider.
 * Requires ASSEMBLYAI_API_KEY. Uploads file, submits transcript, polls until completed.
 */
import { readFileSync } from "fs";
import type { NormalizedTranscript, TranscriptionProvider } from "./types";
import type { TranscriptSegment } from "../job-output-types";

const UPLOAD_URL = "https://api.assemblyai.com/v2/upload";
const TRANSCRIPT_URL = "https://api.assemblyai.com/v2/transcript";
const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 30 * 60 * 1000; // 30 min

/** AssemblyAI word (start/end in ms) */
interface AssemblyAIWord {
  start: number;
  end: number;
  text: string;
}

/** AssemblyAI transcript response when status is completed */
interface AssemblyAITranscriptResponse {
  id: string;
  status: "queued" | "processing" | "completed" | "error";
  text?: string;
  words?: AssemblyAIWord[];
  error?: string;
}

export function createAssemblyAIProvider(): TranscriptionProvider {
  const apiKey = process.env.ASSEMBLYAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "ASSEMBLYAI_API_KEY is not set. Required for AssemblyAI transcription."
    );
  }

  const headers = {
    authorization: apiKey,
  };

  return {
    async transcribe(audioPath: string): Promise<NormalizedTranscript> {
      const audioBuffer = readFileSync(audioPath);

      const uploadRes = await fetch(UPLOAD_URL, {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/octet-stream",
        },
        body: audioBuffer,
      });

      if (!uploadRes.ok) {
        const err = await uploadRes.text();
        throw new Error(`AssemblyAI upload failed: ${uploadRes.status} ${err}`);
      }

      const { upload_url: audioUrl } = (await uploadRes.json()) as {
        upload_url: string;
      };
      if (!audioUrl) {
        throw new Error("AssemblyAI upload response missing upload_url");
      }

      const submitRes = await fetch(TRANSCRIPT_URL, {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          audio_url: audioUrl,
          speech_models: ["universal-2"],
        }),
      });

      if (!submitRes.ok) {
        const err = await submitRes.text();
        throw new Error(
          `AssemblyAI transcript submit failed: ${submitRes.status} ${err}`
        );
      }

      const { id: transcriptId } = (await submitRes.json()) as { id: string };
      if (!transcriptId) {
        throw new Error("AssemblyAI submit response missing id");
      }

      const startedAt = Date.now();
      while (Date.now() - startedAt < POLL_TIMEOUT_MS) {
        const getRes = await fetch(`${TRANSCRIPT_URL}/${transcriptId}`, {
          headers,
        });
        if (!getRes.ok) {
          throw new Error(
            `AssemblyAI transcript get failed: ${getRes.status} ${await getRes.text()}`
          );
        }

        const data = (await getRes.json()) as AssemblyAITranscriptResponse;

        if (data.status === "completed") {
          const words = data.words ?? [];
          const segments: TranscriptSegment[] = words.map((w) => ({
            start: w.start / 1000,
            end: w.end / 1000,
            text: w.text?.trim() ?? "",
          }));

          return {
            segments: segments.filter((s) => s.text.length > 0),
          };
        }

        if (data.status === "error") {
          throw new Error(
            data.error ?? "AssemblyAI transcription failed with status error"
          );
        }

        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
      }

      throw new Error(
        "AssemblyAI transcription timed out waiting for completion"
      );
    },
  };
}
