const maxBodyBytes = 8_192;

export class RequestBodyError extends Error {
  constructor(readonly status: number) {
    super('Invalid API request body');
  }
}

export async function readJson(request: Request): Promise<unknown> {
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'application/json') throw new RequestBodyError(415);
  const contentLength = request.headers.get('content-length');
  if (contentLength !== null) {
    if (!contentLength || /[^0-9]/.test(contentLength)) throw new RequestBodyError(400);
    if (Number(contentLength) > maxBodyBytes) throw new RequestBodyError(413);
  }
  if (!request.body) throw new RequestBodyError(400);

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0;
  let body = '';
  let finished = false;

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      total += value.byteLength;
      if (total > maxBodyBytes) throw new RequestBodyError(413);
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    return JSON.parse(body);
  } catch (error) {
    if (error instanceof RequestBodyError) throw error;
    throw new RequestBodyError(400);
  } finally {
    // Stream cleanup must not delay or replace the response for a rejected request.
    if (!finished) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
