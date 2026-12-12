import { sanitizeUserInput } from '../utils/apiHelpers';
import { API_BASE } from './config';

const GOOGLE_API_KEY = import.meta.env.VITE_GOOGLE_API_KEY;
const GEMINI_TEXT_MODEL = 'gemini-2.5-flash';
const GEMINI_VISION_MODEL = 'gemini-2.5-flash';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com';
const GEMINI_API_VERSION = 'v1beta';

export interface ChatMessage {
  role: 'user' | 'model';
  parts: { text: string }[];
}

export interface GeminiResponse {
  candidates?: {
    content?: {
      parts?: { text?: string }[];
    };
  }[];
}

interface GeminiErrorDetails {
  reason?: string;
  metadata?: { httpReferrer?: string };
}

interface GeminiErrorResponse {
  error?: {
    code?: number;
    details?: GeminiErrorDetails[];
  };
}

async function callBackendAIChat(
  message: string,
  history: ChatMessage[],
  options?: { botType?: string; language?: string; systemPrompt?: string }
): Promise<string> {
  const response = await fetch(`${API_BASE}/api/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message,
      systemPrompt: options?.systemPrompt,
      history,
      botType: options?.botType || 'general',
      language: options?.language || 'English',
    }),
  });
  if (!response.ok) {
    throw new Error(`AI backend request failed: ${response.status}`);
  }
  const data = (await response.json()) as { text?: string };
  if (!data.text) {
    throw new Error('Empty response from AI backend');
  }
  return data.text;
}

export const sendChatMessage = async (
  message: string,
  history: ChatMessage[] = [],
  options?: { model?: string; language?: string; botType?: string; systemPrompt?: string }
): Promise<string> => {
  const sanitizedMessage = sanitizeUserInput(message);
  const languageInstruction =
    options?.language && options.language !== 'English'
      ? `Please respond in ${options.language} language.`
      : '';
  const systemText = [options?.systemPrompt, languageInstruction].filter(Boolean).join(' ');

  if (GOOGLE_API_KEY) {
    const contents = [
      ...history,
      {
        role: 'user' as const,
        parts: [{ text: sanitizedMessage }],
      },
    ];

    const requestBody: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature: 0.7,
        topK: 40,
        topP: 0.95,
        maxOutputTokens: 1024,
      },
      safetySettings: [
        { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
        { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
      ],
    };

    if (systemText) {
      requestBody.systemInstruction = { parts: [{ text: systemText }] };
    }

    const modelsToTry = Array.from(
      new Set([
        options?.model || GEMINI_TEXT_MODEL,
        'gemini-2.5-flash',
        'gemini-2.0-flash',
        'gemini-2.0-flash-lite',
      ])
    );

    for (const model of modelsToTry) {
      try {
        const url = `${GEMINI_API_BASE}/${GEMINI_API_VERSION}/models/${model}:generateContent?key=${GOOGLE_API_KEY}`;
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
          const errorData = (await response.json().catch(() => ({}))) as GeminiErrorResponse;
          if (response.status === 403 && errorData?.error?.code === 403) {
            const referrerError = errorData.error.details?.find(
              (d) => d.reason === 'API_KEY_HTTP_REFERRER_BLOCKED'
            );
            if (referrerError) {
              console.warn('Gemini HTTP referrer blocked, falling back to backend AI endpoint.');
              break;
            }
          }
          if (response.status === 404) continue;
          break;
        }

        const data = (await response.json()) as GeminiResponse;
        const responseText = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (responseText) return responseText;
      } catch (err) {
        console.warn(`Gemini model ${model} failed:`, err);
      }
    }
  }

  return callBackendAIChat(sanitizedMessage, history, {
    botType: options?.botType,
    language: options?.language,
    systemPrompt: options?.systemPrompt,
  });
};

export const analyzeImage = async (
  imageBase64: string,
  prompt: string,
  mimeType: string = 'image/jpeg'
): Promise<string> => {
  const sanitizedPrompt = sanitizeUserInput(prompt);

  if (GOOGLE_API_KEY) {
    const modelsToTry = Array.from(
      new Set([GEMINI_VISION_MODEL, 'gemini-2.5-flash', 'gemini-2.0-flash'])
    );

    for (const model of modelsToTry) {
      try {
        const url = `${GEMINI_API_BASE}/${GEMINI_API_VERSION}/models/${model}:generateContent?key=${GOOGLE_API_KEY}`;
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: sanitizedPrompt },
                  {
                    inlineData: {
                      mimeType,
                      data: imageBase64,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.4,
              topK: 32,
              topP: 1,
              maxOutputTokens: 2048,
            },
          }),
        });

        if (!response.ok) {
          if (response.status === 404) continue;
          break;
        }

        const data = (await response.json()) as GeminiResponse;
        const responseText = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (responseText) return responseText;
      } catch (err) {
        console.warn(`Gemini vision ${model} failed:`, err);
      }
    }
  }

  const response = await fetch(`${API_BASE}/api/ai/analyze-image`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64, mimeType, prompt: sanitizedPrompt }),
  });
  if (!response.ok) {
    throw new Error(`Image analysis failed: ${response.status}`);
  }
  const data = (await response.json()) as { text?: string };
  if (!data.text) {
    throw new Error('Empty response from image analysis');
  }
  return data.text;
};

export const translateText = async (text: string, targetLanguage: string): Promise<string> => {
  if (!GOOGLE_API_KEY) {
    return text;
  }
  const response = await fetch(
    `https://translation.googleapis.com/language/translate/v2?key=${GOOGLE_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: text, target: targetLanguage, format: 'text' }),
    }
  );
  if (!response.ok) {
    throw new Error(`Translation failed: ${response.status}`);
  }
  const data = (await response.json()) as {
    data: { translations: Array<{ translatedText: string }> };
  };
  return data.data.translations[0].translatedText;
};

export const textToSpeech = async (text: string, languageCode: string = 'en-US'): Promise<string> => {
  if (!GOOGLE_API_KEY) {
    throw new Error('Text-to-speech requires VITE_GOOGLE_API_KEY');
  }
  const response = await fetch(
    `https://texttospeech.googleapis.com/v1/text:synthesize?key=${GOOGLE_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode, ssmlGender: 'NEUTRAL' },
        audioConfig: { audioEncoding: 'MP3' },
      }),
    }
  );
  if (!response.ok) {
    throw new Error(`Text-to-speech failed: ${response.status}`);
  }
  const data = (await response.json()) as { audioContent: string };
  return data.audioContent;
};

export const getLanguageCode = (language: string): string => {
  const languageMap: Record<string, string> = {
    English: 'en',
    हिन्दी: 'hi',
    বাংলা: 'bn',
    தமிழ்: 'ta',
    తెలుగు: 'te',
    ગુજરાતી: 'gu',
    ಕನ್ನಡ: 'kn',
    മലയാളം: 'ml',
  };
  return languageMap[language] || 'en';
};
