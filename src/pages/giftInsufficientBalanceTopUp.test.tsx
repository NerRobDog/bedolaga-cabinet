// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformProvider } from '@/platform/PlatformProvider';
import ruLocale from '@/locales/ru.json';
import type { GiftConfig } from '@/api/gift';

/**
 * Подарок с баланса, а денег не хватает: кнопка «Пополнить» ведёт сразу на
 * пополнение недостающей суммы и возвращает на экран подарка.
 *
 * Раньше здесь была ссылка на общий раздел баланса: сумму приходилось считать
 * самому, а после оплаты искать подарок заново.
 */

function ru(key: string): string {
  const value = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], ruLocale);
  if (typeof value !== 'string') throw new Error(`нет строки ${key}`);
  return value;
}

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown, options?: Record<string, unknown>) => {
      const opts = typeof fallback === 'object' && fallback !== null ? fallback : options;
      let template: string;
      try {
        template = ru(key);
      } catch {
        template = typeof fallback === 'string' ? fallback : key;
      }
      return template.replace(/{{(\w+)}}/g, (_m, name) => String((opts as never)?.[name] ?? ''));
    },
    i18n: { language: 'ru', changeLanguage: () => Promise.resolve() },
  }),
  Trans: ({ children }: { children?: unknown }) => children ?? null,
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

const state = { config: null as GiftConfig | null };

vi.mock('@/api/gift', () => ({
  giftApi: {
    getConfig: () => Promise.resolve(state.config),
    getSentGifts: () => Promise.resolve([]),
    getReceivedGifts: () => Promise.resolve([]),
    createPurchase: () => Promise.resolve({}),
    activateGiftCode: () => Promise.resolve({}),
  },
}));

vi.mock('@/api/branding', () => ({
  brandingApi: { getTelegramWidgetConfig: () => Promise.resolve({ bot_username: 'bot' }) },
}));

vi.mock('@/api/currency', () => ({
  currencyApi: { getExchangeRates: () => Promise.resolve({ USD: 100, CNY: 14, IRR: 0.0024 }) },
}));

const config = (balanceKopeks: number, priceKopeks: number): GiftConfig => ({
  is_enabled: true,
  tariffs: [
    {
      id: 1,
      name: 'Базовый',
      description: null,
      traffic_limit_gb: 100,
      device_limit: 1,
      is_highlighted: false,
      periods: [
        {
          days: 30,
          price_kopeks: priceKopeks,
          price_label: `${priceKopeks / 100} ₽`,
          original_price_kopeks: null,
          discount_percent: null,
          is_highlighted: false,
        },
      ],
    },
  ],
  payment_methods: [],
  balance_kopeks: balanceKopeks,
  currency_symbol: '₽',
  promo_group_name: null,
  active_discount_percent: null,
  active_discount_expires_at: null,
});

if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  cleanup();
  state.config = null;
});

function TopUpProbe() {
  const location = useLocation();
  return <div data-testid="top-up">{location.pathname + location.search}</div>;
}

async function renderGift() {
  const Gift = (await import('@/pages/GiftSubscription')).default;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PlatformProvider>
        <MemoryRouter initialEntries={['/gift']}>
          <Routes>
            <Route path="/gift" element={<Gift />} />
            <Route path="/balance/top-up" element={<TopUpProbe />} />
          </Routes>
        </MemoryRouter>
      </PlatformProvider>
    </QueryClientProvider>,
  );
}

describe('подарок с баланса при нехватке денег', () => {
  it('кнопка «Пополнить» открывает пополнение недостающей суммы с возвратом на подарок', async () => {
    state.config = config(5_000, 40_000);
    await renderGift();

    const topUp = await screen.findByRole('button', { name: ru('balance.topUp') });
    fireEvent.click(topUp);

    const probe = await screen.findByTestId('top-up');
    expect(probe.textContent).toBe('/balance/top-up?amount=350&returnTo=%2Fgift');
  });

  it('недостающую сумму с копейками округляет вверх до рубля', async () => {
    state.config = config(5_050, 40_000);
    await renderGift();

    fireEvent.click(await screen.findByRole('button', { name: ru('balance.topUp') }));

    expect((await screen.findByTestId('top-up')).textContent).toContain('amount=350');
  });

  it('когда баланса хватает, кнопки «Пополнить» нет', async () => {
    state.config = config(40_000, 40_000);
    await renderGift();

    await screen.findByRole('button', { name: new RegExp(ru('gift.giftButton')) });
    expect(screen.queryByRole('button', { name: ru('balance.topUp') })).toBeNull();
  });
});
