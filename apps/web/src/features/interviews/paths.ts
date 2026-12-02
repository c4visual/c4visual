/** Canonical registered participant routes of the interview pages. */
export const INTERVIEWS_PATH = "/interviews";
export const interviewPath = (id: string): string => `${INTERVIEWS_PATH}/${encodeURIComponent(id)}`;
