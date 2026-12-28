import React, { useState, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ArrowRight,
  FileText,
  FolderOpen,
  X,
  Crown,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Receipt,
} from 'lucide-react';
import { premiumLibraryPreview } from '../data/homeBooksData';
import { paymentsApi, loadRazorpayScript } from '../utils/paymentsApi';

function formatBytes(bytes = 0) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(bytes % 1024 ** 3 === 0 ? 0 : 1)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

export default function PremiumSection({ isPlansOpen: controlledOpen, onOpenChange, modalOnly = false }) {
  const queryClient = useQueryClient();
  const [internalOpen, setInternalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('plans'); // plans | billing
  const [billingInterval, setBillingInterval] = useState('MONTHLY'); // MONTHLY | YEARLY

  const [checkoutState, setCheckoutState] = useState({ status: 'idle', message: '' }); // idle | processing | success | error
  const [cancelling, setCancelling] = useState(false);

  const isPlansOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setIsPlansOpen = (val) => {
    setInternalOpen(val);
    onOpenChange?.(val);
  };

  // Prefetch public plans once so clicking "Upgrade to Premium" opens instantly
  useEffect(() => {
    queryClient.prefetchQuery({
      queryKey: ['payments-plans'],
      queryFn: () => paymentsApi.getPlans().catch(() => []),
      staleTime: 15 * 60 * 1000,
    });
  }, [queryClient]);

  const { data: plans = [], isLoading: plansLoading } = useQuery({
    queryKey: ['payments-plans'],
    queryFn: () => paymentsApi.getPlans().catch(() => []),
    enabled: isPlansOpen,
    staleTime: 15 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
  });

  const { data: entitlements = null } = useQuery({
    queryKey: ['payments-entitlements'],
    queryFn: async () => {
      const res = await paymentsApi.getMyEntitlements().catch(() => null);
      return res && !res.error ? res : null;
    },
    enabled: isPlansOpen,
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  });

  const { data: history = [] } = useQuery({
    queryKey: ['payments-history'],
    queryFn: async () => {
      const res = await paymentsApi.getPaymentHistory().catch(() => []);
      return Array.isArray(res) ? res : [];
    },
    enabled: isPlansOpen && activeTab === 'billing',
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  });

  // Only show full loading spinner if no cached plans exist yet
  const loading = plansLoading && plans.length === 0;

  const refreshBillingData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['payments-entitlements'] }),
      queryClient.invalidateQueries({ queryKey: ['payments-history'] }),
      queryClient.invalidateQueries({ queryKey: ['payments-plans'] }),
    ]);
  };

  const visiblePlans = useMemo(() => {
    return plans.filter(
      (p) => p.billing_interval === 'FOREVER' || p.billing_interval === billingInterval
    );
  }, [plans, billingInterval]);

  const handleCheckout = async (plan) => {
    if (!plan || plan.price_paise <= 0) {
      setCheckoutState({
        status: 'idle',
        message: 'You are on the Free plan (200 MB storage included). Upgrade to unlock more AI access.',
      });
      return;
    }

    setCheckoutState({ status: 'processing', message: `Creating secure order for ${plan.name}...` });
    try {
      const scriptReady = await loadRazorpayScript();
      if (!scriptReady || !window.Razorpay) {
        throw new Error('Could not load Razorpay Checkout. Check your internet connection.');
      }

      const idempotencyKey = `ord-${plan.slug}-${Date.now()}`;
      const orderResp = await paymentsApi.createOrder(plan.slug, idempotencyKey);
      const rzp = orderResp?.razorpay;
      if (!rzp?.key_id || !rzp?.order_id) {
        throw new Error('Payment gateway is not configured yet on the server.');
      }

      setCheckoutState({ status: 'processing', message: 'Waiting for payment confirmation...' });

      const rzpInstance = new window.Razorpay({
        key: rzp.key_id,
        amount: rzp.amount,
        currency: rzp.currency || 'INR',
        name: 'NeuroReader',
        description: `${plan.name} (${plan.billing_interval})`,
        order_id: rzp.order_id,
        theme: { color: '#4B3AE8' },
        handler: async (response) => {
          setCheckoutState({ status: 'processing', message: 'Verifying payment securely with server...' });
          try {
            const verifyResp = await paymentsApi.verifyPayment({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            queryClient.setQueryData(['payments-entitlements'], verifyResp.entitlements);
            await refreshBillingData();
            queryClient.invalidateQueries({ queryKey: ['storage-quota'] });
            setCheckoutState({
              status: 'success',
              message: `${plan.name} activated! Your storage quota and AI credits are now live.`,
            });
            setActiveTab('billing');
          } catch (err) {
            setCheckoutState({
              status: 'error',
              message: err?.message || 'Payment verification failed.',
            });
          }
        },
        modal: {
          ondismiss: () => {
            setCheckoutState((prev) =>
              prev.status === 'processing'
                ? { status: 'idle', message: 'Payment cancelled. No charges were made.' }
                : prev
            );
          },
        },
      });
      rzpInstance.on('payment.failed', (resp) => {
        setCheckoutState({
          status: 'error',
          message: resp?.error?.description || 'Payment failed. Please try again.',
        });
      });
      rzpInstance.open();
    } catch (err) {
      setCheckoutState({
        status: 'error',
        message:
          err?.status === 401
            ? 'Please sign in to subscribe to a plan.'
            : err?.message || 'Unable to start checkout.',
      });
    }
  };

  const handleCancelSubscription = async () => {
    setCancelling(true);
    setCheckoutState({ status: 'processing', message: 'Cancelling subscription...' });
    try {
      await paymentsApi.cancelSubscription({ cancel_at_period_end: true });
      await refreshBillingData();
      setCheckoutState({
        status: 'success',
        message: 'Subscription will cancel at the end of your current billing period.',
      });
    } catch (err) {
      setCheckoutState({
        status: 'error',
        message: err?.message || 'Could not cancel subscription.',
      });
    } finally {
      setCancelling(false);
    }
  };

  const activePlanSlug = entitlements?.active_plan?.slug || 'free';

  return (
    <>
      {!modalOnly && (
      <section id="premium-section" className="relative overflow-hidden rounded-[28px] bg-gradient-to-br from-[#231942] via-[#2A1E4F] to-[#1A1233] p-6 sm:p-10 lg:p-12 text-white shadow-[0_18px_48px_rgba(26,18,51,0.18)]">
        <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#6E5CF6]/20 blur-[90px] pointer-events-none" />
        <div className="absolute -bottom-20 -left-20 w-64 h-64 rounded-full bg-[#A29BFE]/10 blur-[80px] pointer-events-none" />

        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-6">
            <span className="text-[10.5px] font-bold tracking-[0.16em] uppercase text-[#BDB5FF] block mb-2.5">
              NEUROREADER PREMIUM
            </span>
            <h2 className="text-3xl sm:text-[38px] font-extrabold text-white tracking-[-0.02em] leading-[1.08] mb-3.5">
              A bigger home
              <br />
              for your books.
            </h2>
            <p className="text-sm sm:text-[15px] text-white/75 leading-relaxed max-w-md mb-5">
              More PDFs. More space. The same comfortable reading experience.
            </p>
            <ul className="space-y-2.5 mb-7">
              <li className="flex items-center gap-2.5 text-sm text-white/90">
                <span className="w-5 h-5 rounded-full bg-white/15 flex items-center justify-center flex-shrink-0">
                  <Check className="w-3 h-3 text-[#C4BDFF]" />
                </span>
                <span>More storage for your PDFs</span>
              </li>
              <li className="flex items-center gap-2.5 text-sm text-white/90">
                <span className="w-5 h-5 rounded-full bg-white/15 flex items-center justify-center flex-shrink-0">
                  <Check className="w-3 h-3 text-[#C4BDFF]" />
                </span>
                <span>Your library, across devices</span>
              </li>
            </ul>
            <div className="flex flex-col sm:flex-row sm:items-center gap-3.5">
              <button
                type="button"
                onClick={() => setIsPlansOpen(true)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-white hover:bg-[#F5F3FF] text-[#1A1233] font-bold text-sm px-6 py-3 rounded-full transition-all shadow-md active:scale-[0.98] cursor-pointer"
              >
                <span>Explore Premium</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <span className="text-xs text-white/60 leading-snug">
                Reading tools stay free. Upgrade only when you need more space.
              </span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="bg-white/[0.08] border border-white/15 backdrop-blur-md rounded-2xl p-4 sm:p-5">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center text-[#D4CEFF] flex-shrink-0">
                  <FolderOpen className="w-4.5 h-4.5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white leading-tight">
                    Room for every chapter
                  </h3>
                  <p className="text-[11.5px] text-white/65">Your expanded PDF library</p>
                </div>
              </div>
              <div className="space-y-2.5">
                {premiumLibraryPreview.map((item) => (
                  <div
                    key={item.id}
                    className="bg-white rounded-xl px-3.5 py-3 text-[#141416] flex items-center justify-between gap-3 shadow-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-[#EFEBFD] text-[#4B3AE8] flex items-center justify-center flex-shrink-0">
                        <FileText className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs sm:text-[13px] font-bold text-[#141416] truncate">
                          {item.fileName}
                        </p>
                        <p className="text-[11px] text-[#686472] truncate">{item.subtitle}</p>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-[#4B3AE8] bg-[#F2EFFC] px-2.5 py-1 rounded-full flex-shrink-0">
                      {item.tag}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between mt-4 pt-3 border-t border-white/10 text-[11.5px]">
                <span className="text-white/75 font-medium">More space. Less deleting.</span>
                <span className="text-[#C4BDFF] font-semibold">Up to 10 GB + AI Credits</span>
              </div>
            </div>
          </div>
        </div>
      </section>
      )}

      {/* Plans & Billing Dashboard Modal */}
      {isPlansOpen && (
        <div
          className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsPlansOpen(false)}
        >
          <div
            className="bg-white border border-[#E6E2EE] rounded-3xl max-w-4xl w-full p-6 sm:p-8 shadow-2xl max-h-[90vh] overflow-y-auto modal-scroll"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 mb-5">
              <div>
                <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold tracking-[0.14em] uppercase text-[#4B3AE8] mb-1">
                  <Crown className="w-3.5 h-3.5" />
                  <span>NeuroReader Premium &amp; Billing</span>
                </span>
                <h3 className="text-2xl font-extrabold text-[#141416] tracking-tight">
                  Plans, AI credits &amp; subscription
                </h3>
                <p className="text-xs sm:text-sm text-[#686472] mt-1">
                  Secured by Razorpay · Test mode pricing is set to <strong>₹1</strong> per paid plan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsPlansOpen(false)}
                aria-label="Close storage plans"
                className="p-2 rounded-full text-[#686472] hover:bg-[#F5F3F9] hover:text-[#141416] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Tabs + Billing Interval */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#F5F3F9] border border-[#E6E2EE]">
                <button
                  type="button"
                  onClick={() => setActiveTab('plans')}
                  className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                    activeTab === 'plans' ? 'bg-white text-[#141416] shadow-2xs' : 'text-[#686472]'
                  }`}
                >
                  Plans
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('billing')}
                  className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                    activeTab === 'billing' ? 'bg-white text-[#141416] shadow-2xs' : 'text-[#686472]'
                  }`}
                >
                  Subscription &amp; Billing
                </button>
              </div>

              {activeTab === 'plans' && (
                <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#F5F3F9] border border-[#E6E2EE]">
                  {['MONTHLY', 'YEARLY'].map((interval) => (
                    <button
                      key={interval}
                      type="button"
                      onClick={() => setBillingInterval(interval)}
                      className={`px-3.5 py-1 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                        billingInterval === interval
                          ? 'bg-[#4B3AE8] text-white'
                          : 'text-[#686472] hover:text-[#141416]'
                      }`}
                    >
                      {interval === 'MONTHLY' ? 'Monthly' : 'Yearly'}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Status Banner */}
            {checkoutState.message && (
              <div
                className={`mb-5 rounded-xl px-4 py-3 text-xs sm:text-sm font-medium flex items-center gap-2.5 border ${
                  checkoutState.status === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : checkoutState.status === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-[#EFEBFD] border-[#D7CEF9] text-[#3526B8]'
                }`}
              >
                {checkoutState.status === 'processing' && <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />}
                {checkoutState.status === 'success' && <CheckCircle2 className="w-4 h-4 flex-shrink-0" />}
                {checkoutState.status === 'error' && <AlertCircle className="w-4 h-4 flex-shrink-0" />}
                <span>{checkoutState.message}</span>
              </div>
            )}

            {loading && plans.length === 0 ? (
              <div className="py-16 flex flex-col items-center justify-center gap-2 text-[#686472]">
                <Loader2 className="w-6 h-6 animate-spin text-[#4B3AE8]" />
                <span className="text-xs font-medium">Loading live plans...</span>
              </div>
            ) : activeTab === 'plans' ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {visiblePlans.map((plan) => {
                  const isCurrent = plan.slug === activePlanSlug;
                  const isPro = plan.slug.startsWith('pro');
                  return (
                    <div
                      key={plan.id}
                      className={`rounded-2xl p-5 border flex flex-col justify-between ${
                        isPro
                          ? 'bg-[#FAF9FF] border-[#4B3AE8] ring-2 ring-[#4B3AE8]/15'
                          : 'bg-white border-[#E6E2EE]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <h4 className="text-base font-bold text-[#141416]">{plan.name}</h4>
                          {isPro && (
                            <span className="text-[10px] font-bold uppercase tracking-wider bg-[#4B3AE8] text-white px-2.5 py-0.5 rounded-full">
                              Popular
                            </span>
                          )}
                        </div>
                        <div className="flex items-baseline gap-1 mb-1">
                          <span className="text-3xl font-black text-[#141416]">
                            ₹{plan.price_paise === 0 ? '0' : plan.price_rupees}
                          </span>
                          <span className="text-xs text-[#686472]">
                            /{plan.billing_interval === 'FOREVER' ? 'forever' : plan.billing_interval.toLowerCase()}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-[#4B3AE8] mb-3">
                          {formatBytes(plan.storage_quota_bytes)} storage · {plan.ai_credits_per_cycle} AI credits
                        </p>
                        <ul className="space-y-2 mb-6">
                          {(plan.features || []).map((feat) => (
                            <li
                              key={feat.feature_key}
                              className={`flex items-start gap-2 text-xs ${
                                feat.is_enabled ? 'text-[#4C4858]' : 'text-[#A09BA8] line-through'
                              }`}
                            >
                              <Check
                                className={`w-3.5 h-3.5 flex-shrink-0 mt-0.5 ${
                                  feat.is_enabled ? 'text-[#4B3AE8]' : 'text-[#CFCAD8]'
                                }`}
                              />
                              <span>{feat.label}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <button
                        type="button"
                        disabled={checkoutState.status === 'processing' || (isCurrent && plan.price_paise === 0)}
                        onClick={() => handleCheckout(plan)}
                        className={`w-full py-2.5 rounded-full text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
                          isPro
                            ? 'bg-[#4B3AE8] hover:bg-[#3E2ED6] text-white'
                            : plan.price_paise === 0
                            ? 'bg-[#F5F3F9] text-[#5E5A68]'
                            : 'bg-[#141416] hover:bg-[#2A2A32] text-white'
                        }`}
                      >
                        {isCurrent
                          ? 'Current plan'
                          : plan.price_paise === 0
                          ? 'Included Free'
                          : `Subscribe for ₹${plan.price_rupees}`}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-5">
                {/* Active Entitlement Summary */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-2xl border border-[#E6E2EE] bg-[#FAF9FF] p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#686472]">Active Plan</p>
                    <p className="text-lg font-extrabold text-[#141416] mt-1">
                      {entitlements?.active_plan?.name || 'Free'}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#E6E2EE] bg-white p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#686472]">Storage Quota</p>
                    <p className="text-lg font-extrabold text-[#4B3AE8] mt-1">
                      {formatBytes(entitlements?.storage_quota_bytes || 500 * 1024 * 1024)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#E6E2EE] bg-white p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#686472] inline-flex items-center gap-1">
                      <Sparkles className="w-3 h-3 text-[#4B3AE8]" />
                      AI Credits
                    </p>
                    <p className="text-lg font-extrabold text-[#141416] mt-1 tabular-nums">
                      {entitlements?.ai_credits_balance ?? 0}
                    </p>
                  </div>
                </div>

                {entitlements?.active_subscription && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E6E2EE] p-4">
                    <div className="text-xs text-[#686472]">
                      Subscription status: <strong className="text-[#141416]">{entitlements.status}</strong>
                    </div>
                    <button
                      type="button"
                      disabled={cancelling}
                      onClick={handleCancelSubscription}
                      className="px-4 py-1.5 rounded-full border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {cancelling ? 'Cancelling...' : 'Cancel subscription'}
                    </button>
                  </div>
                )}

                {/* Billing History */}
                <div>
                  <h4 className="text-sm font-bold text-[#141416] mb-2.5 inline-flex items-center gap-1.5">
                    <Receipt className="w-4 h-4 text-[#4B3AE8]" />
                    <span>Billing history</span>
                  </h4>
                  {history.length === 0 ? (
                    <div className="rounded-2xl border border-[#E6E2EE] p-6 text-center text-xs text-[#686472]">
                      No payments yet. Choose a plan to get started.
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-[#E6E2EE] overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#F8F7FB] text-[#686472]">
                          <tr>
                            <th className="px-4 py-2.5 font-semibold">Order</th>
                            <th className="px-4 py-2.5 font-semibold">Amount</th>
                            <th className="px-4 py-2.5 font-semibold">Status</th>
                            <th className="px-4 py-2.5 font-semibold">Date</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFEBF4]">
                          {history.map((tx) => (
                            <tr key={tx.id}>
                              <td className="px-4 py-2.5 font-medium text-[#141416]">{tx.order_number}</td>
                              <td className="px-4 py-2.5 tabular-nums">₹{(tx.amount_paise / 100).toFixed(2)}</td>
                              <td className="px-4 py-2.5">
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#EFEBFD] text-[#4B3AE8]">
                                  {tx.status}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 text-[#686472]">
                                {new Date(tx.created_at).toLocaleDateString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
