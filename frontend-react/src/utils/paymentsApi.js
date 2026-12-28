/**
 * NeuroReader Payments, Subscriptions & Entitlements API Client (/api/v1/*)
 * All pricing, order creation, and signature verification happen server-side in Django.
 */
import { authApi } from './apiClient';

const PAYMENTS_BASE = '/api/v1';

async function request(url, options = {}, isRetry = false) {
  const { headers: optHeaders, ...restOptions } = options;
  const res = await fetch(url, {
    credentials: 'include',
    ...restOptions,
    headers: {
      'Content-Type': 'application/json',
      ...(optHeaders || {}),
    },
  });

  if (res.status === 401 && !isRetry) {
    try {
      await authApi.refresh();
      return request(url, options, true);
    } catch {
      window.dispatchEvent(new CustomEvent('neuroread:auth:expired'));
    }
  }

  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || data?.detail || 'Payment request failed.');
    err.status = res.status;
    err.code = data?.error?.code;
    throw err;
  }
  return data;
}

let razorpayLoadPromise = null;

export function loadRazorpayScript() {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  if (razorpayLoadPromise) return razorpayLoadPromise;

  razorpayLoadPromise = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => {
      razorpayLoadPromise = null;
      resolve(false);
    };
    document.body.appendChild(script);
  });

  return razorpayLoadPromise;
}

export const paymentsApi = {
  getPlans: () => request(`${PAYMENTS_BASE}/plans/`),
  createOrder: (planId, idempotencyKey) =>
    request(`${PAYMENTS_BASE}/orders/`, {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      body: JSON.stringify({ plan_id: planId, idempotency_key: idempotencyKey || '' }),
    }),
  verifyPayment: ({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) =>
    request(`${PAYMENTS_BASE}/payments/verify/`, {
      method: 'POST',
      body: JSON.stringify({ razorpay_order_id, razorpay_payment_id, razorpay_signature }),
    }),
  getPaymentHistory: () => request(`${PAYMENTS_BASE}/payments/history/`),
  getCurrentSubscription: () => request(`${PAYMENTS_BASE}/subscriptions/current/`),
  getSubscriptionHistory: () => request(`${PAYMENTS_BASE}/subscriptions/history/`),
  cancelSubscription: ({ subscription_id, reason = '', cancel_at_period_end = true } = {}) =>
    request(`${PAYMENTS_BASE}/subscriptions/cancel/`, {
      method: 'POST',
      body: JSON.stringify({ subscription_id, reason, cancel_at_period_end }),
    }),
  getMyEntitlements: () => request(`${PAYMENTS_BASE}/entitlements/me/`),
  getCreditWallet: () => request(`${PAYMENTS_BASE}/credits/wallet/`),
  consumeCredits: ({ amount, reference_id = '', idempotency_key, note = 'AI chat usage' }) =>
    request(`${PAYMENTS_BASE}/credits/consume/`, {
      method: 'POST',
      body: JSON.stringify({
        amount,
        reference_type: 'ai_chat',
        reference_id,
        idempotency_key,
        note,
      }),
    }),

  // Paid Bookstore Book Checkout (server-side price + HMAC signature verification)
  createBookOrder: ({ slug, mode = 'buy' }) =>
    request(`${PAYMENTS_BASE}/books/orders/`, {
      method: 'POST',
      body: JSON.stringify({ slug, mode }),
    }),
  verifyBookPayment: ({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) =>
    request(`${PAYMENTS_BASE}/books/verify/`, {
      method: 'POST',
      body: JSON.stringify({ razorpay_order_id, razorpay_payment_id, razorpay_signature }),
    }),
};
