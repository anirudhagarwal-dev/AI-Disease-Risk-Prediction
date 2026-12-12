import { API_BASE } from './config';

export const sendSMS = async (to: string, message: string): Promise<boolean> => {
  try {
    const response = await fetch(`${API_BASE}/api/twilio/send-sms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: formatPhoneNumber(to),
        message,
      }),
    });

    if (!response.ok) {
      throw new Error(`Failed to send SMS: ${response.status}`);
    }

    return true;
  } catch (error) {
    console.error('Error sending SMS:', error);
    return false;
  }
};

export const sendAppointmentReminder = async (
  phoneNumber: string,
  doctorName: string,
  appointmentDate: Date
): Promise<boolean> => {
  const formattedDate = appointmentDate.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const message = `Reminder: You have an appointment with ${doctorName} on ${formattedDate}. Stay healthy! - HealthPredict AI`;

  return sendSMS(phoneNumber, message);
};

export const sendHealthTip = async (phoneNumber: string, tip: string): Promise<boolean> => {
  const message = `Health Tip: ${tip} - HealthPredict AI`;
  return sendSMS(phoneNumber, message);
};

export const formatPhoneNumber = (phone: string): string => {
  const cleaned = phone.replace(/\D/g, '');

  if (cleaned.startsWith('91') && cleaned.length === 12) {
    return `+${cleaned}`;
  }

  if (cleaned.length === 10) {
    return `+91${cleaned}`;
  }

  return phone.startsWith('+') ? phone : `+${cleaned}`;
};
