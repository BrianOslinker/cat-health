import axios, { type AxiosInstance } from 'axios';

import { recoverExpiredSignIn } from '../lib/expiredSignIn';

export const API_BASE_URL = 'api';

const apiClient = axios.create({
  baseURL: API_BASE_URL,
});

/** Calls back when a request fails without any answer from the server. */
export function reportUnanswered(
  client: AxiosInstance,
  onUnanswered: () => void,
): void {
  client.interceptors.response.use(undefined, (error: unknown) => {
    const isUnanswered =
      axios.isAxiosError(error) && !error.response && !axios.isCancel(error);
    if (isUnanswered) onUnanswered();
    return Promise.reject(error);
  });
}

reportUnanswered(apiClient, () => void recoverExpiredSignIn());

export function apiErrorMessage(error: unknown, fallback: string): string {
  if (!axios.isAxiosError(error)) return fallback;
  const data = error.response?.data;
  if (
    data &&
    typeof data === 'object' &&
    'message' in data &&
    typeof data.message === 'string' &&
    data.message.trim() !== ''
  ) {
    return data.message;
  }
  return fallback;
}

export default apiClient;
