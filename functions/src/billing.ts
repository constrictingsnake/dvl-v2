/** The fields we use from a Cloud Billing budget notification. */
interface BudgetMessage {
  costAmount: number;
  budgetAmount: number;
}

/** True only for a well-formed message reporting spend at or over the budget. */
export function isOverBudget(message: unknown): boolean {
  const { costAmount, budgetAmount } = (message ?? {}) as Partial<BudgetMessage>;
  return (
    typeof costAmount === 'number' &&
    typeof budgetAmount === 'number' &&
    budgetAmount > 0 &&
    costAmount >= budgetAmount
  );
}

/**
 * Detach the project's billing account, which stops every Function at once.
 * Recovery steps are in CLAUDE.md. Throws if it doesn't work so Pub/Sub retries.
 */
export async function disableBilling(
  projectId: string,
  accessToken: string,
  doFetch: typeof fetch = fetch,
): Promise<'disabled' | 'already_disabled'> {
  const url = `https://cloudbilling.googleapis.com/v1/projects/${projectId}/billingInfo`;
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

  // Budget messages keep arriving after the cut-off, so check first. If the
  // check itself fails, go ahead and disable anyway.
  const current = await doFetch(url, { headers });
  if (current.ok) {
    const info = (await current.json()) as { billingEnabled?: boolean };
    if (!info.billingEnabled) return 'already_disabled';
  }

  const res = await doFetch(url, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ billingAccountName: '' }),
  });
  if (!res.ok) throw new Error(`could not disable billing: HTTP ${res.status}`);
  return 'disabled';
}
