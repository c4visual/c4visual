import {
  AI_CONNECTION_CHECK_INTERVAL_SECONDS,
  type AiLastFailure,
  type AiProviderFailure,
} from "@c4visual/api-contract";

/**
 * What this server process knows about the AI provider beyond the settings: the last
 * failure of a provider call of any AI use (class and time) for Administration · KI-Assistent, and
 * when "Verbindung prüfen" last reached the provider. In memory only, as the push mirror's status
 * (ADR-0031): gone after a restart, one per process, never a key, a provider text or anything of
 * a participant.
 */
export class AiProviderStatus {
  private failure: AiLastFailure | null = null;
  private checkedAt = Number.NEGATIVE_INFINITY;

  /** An interview's provider call failed with this class. */
  recordFailure(reason: AiProviderFailure, at: Date): void {
    this.failure = { reason, at: at.toISOString() };
  }

  lastFailure(): AiLastFailure | null {
    return this.failure;
  }

  /**
   * Admits one connection check per `AI_CONNECTION_CHECK_INTERVAL_SECONDS`. `null`: the check
   * may run now (and counts from now); otherwise the whole seconds until the next one may.
   */
  admitCheck(now: Date): number | null {
    const interval = AI_CONNECTION_CHECK_INTERVAL_SECONDS * 1000;
    const elapsed = now.getTime() - this.checkedAt;
    if (elapsed >= 0 && elapsed < interval) return Math.ceil((interval - elapsed) / 1000);
    this.checkedAt = now.getTime();
    return null;
  }
}
