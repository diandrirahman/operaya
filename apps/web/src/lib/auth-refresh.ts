import { createSingleFlight } from "@/lib/single-flight";

type AccessSession = {
  accessToken: string;
};

export function createSessionRefresher<T>(
  refreshSession: () => Promise<T | null>,
  setSession: (session: T | null) => void
) {
  return createSingleFlight(async () => {
    let nextSession: T | null = null;

    try {
      nextSession = await refreshSession();
    } catch {
      nextSession = null;
    }

    setSession(nextSession);
    return nextSession;
  });
}

export async function requestWithRefresh<T extends AccessSession>(
  session: T | null,
  refreshSession: () => Promise<T | null>,
  request: (accessToken: string) => Promise<Response>
) {
  let activeSession = session ?? (await refreshSession());
  if (!activeSession) throw new Error("Sesi Anda telah berakhir");

  const response = await request(activeSession.accessToken);
  if (response.status !== 401) return response;

  activeSession = await refreshSession();
  if (!activeSession) return response;

  return request(activeSession.accessToken);
}
