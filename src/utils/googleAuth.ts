// Google OAuth Utility
interface GoogleCredentialResponse {
  credential?: string;
}

interface GooglePromptNotification {
  isNotDisplayed: () => boolean;
  isSkippedMoment: () => boolean;
}

interface GoogleTokenResponse {
  access_token?: string;
}

export const initGoogleAuth = (clientId: string, callback: (credential: string) => void) => {
  if (!window.google) {
    console.error('Google Identity Services script not loaded');
    return;
  }

  window.google.accounts.id.initialize({
    client_id: clientId,
    callback: (response: GoogleCredentialResponse) => {
      if (response.credential) {
        callback(response.credential);
      }
    },
  });
};

export const promptGoogleSignIn = () => {
  if (!window.google) {
    console.error('Google Identity Services not initialized');
    return;
  }

  window.google.accounts.id.prompt((notification: GooglePromptNotification) => {
    if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
      window.google.accounts.oauth2
        .initTokenClient({
          client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID || '',
          scope: 'email profile',
          callback: (response: GoogleTokenResponse) => {
            if (response.access_token) {
              fetch(`https://www.googleapis.com/oauth2/v2/userinfo?access_token=${response.access_token}`)
                .then((res) => res.json())
                .then((data) => {
                  console.log('Google user:', data);
                });
            }
          },
        })
        .requestAccessToken();
    }
  });
};

export const renderGoogleButton = (
  elementId: string,
  clientId: string,
  callback: (credential: string) => void
) => {
  if (!window.google) {
    console.error('Google Identity Services script not loaded');
    return;
  }

  const element = document.getElementById(elementId);
  if (!element) return;

  initGoogleAuth(clientId, callback);

  window.google.accounts.id.renderButton(element, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    text: 'signin_with',
    width: '100%',
  });
};
