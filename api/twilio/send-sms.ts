import type { VercelRequest, VercelResponse } from '@vercel/node';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { to, message } = req.body || {};
    if (!to || !message) {
      return res.status(400).json({ error: 'to and message are required' });
    }

    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_PHONE_NUMBER;

    if (sid && token && from) {
      const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`;
      const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');
      const r = await fetch(twilioUrl, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: String(to), From: from, Body: String(message) }).toString(),
      });
      const data = (await r.json()) as { sid?: string; message?: string };
      if (!r.ok) {
        return res.status(r.status).json({ success: false, error: data.message || 'Twilio send failed' });
      }
      return res.status(200).json({ success: true, sid: data.sid, mock: false });
    }

    return res.status(200).json({ success: true, message: 'SMS logged (MOCK MODE)', mock: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to send SMS';
    return res.status(500).json({ error: message });
  }
}

