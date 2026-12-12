// Centralized API base URL detection
// Uses VITE_API_BASE_URL if provided, otherwise detects environment
// On Vercel/production: use relative paths to serverless functions
// On localhost: use port 4000 for Express server

const getApiBase = (): string => {
  const configuredBase = import.meta.env.VITE_API_BASE_URL;
  if (configuredBase) {
    return configuredBase;
  }

  const hostname = window.location.hostname;
  const isProduction =
    hostname.includes('vercel.app') ||
    (hostname !== 'localhost' && hostname !== '127.0.0.1' && !hostname.includes('.local'));

  if (isProduction) {
    return '';
  }

  return `http://${hostname}:4000`;
};

export const API_BASE: string = getApiBase();
