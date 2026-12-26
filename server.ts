import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

interface HorrorScene {
  id: number;
  narration: string;
  screen_text: string;
  image_prompt: string;
}

const SCRIPT_SCHEMA = {
  type: 'array' as const,
  items: {
    type: 'object' as const,
    properties: {
      id: { type: 'integer' as const, description: 'Sequential 1-based scene number.' },
      narration: {
        type: 'string' as const,
        description: 'Spoken analog-horror broadcast narration for this scene (1-3 tense sentences).',
      },
      screen_text: {
        type: 'string' as const,
        description: 'Short eerie on-screen caption or rule label (max 10 words).',
      },
      image_prompt: {
        type: 'string' as const,
        description: 'Detailed image generation prompt for an analog VHS horror visual (no text inside the image).',
      },
    },
    required: ['id', 'narration', 'screen_text', 'image_prompt'],
  },
};

function sanitizeScenes(raw: unknown, expectedCount: number): HorrorScene[] {
  if (!Array.isArray(raw)) {
    throw new Error('Model response was not a JSON array.');
  }

  const cleaned: HorrorScene[] = raw
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const narration = typeof obj.narration === 'string' ? obj.narration.trim() : '';
      const screenText = typeof obj.screen_text === 'string' ? obj.screen_text.trim() : '';
      const imagePrompt = typeof obj.image_prompt === 'string' ? obj.image_prompt.trim() : '';
      if (!narration && !screenText && !imagePrompt) return null;
      return {
        id: Number.isInteger(obj.id) ? Number(obj.id) : idx + 1,
        narration,
        screen_text: screenText,
        image_prompt: imagePrompt,
      };
    })
    .filter((scene): scene is HorrorScene => scene !== null)
    .slice(0, expectedCount)
    .map((scene, idx) => ({ ...scene, id: idx + 1 }));

  if (cleaned.length === 0) {
    throw new Error('Generated script array was empty.');
  }

  return cleaned;
}

function parseJsonArrayFromText(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Empty response received from Gemini.');
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenced?.[1]) {
      return JSON.parse(fenced[1]);
    }
    const bracketMatch = trimmed.match(/\[[\s\S]*\]/);
    if (bracketMatch?.[0]) {
      return JSON.parse(bracketMatch[0]);
    }
    throw new Error('Could not parse JSON array from model output.');
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, hasServerKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  app.post('/api/generate-script', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
      const rawCount = Number(body.scenesCount);
      const scenesCount = Number.isFinite(rawCount) ? Math.min(80, Math.max(5, Math.round(rawCount))) : 12;
      const clientApiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';

      if (!topic) {
        res.status(400).json({ error: 'Please provide a story topic.' });
        return;
      }

      const effectiveKey = clientApiKey || process.env.GEMINI_API_KEY || '';
      if (!effectiveKey) {
        res.status(500).json({
          error: 'No Gemini API key is configured. Add one in the studio settings or Secrets panel.',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey: effectiveKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const systemInstruction = [
        'You write chilling, restrained analog horror YouTube scripts built strictly around a "7 Rules" survival manual format.',
        'Structure the scenes chronologically: cold-open broadcast warning, all 7 numbered rules evenly paced across the requested scene count, escalating anomalies where a rule appears compromised, and a haunting final sign-off.',
        'Keep narration terse, clinical, and uncanny—like a late-1990s municipal VHS training tape.',
        'Keep screen_text short (under 10 words), crisp, and ready to burn over the frame (e.g., "RULE 01: DO NOT CHECK THE MIRROR").',
        'Write vivid image_prompt descriptions specifying dim fluorescent lighting, 1990s CRT/VHS grain, liminal architecture, muted shadows, camera framing, and explicitly no embedded text or logos.',
        `Output strictly a JSON array of exactly ${scenesCount} objects with keys: id, narration, screen_text, image_prompt.`,
      ].join('\n');

      const prompt = `Topic: ${topic}\nTotal scenes required: ${scenesCount}\nGenerate the complete 7-rule analog horror JSON script array now.`;

      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: systemInstruction,
        input: prompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SCRIPT_SCHEMA,
        },
      });

      const rawOutput = interaction.output_text ?? '';
      const parsed = parseJsonArrayFromText(rawOutput);
      const scenes = sanitizeScenes(parsed, scenesCount);

      res.json({
        model: 'gemini-3.5-flash-lite',
        topic,
        scenes,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Script generation failed.';
      const status =
        message.includes('API_KEY_INVALID') || message.includes('400')
          ? 400
          : message.includes('PERMISSION_DENIED') || message.includes('403')
            ? 403
            : message.includes('RESOURCE_EXHAUSTED') || message.includes('429')
              ? 429
              : 500;
      res.status(status).json({ error: message });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Analog Horror Studio server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
