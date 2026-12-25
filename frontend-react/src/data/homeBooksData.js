// ─── Home Page Book Data ───────────────────────────────────────
// Dynamic bookstore books are loaded from /api/store/books/.

export const trendingCategories = [
  { id: 'for-you', label: 'For you' },
  { id: 'personal-growth', label: 'Personal growth' },
  { id: 'fiction', label: 'Fiction' },
  { id: 'mind-wellbeing', label: 'Mind & wellbeing' },
  { id: 'creativity', label: 'Creativity' },
];

export const trendingBooks = [];

export const mostReadBooks = [];

export const freeClassicBooks = [];

export const premiumLibraryPreview = [];

export const premiumPlans = [
  {
    id: 'starter',
    name: 'Free Starter',
    price: '₹0',
    period: 'forever',
    storage: '500 MB PDF storage',
    features: [
      'All dyslexia fonts, spacing & focus line',
      'Read-aloud voice & word highlighting',
      'Upload up to 10 personal PDFs',
      'Free classics bookshelf included',
    ],
    cta: 'Your current plan',
    popular: false,
  },
  {
    id: 'plus',
    name: 'Reader Plus',
    price: '₹149',
    period: '/month',
    storage: '15 GB PDF storage',
    features: [
      'Store hundreds of textbooks & PDFs',
      'Instant cross-device library sync',
      'Offline voice & highlight backup',
      '20% off every book rental',
    ],
    cta: 'Upgrade to Plus',
    popular: true,
  },
  {
    id: 'vault',
    name: 'Study Vault',
    price: '₹299',
    period: '/month',
    storage: '50 GB PDF storage',
    features: [
      'Everything in Reader Plus',
      'Unlimited large PDFs & research packs',
      'Priority AI simplification & summaries',
      'Family sharing for up to 4 profiles',
    ],
    cta: 'Choose Study Vault',
    popular: false,
  },
];
