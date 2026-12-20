import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ContactForm, { validateContactForm } from './ContactForm';

vi.mock('@/lib/turnstile', () => ({
  challenge: () => Promise.resolve({ 'X-Turnstile-Token': 'fixture' }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('validateContactForm', () => {
  it('reports missing required fields and invalid email format', () => {
    expect(
      validateContactForm({
        name: '',
        email: 'invalid',
        message: '',
      }),
    ).toEqual({
      name: '必須項目です',
      email: 'メールアドレスの形式が正しくありません',
      message: '必須項目です',
    });
  });
});

describe('ContactForm', () => {
  it('enables confirmation only after valid values are entered', async () => {
    const user = userEvent.setup();
    render(<ContactForm />);

    const confirmButton = screen.getByRole('button', { name: '内容を確認する' });
    expect(confirmButton.hasAttribute('disabled')).toBe(true);

    await user.type(screen.getByLabelText('名前'), '山田太郎');
    expect(document.querySelectorAll('input[type="email"]')).toHaveLength(1);
    await user.type(screen.getByLabelText('メールアドレス'), 'a@example.com');
    await user.type(screen.getByLabelText('お問い合わせ内容'), 'お問い合わせです。');

    expect(confirmButton.hasAttribute('disabled')).toBe(false);
    await user.click(confirmButton);

    expect(screen.getByRole('button', { name: '送信する' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '内容を編集する' })).toBeTruthy();
    expect(screen.getByLabelText('名前').hasAttribute('disabled')).toBe(true);
  });

  it('shows a validation message after leaving an invalid field', async () => {
    const user = userEvent.setup();
    render(<ContactForm />);

    const email = screen.getByLabelText('メールアドレス');
    await user.type(email, 'invalid');
    await user.tab();

    expect(screen.getByRole('alert').textContent).toBe('メールアドレスの形式が正しくありません');
  });
});

describe('contact failure recovery', () => {
  it.each(['http', 'network'])(
    'retains fields after %s failure and retries edited values',
    async (failure) => {
      const fetchMock = vi.fn();
      if (failure === 'http') fetchMock.mockResolvedValueOnce({ ok: false });
      else fetchMock.mockRejectedValueOnce(new Error('network'));
      fetchMock.mockResolvedValue({ ok: false });
      vi.stubGlobal('fetch', fetchMock);
      const user = userEvent.setup();
      render(<ContactForm />);
      await user.type(screen.getByLabelText('名前'), '確認');
      await user.type(screen.getByLabelText('メールアドレス'), 'before@example.com');
      await user.type(screen.getByLabelText('お問い合わせ内容'), '保持する本文');
      await user.click(screen.getByRole('button', { name: '内容を確認する' }));
      await user.click(screen.getByRole('button', { name: '送信する', exact: true }));
      await waitFor(() => {
        expect(screen.getByRole('alert')).toBe(document.activeElement);
      });
      expect(screen.getByLabelText<HTMLInputElement>('名前').value).toBe('確認');
      expect(screen.getByLabelText<HTMLTextAreaElement>('お問い合わせ内容').value).toBe(
        '保持する本文',
      );
      expect(
        screen.getByRole('button', { name: 'もう一度送信する' }).hasAttribute('disabled'),
      ).toBe(false);
      await user.click(screen.getByRole('button', { name: '内容を編集する' }));
      await user.clear(screen.getByLabelText('メールアドレス'));
      await user.type(screen.getByLabelText('メールアドレス'), 'after@example.com');
      await user.click(screen.getByRole('button', { name: '内容を確認する' }));
      await user.click(screen.getByRole('button', { name: '送信する', exact: true }));
      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledTimes(2);
      });
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/contact',
        expect.objectContaining({
          body: JSON.stringify({
            name: '確認',
            email: 'after@example.com',
            message: '保持する本文',
          }),
        }),
      );
    },
  );
});

it('does not start another request while a submission is pending', async () => {
  let finish: (value: { ok: boolean }) => void = () => {};
  const fetchMock = vi.fn(
    () =>
      new Promise<{ ok: boolean }>((resolve) => {
        finish = resolve;
      }),
  );
  vi.stubGlobal('fetch', fetchMock);
  const user = userEvent.setup();
  render(<ContactForm />);
  await user.type(screen.getByLabelText('名前'), '確認');
  await user.type(screen.getByLabelText('メールアドレス'), 'review@example.com');
  await user.type(screen.getByLabelText('お問い合わせ内容'), '本文');
  await user.click(screen.getByRole('button', { name: '内容を確認する' }));
  await user.dblClick(screen.getByRole('button', { name: '送信する', exact: true }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '送信中…' }).hasAttribute('disabled')).toBe(true);
  finish({ ok: false });
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'もう一度送信する' }).hasAttribute('disabled')).toBe(
      false,
    );
  });
});
