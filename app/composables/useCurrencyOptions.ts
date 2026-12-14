import { cryptoCurrencies, fiatCurrencies } from '~~/shared/currencies'

/**
 * Grouped items for a currency `<USelect>` — fiat first, then crypto, each
 * under its own heading so a twelve-entry list stays scannable.
 *
 * Labels are the tickers alone: the fields these fill are half-width, and the
 * group heading already says which kind of thing you're picking. Built in a
 * computed so the headings track the locale — the tickers themselves are not
 * translated, and there are no per-code i18n keys (see shared/currencies.ts).
 *
 * Pair with `value-key="value"` — the items are objects, not plain strings.
 * The headings carry an inert `value` only so `value-key` typechecks against
 * the whole union; a `type: 'label'` item renders as a heading and is never
 * selectable.
 */
export function useCurrencyOptions() {
  const { t } = useI18n()

  return computed(() => [
    [
      { type: 'label' as const, label: t('currencies.groups.fiat'), value: '' },
      ...fiatCurrencies.map(code => ({ label: code, value: code })),
    ],
    [
      { type: 'label' as const, label: t('currencies.groups.crypto'), value: '' },
      ...cryptoCurrencies.map(code => ({ label: code, value: code })),
    ],
  ])
}
