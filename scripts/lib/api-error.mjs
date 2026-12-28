// OpenAI's short error code (for example insufficient_quota or rate_limit_exceeded) says
// whether a refusal is a billing problem or a passing rate limit. Only a plain code is
// kept; the rest of the response is never logged.
export async function apiErrorCode(response) {
  try {
    const body = await response.json();
    const code = body?.error?.code || body?.error?.type;
    return typeof code === 'string' && /^[a-z0-9_]{1,40}$/.test(code) ? code : null;
  } catch { return null; }
}
