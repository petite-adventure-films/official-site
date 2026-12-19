// Error feedback: https://www.figma.com/design/KOXqODf4v4aBYzNOyFipMO?node-id=14-51
import { challenge } from '@/lib/turnstile';
import { useEffect, useMemo, useRef, useState } from 'react';

type FormValues = {
  name: string;
  email: string;
  message: string;
};

type FormErrors = Partial<Record<keyof FormValues, string>>;
type TouchedFields = Partial<Record<keyof FormValues, boolean>>;

const initialValues: FormValues = { name: '', email: '', message: '' };
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateContactForm(values: FormValues): FormErrors {
  const errors: FormErrors = {};

  if (values.name.length === 0) errors.name = '必須項目です';
  else if (values.name.length > 50) errors.name = '50文字以内で入力してください';

  if (values.email.length === 0) errors.email = '必須項目です';
  else if (!EMAIL_PATTERN.test(values.email)) {
    errors.email = 'メールアドレスの形式が正しくありません';
  }

  if (values.message.length === 0) errors.message = '必須項目です';
  else if (values.message.length > 400) errors.message = '400文字以内で入力してください';

  return errors;
}

export default function ContactForm() {
  const [values, setValues] = useState(initialValues);
  const [touched, setTouched] = useState<TouchedFields>({});
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);
  const submissionId = useRef<string | null>(null);
  const requestPending = useRef(false);
  const failureRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (submitFailed) failureRef.current?.focus();
  }, [submitFailed]);
  const errors = useMemo(() => validateContactForm(values), [values]);
  const valid = Object.keys(errors).length === 0;

  const update = (key: keyof FormValues, value: string) => {
    submissionId.current = null;
    setValues((current) => ({ ...current, [key]: value }));
  };
  const markTouched = (key: keyof FormValues) => {
    setTouched((current) => ({ ...current, [key]: true }));
  };

  const submit = async () => {
    if (!valid || requestPending.current) return;
    if (!confirming) {
      setConfirming(true);
      return;
    }

    requestPending.current = true;
    setSubmitFailed(false);
    setSubmitting(true);
    try {
      submissionId.current ??= crypto.randomUUID();
      const response = await fetch('/api/contact', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(await challenge('contact')),
          'X-Submission-Id': submissionId.current,
        },
        body: JSON.stringify({
          name: values.name,
          email: values.email,
          message: values.message,
        }),
      });
      // A missing API route can return the static site's HTML with HTTP 200.
      const result: unknown = response.ok && !response.redirected ? await response.json() : null;
      if (
        !result ||
        typeof result !== 'object' ||
        !('success' in result) ||
        result.success !== true
      )
        throw new Error('Contact submission failed');
      window.location.href = '/contact/thanks/';
    } catch {
      setSubmitFailed(true);
      requestPending.current = false;
      setSubmitting(false);
    }
  };

  const labelClass = "flex gap-1 text-xs text-gray-900 before:text-red-600 before:content-['*']";
  const inputClass =
    'mt-2 block h-10 w-4/5 border border-black p-2 disabled:border-gray-100 disabled:bg-gray-50 disabled:text-black disabled:opacity-100';
  const submitButtonStateClass =
    valid && !submitting
      ? 'border border-black bg-blue-600 text-white sm:hover:border-blue-600 sm:hover:bg-gray-100 sm:hover:text-blue-600'
      : 'cursor-not-allowed bg-gray-100 text-gray-500';
  const errorMessage = (key: keyof FormValues) =>
    touched[key] && errors[key] ? (
      <p id={`contact-${key}-error`} role="alert" className="mt-1 text-xs text-red-600">
        {errors[key]}
      </p>
    ) : null;

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className={labelClass} htmlFor="contact-name">
        名前
      </label>
      <input
        id="contact-name"
        aria-invalid={Boolean(touched.name && errors.name)}
        aria-describedby={touched.name && errors.name ? 'contact-name-error' : undefined}
        name="name"
        autoComplete="name"
        type="text"
        className={inputClass}
        value={values.name}
        onChange={(event) => {
          update('name', event.target.value);
        }}
        onBlur={() => {
          markTouched('name');
        }}
        disabled={confirming}
        required
      />
      {errorMessage('name')}

      <div className="mt-4">
        <label className={labelClass} htmlFor="contact-email">
          メールアドレス
        </label>
      </div>
      <input
        id="contact-email"
        aria-invalid={Boolean(touched.email && errors.email)}
        aria-describedby={touched.email && errors.email ? 'contact-email-error' : undefined}
        name="email"
        autoComplete="email"
        type="email"
        className={inputClass}
        value={values.email}
        onChange={(event) => {
          update('email', event.target.value);
        }}
        onBlur={() => {
          markTouched('email');
        }}
        disabled={confirming}
        required
      />
      {errorMessage('email')}

      <div className="mt-4">
        <label className={labelClass} htmlFor="contact-message">
          お問い合わせ内容
        </label>
      </div>
      <textarea
        id="contact-message"
        aria-invalid={Boolean(touched.message && errors.message)}
        aria-describedby={touched.message && errors.message ? 'contact-message-error' : undefined}
        name="message"
        className="mt-2 block h-32 w-full rounded-none border border-black p-2 disabled:border-gray-100 disabled:bg-gray-50 disabled:opacity-100"
        value={values.message}
        onChange={(event) => {
          update('message', event.target.value);
        }}
        onBlur={() => {
          markTouched('message');
        }}
        disabled={confirming}
        required
      />
      {errorMessage('message')}

      {submitFailed && (
        <p ref={failureRef} role="alert" tabIndex={-1} className="mt-paf-16 text-paf-status-error">
          送信を完了できませんでした。入力内容は保持されています。内容を編集するか、もう一度送信してください。
        </p>
      )}
      <div className="mt-8">
        <button
          type="submit"
          disabled={!valid || submitting}
          className={`inline-flex min-w-48 items-center gap-2 px-6 py-4 text-base font-medium ${submitButtonStateClass}`}
        >
          {submitting
            ? '送信中…'
            : confirming
              ? submitFailed
                ? 'もう一度送信する'
                : '送信する'
              : '内容を確認する'}
        </button>
        {confirming && !submitting && (
          <button
            type="button"
            className="link-text mt-2 block"
            onClick={() => {
              setConfirming(false);
              setSubmitFailed(false);
            }}
          >
            内容を編集する
          </button>
        )}
      </div>
    </form>
  );
}
