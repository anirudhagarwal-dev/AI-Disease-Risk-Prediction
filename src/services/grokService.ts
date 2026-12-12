import { API_BASE } from './config';

const GROK_API_KEY = import.meta.env.VITE_GROK_API_KEY;
const GROK_API_BASE_URL = 'https://api.x.ai/v1';

interface GrokResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: string;
      content: string;
    };
    finish_reason: string;
  }>;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

class GrokService {
  private async callGrokAPI(messages: ChatMessage[], botType: string = 'general'): Promise<string> {
    if (GROK_API_KEY) {
      try {
        const response = await fetch(`${GROK_API_BASE_URL}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${GROK_API_KEY}`,
          },
          body: JSON.stringify({
            model: 'grok-2-latest',
            messages,
            max_tokens: 1000,
            temperature: 0.7,
            stream: false,
          }),
        });

        if (response.ok) {
          const data = (await response.json()) as GrokResponse;
          const text = data.choices[0]?.message?.content;
          if (text) return text;
        }
      } catch (err) {
        console.warn('Direct Grok API failed, falling back to backend AI endpoint:', err);
      }
    }

    const userMsg = messages.find((m) => m.role === 'user')?.content || '';
    const fallbackRes = await fetch(`${API_BASE}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: userMsg, botType }),
    });
    if (!fallbackRes.ok) {
      throw new Error(`AI backend failed: ${fallbackRes.status}`);
    }
    const data = (await fallbackRes.json()) as { text?: string };
    return data.text || 'I apologize, but I could not generate a response. Please try again.';
  }

  async getGeneralHealthResponse(userMessage: string): Promise<{ text: string; sources: string[] }> {
    const systemPrompt = `You are a General Health Assistant powered by government health databases and WHO guidelines. You provide evidence-based health information for preventive care.`;
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ];

    const response = await this.callGrokAPI(messages, 'general');
    return {
      text: response + '\n\n⚠️ This is not a substitute for professional medical care. For emergencies, contact emergency services immediately.',
      sources: ['MoHFW Guidelines', 'WHO Health Database', 'ICMR Health Protocols'],
    };
  }

  async getMentalHealthResponse(userMessage: string): Promise<{ text: string; sources: string[]; isEmergency?: boolean }> {
    const suicideKeywords = ['kill myself', 'end my life', 'want to die', 'suicide', 'not worth living', 'better off dead'];
    const isEmergency = suicideKeywords.some((keyword) => userMessage.toLowerCase().includes(keyword));

    if (isEmergency) {
      return {
        text: '🚨 I\'m really concerned about you and want to help. You are not alone, and your life has value.\n\n**Immediate Help:**\n• National Suicide Prevention: 9152987821\n• KIRAN Mental Health: 1800-599-0019\n• Vandrevala Foundation: 9999666555\n\n**Right Now:**\n• Stay with someone you trust\n• Remove any means of self-harm\n• Go to the nearest hospital emergency room\n\n💙 You matter, and there are people who want to help you through this.',
        sources: ['National Suicide Prevention Program', 'NIMHANS Crisis Guidelines'],
        isEmergency: true,
      };
    }

    const systemPrompt = `You are a Mental Health Support Assistant providing emotional support and coping strategies.`;
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ];

    const response = await this.callGrokAPI(messages, 'mental');
    return {
      text: response + '\n\n⚠️ This is not a substitute for professional mental health care. Consider speaking with a counselor or therapist for personalized support.',
      sources: ['National Mental Health Program', 'WHO Mental Health Guidelines', 'NIMHANS Mental Health Resources'],
      isEmergency: false,
    };
  }

  async getImageVoiceResponse(userMessage: string, hasImage: boolean = false): Promise<{ text: string; sources: string[] }> {
    const systemPrompt = `You are an Image & Voice Assistant for medical image analysis and multilingual voice support.`;
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: hasImage ? `I've uploaded an image for medical analysis: ${userMessage}` : userMessage },
    ];

    const response = await this.callGrokAPI(messages, 'image_voice');
    return {
      text: response + '\n\n⚠️ This analysis is for informational purposes only. Professional medical examination is essential for accurate diagnosis.',
      sources: ['Medical Image Analysis Guidelines', 'WHO Visual Health Standards', 'Dermatology Guidelines India'],
    };
  }
}

export const grokService = new GrokService();
