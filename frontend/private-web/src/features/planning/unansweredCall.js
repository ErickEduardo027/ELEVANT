/**
 * Runs a planning command and gives a lost connection back its meaning (10 de diciembre de 2026).
 *
 * `fetch` rejects with a TypeError when no answer comes, and so does the client when it refuses a body. The adapters of
 * these commands (planningService.js `turnaroundRequest`, occCoverageService.js `agentCommand`) turn both into invalid
 * data: an error of their own with status 400 whose text is its code. Read that way, a network failure says «Revise los
 * números de vuelo…» over correct data, and the 400 settles the intent, so the retry loses its Idempotency-Key.
 *
 * The screens check the data before sending, so that error means the answer never came: it is rejected again without a
 * status, which keeps the key (commandKeys.js) and reads as an uncertain result (problemMessages.js `fallback`).
 * `check` is the client's own check of the body, which throws on what it refuses: then the 400 stays as it is. An error
 * of the server (ElevantApiError) is never touched.
 *
 * @template T
 * @param {() => Promise<T>} request
 * @param {() => unknown} [check]
 * @returns {Promise<T>}
 */
export async function unansweredCall(request, check = () => {}) {
  try {
    return await request();
  } catch (error) {
    if (!isAdapterRefusal(error)) throw error;
    try { check(); } catch { throw error; }
    throw Object.assign(new Error('unanswered'), { cause: error });
  }
}

// The text of a server error is the client's («Elevant API request failed…»), never its code.
const isAdapterRefusal = error => error?.name !== 'ElevantApiError' && error?.status === 400 &&
  typeof error.code === 'string' && error.message === error.code;
