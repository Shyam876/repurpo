import Anthropic from "@anthropic-ai/sdk";

export function parseYesNo(content: string): boolean {
  const t = content.trim().toLowerCase();
  if (/^(yes|y|true|1)/.test(t)) return true;
  if (/^(no|n|false|0)/.test(t)) return false;
  return !/\b(person|people|face|human)\b/.test(t);
}

/**
 * Vision QA: returns true if a person is clearly visible in the background image.
 */
export async function qaPersonInBackground(image: Buffer): Promise<boolean> {
  if (process.env.THUMBNAIL_VISION_QA_ENABLED?.trim().toLowerCase() !== "true") {
    return false;
  }
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return false;

  const client = new Anthropic({ apiKey });
  const model = process.env.VISION_QA_MODEL?.trim() || "claude-sonnet-4-20250514";
  const base64 = image.toString("base64");
  const message = await client.messages.create({
    model,
    max_tokens: 80,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: "image/jpeg", data: base64 },
          },
          {
            type: "text",
            text: 'Answer ONLY "YES" or "NO". Is any person or human face clearly visible in this image?',
          },
        ],
      },
    ],
  });
  const block = message.content.find((b) => b.type === "text");
  const text = block && block.type === "text" ? block.text : "";
  return /yes/i.test(text.trim());
}
