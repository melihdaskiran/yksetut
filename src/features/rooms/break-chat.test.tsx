// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BreakChat } from './break-chat';
import type { ChatFeed } from './rooms-gateway';

const emptyFeed: ChatFeed = { messages: [], blockedUsers: [] };
const feed: ChatFeed = {
  messages: [
    {
      id: 'own-message',
      senderId: 'my-account',
      senderLabel: 'Deniz',
      body: 'Herkese merhaba.',
      createdAt: '2026-12-01T12:00:00Z',
    },
    {
      id: 'another-message',
      senderId: 'peer-account',
      senderLabel: 'Ayşe',
      body: '<img src="#" onerror="alert(1)">',
      createdAt: '2026-12-01T12:01:00Z',
    },
  ],
  blockedUsers: [],
};

function chatProps() {
  return {
    accountId: 'my-account',
    open: true,
    remainingMs: 121_000,
    onRefresh: vi.fn().mockResolvedValue(undefined),
    feed: emptyFeed,
    error: null,
    onSend: vi.fn().mockResolvedValue(undefined),
    onReport: vi.fn().mockResolvedValue(undefined),
    onBlock: vi.fn().mockResolvedValue(undefined),
  };
}

// jsdom does not implement the native dialog methods.
beforeAll(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('BreakChat', () => {
  it('hides the feed outside of break and shows open loading, failure, and empty states', () => {
    const props = chatProps();
    const { rerender } = render(<BreakChat {...props} open={false} feed={feed} />);

    expect(screen.getByText('Sohbet molada açılır.')).toBeTruthy();
    expect(screen.queryByRole('log')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Mesaj' })).toBeNull();
    expect(screen.queryByText(feed.messages[0].body)).toBeNull();

    rerender(<BreakChat {...props} feed={null} />);
    expect(screen.getByRole('status').textContent).toBe('Mesajlar yükleniyor…');
    expect(screen.getByRole('log', { name: 'Mola mesajları' })).toBeTruthy();

    rerender(<BreakChat {...props} feed={null} error="Sohbet yüklenemedi." />);
    expect(screen.getByRole('alert').textContent).toBe('Sohbet yüklenemedi.');
    expect(screen.queryByRole('status')).toBeNull();

    rerender(<BreakChat {...props} />);
    expect(screen.getByText('Henüz mesaj yok.')).toBeTruthy();
  });

  it('hides unverified messages and actions but keeps the draft through a manual refresh', async () => {
    const props = chatProps();
    const pending = Promise.withResolvers<void>();
    props.onRefresh.mockReturnValueOnce(pending.promise);
    const { rerender } = render(<BreakChat {...props} feed={feed} />);
    const draft = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Mesaj' });
    const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Gönder' });
    fireEvent.change(draft, { target: { value: 'Taslağım' } });
    fireEvent.click(screen.getByRole('button', { name: /Ayşe.*bildir/ }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    rerender(<BreakChat {...props} feed={feed} error="Sohbet yenilenemedi." />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(feed.messages[1].body)).toBeNull();
    expect(send.disabled).toBe(true);
    fireEvent.keyDown(draft, { key: 'Enter', ctrlKey: true });
    expect(props.onSend).not.toHaveBeenCalled();
    const retry = screen.getByRole('button', { name: 'Sohbeti yenile' });
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(props.onRefresh).toHaveBeenCalledOnce();
    await act(async () => pending.resolve());
    rerender(<BreakChat {...props} />);
    expect(screen.queryByText(feed.messages[1].body)).toBeNull();
    expect(draft.value).toBe('Taslağım');
    expect(send.disabled).toBe(false);
    expect(props.onSend).not.toHaveBeenCalled();
  });

  it('keeps the same UUID on retry and starts a fresh draft after delivery', async () => {
    const props = chatProps();
    props.onSend.mockRejectedValueOnce(new Error('Bağlantı kesildi.')).mockRejectedValueOnce(new Error('Yeniden bağlan.'));
    const { container } = render(<BreakChat {...props} />);
    const input = screen.getByRole('textbox', { name: 'Mesaj' }) as HTMLTextAreaElement;
    const send = screen.getByRole('button', { name: 'Gönder' }) as HTMLButtonElement;

    expect(send.disabled).toBe(true);
    fireEvent.change(input, { target: { value: '  Merhaba  ' } });
    fireEvent.click(send);
    expect(input.disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Gönderiliyor…' })).toBe(send);
    fireEvent.submit(container.querySelector('form')!);
    expect(props.onSend).toHaveBeenCalledOnce();
    expect((await screen.findByRole('alert')).textContent).toBe('Bağlantı kesildi.');
    expect(input.value).toBe('  Merhaba  ');

    const [body, id] = props.onSend.mock.calls[0];
    expect(body).toBe('Merhaba');
    expect(id).toMatch(/^[0-9a-f-]{36}$/i);
    fireEvent.change(input, { target: { value: 'İkinci mesaj' } });
    fireEvent.click(send);
    expect((await screen.findByRole('alert')).textContent).toBe('Yeniden bağlan.');
    expect(props.onSend.mock.calls[1][1]).not.toBe(id);

    fireEvent.change(input, { target: { value: 'Merhaba' } });
    fireEvent.click(send);
    await waitFor(() => expect(input.value).toBe(''));
    expect(props.onSend).toHaveBeenNthCalledWith(3, 'Merhaba', id);

    fireEvent.change(input, { target: { value: 'Merhaba' } });
    fireEvent.click(send);
    await waitFor(() => expect(input.value).toBe(''));
    expect(props.onSend.mock.calls[3][1]).not.toBe(id);
  });

  it('keeps Enter for new lines and supports Ctrl or Command + Enter outside composition', async () => {
    const props = chatProps();
    render(<BreakChat {...props} />);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Mesaj' });
    fireEvent.change(input, { target: { value: 'Bir' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true, isComposing: true });
    expect(props.onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(input.value).toBe(''));
    fireEvent.change(input, { target: { value: 'İki' } });
    fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(input.value).toBe(''));
    expect(props.onSend.mock.calls.map(([body]) => body)).toEqual(['Bir', 'İki']);
  });

  it('leaves history in place until the reader returns to the latest message', () => {
    const props = chatProps();
    const { rerender } = render(<BreakChat {...props} feed={feed} />);
    const log = screen.getByRole('log');
    Object.defineProperties(log, { scrollHeight: { value: 720 }, clientHeight: { value: 300 } });
    fireEvent.scroll(log, { target: { scrollTop: 80 } });
    const messages = [...feed.messages, { ...feed.messages[0], id: 'new', body: 'Yeni mesaj' }];
    rerender(<BreakChat {...props} feed={{ ...feed, messages }} />);
    expect(log.scrollTop).toBe(80);
    fireEvent.click(screen.getByRole('button', { name: 'Son mesaja git' }));
    expect(document.activeElement).toBe(log);
    expect(log.scrollTop).toBe(log.scrollHeight);
    expect(screen.queryByRole('button', { name: 'Son mesaja git' })).toBeNull();
  });

  it('uses the normalized Unicode character count for the 1–500 limit', async () => {
    const props = chatProps();
    render(<BreakChat {...props} />);
    const input = screen.getByRole('textbox', { name: 'Mesaj' });
    const send = screen.getByRole('button', { name: 'Gönder' }) as HTMLButtonElement;

    fireEvent.change(input, { target: { value: '   \n ' } });
    expect(send.disabled).toBe(true);
    const valid = '🌟'.repeat(500);
    fireEvent.change(input, { target: { value: ` ${valid}🌟 ` } });
    expect(send.disabled).toBe(true);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('501 / 500 karakter')).toBeTruthy();

    fireEvent.change(input, { target: { value: ` ${valid} ` } });
    expect(send.disabled).toBe(false);
    expect(input.getAttribute('aria-invalid')).toBe('false');
    fireEvent.click(send);
    expect(props.onSend).toHaveBeenCalledExactlyOnceWith(valid, expect.any(String));
    await waitFor(() => expect(screen.getByText('0 / 500 karakter')).toBeTruthy());
  });

  it('sends once for simultaneous submits and keeps the focused draft after a limit response', async () => {
    const props = chatProps();
    const pendingSend = Promise.withResolvers<void>();
    props.onSend.mockReturnValueOnce(pendingSend.promise);
    render(<BreakChat {...props} />);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Mesaj' });
    const form = input.form!;
    fireEvent.change(input, { target: { value: 'Birlikte çalışalım.' } });

    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(props.onSend).toHaveBeenCalledOnce();
    expect(input.disabled).toBe(true);

    const message = 'Kısa bir süre bekleyip tekrar mesaj gönder.';
    await act(async () => { pendingSend.reject(new Error(message)); });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(message);
    expect(input.getAttribute('aria-describedby')?.split(' ')).toContain(alert.id);
    expect(input.value).toBe('Birlikte çalışalım.');
    expect(document.activeElement).toBe(input);

    fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(input.value).toBe(''));
    expect(props.onSend.mock.calls[1]).toEqual(props.onSend.mock.calls[0]);
  });

  it('renders plain message text and offers reporting only for other participants', async () => {
    const props = chatProps();
    props.onReport.mockRejectedValueOnce('Bildirim gönderilemedi.');
    const { container } = render(<BreakChat {...props} feed={feed} />);

    const log = screen.getByRole('log', { name: 'Mola mesajları' });
    const [ownItem, peerItem] = within(log).getAllByRole('listitem');
    expect(within(ownItem).getByText('Sen')).toBeTruthy();
    expect(within(ownItem).queryByRole('button')).toBeNull();
    expect(within(peerItem).getByText(feed.messages[1].body)).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();

    const reportButton = screen.getByRole('button', { name: /Ayşe.*bildir/ });
    fireEvent.click(reportButton);
    const prompt = within(screen.getByRole('dialog', { name: 'Mesajı bildir' }));
    expect(prompt.getByText(feed.messages[1].body)).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    expect(document.activeElement).toBe(prompt.getByRole('button', { name: 'Vazgeç' }));
    expect(props.onReport).not.toHaveBeenCalled();
    fireEvent.click(prompt.getByRole('button', { name: 'Bildir' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Bildirim gönderilemedi.');
    fireEvent.click(reportButton);
    fireEvent.click(screen.getByRole('button', { name: 'Bildir' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Mesaj bildirildi.'));
    expect(props.onReport.mock.calls).toEqual([['another-message'], ['another-message']]);
    expect((screen.getByRole('button', { name: 'Bildirildi' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('cancels moderation without sending a request or clearing a draft', () => {
    const props = chatProps();
    render(<BreakChat {...props} feed={feed} />);
    const draft = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Mesaj' });
    fireEvent.change(draft, { target: { value: 'Sonraki soru' } });
    const trigger = screen.getByRole('button', { name: /Ayşe.*bildir/ });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(screen.getByRole('button', { name: /Ayşe.*engelle/ }));
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(props.onBlock).not.toHaveBeenCalled();
    expect(props.onReport).not.toHaveBeenCalled();
    expect(draft.value).toBe('Sonraki soru');
  });

  it('drops a pending confirmation when the message, sender, account or break changes', () => {
    const props = { ...chatProps(), feed };
    const { rerender } = render(<BreakChat {...props} />);
    const peer = feed.messages[1];
    for (const change of [
      { feed: emptyFeed },
      { feed: { ...feed, messages: [{ ...peer, id: 'different-message' }] } },
      { feed: { ...feed, messages: [{ ...peer, senderId: 'different-sender' }] } },
      { accountId: 'second-account' },
      { open: false },
    ]) {
      fireEvent.click(screen.getByRole('button', { name: /Ayşe.*bildir/ }));
      expect(screen.getByRole('dialog')).toBeTruthy();
      rerender(<BreakChat {...props} {...change} />);
      expect(screen.queryByRole('dialog')).toBeNull();
      rerender(<BreakChat {...props} />);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    expect(props.onReport).not.toHaveBeenCalled();
  });

  it('hides blocked participants and offers an unblock action', async () => {
    const props = chatProps();
    const { rerender } = render(<BreakChat {...props} feed={feed} />);

    fireEvent.click(screen.getByRole('button', { name: /Ayşe.*engelle/ }));
    const prompt = within(screen.getByRole('dialog', { name: 'Kullanıcıyı engelle' }));
    expect(prompt.getByText(/tüm odalarda/)).toBeTruthy();
    expect(props.onBlock).not.toHaveBeenCalled();
    fireEvent.click(prompt.getByRole('button', { name: 'Engelle' }));
    expect(props.onBlock).toHaveBeenCalledExactlyOnceWith('peer-account', true);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Kullanıcı engellendi.'));

    rerender(<BreakChat {...props} feed={{ ...feed, blockedUsers: [{ id: 'peer-account', label: 'Ayşe' }] }} />);
    expect(screen.queryByText(feed.messages[1].body)).toBeNull();
    fireEvent.click(screen.getByText('Engellenen kullanıcılar (1)'));
    fireEvent.click(screen.getByRole('button', { name: /Ayşe.*engelini kaldır/ }));
    expect(props.onBlock).toHaveBeenNthCalledWith(2, 'peer-account', false);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Kullanıcının engeli kaldırıldı.'));
  });
});
