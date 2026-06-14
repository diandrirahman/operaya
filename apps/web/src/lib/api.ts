export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api";

export async function parseApiError(response: Response) {
  try {
    const data = (await response.json()) as {
      message?: string | string[];
      error?: string;
    };
    if (Array.isArray(data.message)) return data.message.join(", ");
    return data.message ?? data.error ?? "Permintaan tidak dapat diproses";
  } catch {
    return "Permintaan tidak dapat diproses";
  }
}
