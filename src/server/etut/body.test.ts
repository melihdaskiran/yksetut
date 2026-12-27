import { expect, it, vi } from 'vitest';
import { readJson } from './body';

function request(body: BodyInit, contentLength?: string) {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8' });
  if (contentLength !== undefined) headers.set('content-length', contentLength);
  const options = { method: 'POST', headers, body, duplex: 'half' };
  return new Request('https://etut.example.test/api/etut/list-rooms', options);
}

it('decodes a UTF-8 character split across stream chunks without a length header', async () => {
  const data = new TextEncoder().encode('{"title":"çalışma"}');
  const split = '{"title":"'.length + 1;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data.subarray(0, split));
      controller.enqueue(data.subarray(split));
      controller.close();
    },
  });

  await expect(readJson(request(stream))).resolves.toEqual({ title: 'çalışma' });
});

it.each(['', '-1', '1.5', '1e3', '2, 2'])('rejects malformed content length %j', async contentLength => {
  await expect(readJson(request('{}', contentLength))).rejects.toMatchObject({ status: 400 });
});

it('accepts JSON at the declared byte limit and rejects a larger declaration', async () => {
  const paddedJson = '{}'.padEnd(8_192);
  await expect(readJson(request(paddedJson, '8192'))).resolves.toEqual({});
  await expect(readJson(request('{}', '8193'))).rejects.toMatchObject({ status: 413 });
});

it('cancels an oversized stream without delaying its error for cleanup', async () => {
  const cleanup = Promise.withResolvers<void>();
  const cancel = vi.fn(() => cleanup.promise);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(8_193));
    },
    cancel,
  });
  const result = readJson(request(stream)).catch((error: unknown) => error);

  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    const settled = await Promise.race([result, Promise.resolve('pending')]);
    expect(settled).toMatchObject({ status: 413 });
    expect(cancel).toHaveBeenCalledOnce();
  } finally {
    cleanup.resolve();
  }
});

it('cancels an unfinished stream with invalid UTF-8 and keeps its decoding error', async () => {
  const cancel = vi.fn().mockRejectedValue(new Error('Stream cleanup failed'));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([0xc3, 0x28]));
    },
    cancel,
  });

  await expect(readJson(request(stream))).rejects.toMatchObject({ status: 400 });
  expect(cancel).toHaveBeenCalledOnce();
  expect(stream.locked).toBe(false);
});
