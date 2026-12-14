<script setup lang="ts">
import { transferSchema } from '~~/shared/schemas'

const { formatMoney } = useLocaleFormat()

const transactionsStore = useTransactionsStore()
// `editing` doubles as the mode switch: set → edit that transfer, unset → create.
const { transferModalOpen: open, transferPrefill: prefill, editingTransfer: editing } = storeToRefs(transactionsStore)
const { createTransfer, updateTransfer } = transactionsStore
const isEdit = computed(() => !!editing.value)

const { accounts } = storeToRefs(useAccountsStore())
const { data: routes } = useTransferRoutes()
const { data: feeDefaults } = useFeeDefaults()

const state = reactive({
  fromAccountId: '',
  toAccountId: '',
  amount: 0,
  receivedAmount: 0,
  internalFee: 0,
  externalFee: 0,
  date: toISODate(new Date()),
  description: '',
})

// Active accounts, plus an edited transfer's own accounts even when archived —
// selling an asset archives its source, and the sale must stay editable. The
// server applies the same rule: an archived account can stay, never be added.
const selectableAccounts = computed(() => accounts.value.filter(a =>
  !a.archived || a.id === editing.value?.fromAccountId || a.id === editing.value?.toAccountId,
))
const fromCurrency = computed(() => selectableAccounts.value.find(a => a.id === state.fromAccountId)?.currency)
const toCurrency = computed(() => selectableAccounts.value.find(a => a.id === state.toAccountId)?.currency)
// Cross-currency transfers (e.g. selling dollars for VES on Binance P2P) ask
// for the exact amount received on the destination; the FX rate stays implicit.
// Stablecoin accounts are plain USD now, so moving money off an exchange into a
// dollar account is same-currency and never reaches this branch.
const crossCurrency = computed(() => !!fromCurrency.value && !!toCurrency.value && fromCurrency.value !== toCurrency.value)

const fromItems = computed(() =>
  selectableAccounts.value.map(a => ({ label: `${a.name} (${a.currency})`, value: a.id })),
)
const toItems = computed(() =>
  selectableAccounts.value
    .filter(a => a.id !== state.fromAccountId)
    .map(a => ({ label: `${a.name} (${a.currency})`, value: a.id })),
)

const { saving, submit } = useModalForm(open, () => {
  const transfer = editing.value
  if (transfer) {
    state.fromAccountId = transfer.fromAccountId
    state.toAccountId = transfer.toAccountId
    state.amount = transfer.amount
    state.receivedAmount = transfer.receivedAmount ?? 0
    state.internalFee = transfer.internalFee ?? 0
    state.externalFee = transfer.externalFee ?? 0
    state.date = transfer.date
    state.description = transfer.description ?? ''
    return
  }
  const to = prefill.value?.toAccountId ?? ''
  // Never default the source to a prefilled destination — the watch below
  // would clear the destination again.
  state.fromAccountId = prefill.value?.fromAccountId ?? selectableAccounts.value.find(a => a.id !== to)?.id ?? ''
  state.toAccountId = to
  state.amount = 0
  state.receivedAmount = 0
  state.internalFee = 0
  state.externalFee = 0
  state.date = toISODate(new Date())
  state.description = ''
})

watch(() => state.fromAccountId, () => {
  if (state.toAccountId === state.fromAccountId) state.toAccountId = ''
})
watch(crossCurrency, (v) => {
  if (!v) state.receivedAmount = 0
})

const accountName = (id: string) => accounts.value.find(a => a.id === id)?.name ?? ''

// Only routes whose accounts still exist on the client — the endpoint already
// drops archived ones, but the two lists can be a refresh apart. Repeating a
// route is a create-time shortcut, so an edit offers none.
const routeItems = computed(() => isEdit.value
  ? []
  : (routes.value ?? []).filter(r =>
      selectableAccounts.value.some(a => a.id === r.fromAccountId)
      && selectableAccounts.value.some(a => a.id === r.toAccountId),
    ),
)

// Repeating a route is an explicit "same as last time", so it fills everything
// it knows and leaves the amount — the one thing that genuinely changes.
function applyRoute(route: typeof routeItems.value[number]) {
  state.fromAccountId = route.fromAccountId
  state.toAccountId = route.toAccountId
  state.description = route.description ?? ''
  state.internalFee = route.internalFee ?? 0
  state.externalFee = route.externalFee ?? 0
}

// Picking accounts by hand gets a hint rather than a filled field: a silently
// wrong fee is worse than a blank one. Suggested only while the field is still
// untouched, and never when it already matches. An edit already carries the
// fees that were actually paid, so it gets no hints.
const internalHint = computed(() => {
  const last = feeDefaults.value?.[state.fromAccountId]?.internal
  return !isEdit.value && last && Number(state.internalFee) !== last ? last : null
})
const externalHint = computed(() => {
  const last = feeDefaults.value?.[state.toAccountId]?.external
  return !isEdit.value && last && Number(state.externalFee) !== last ? last : null
})

const internalFee = computed(() => Number(state.internalFee) || 0)
const externalFee = computed(() => Number(state.externalFee) || 0)
// What the destination leg is credited: the received amount when currencies
// differ, else the amount sent. Fees and previews net against this.
const destinationAmount = computed(() => crossCurrency.value ? Number(state.receivedAmount) || 0 : Number(state.amount) || 0)

// Oriented so the displayed number is ≥ 1 ("1 USD = Bs 164.50" either direction).
const impliedRate = computed(() => {
  const sent = Number(state.amount)
  const received = Number(state.receivedAmount)
  if (!crossCurrency.value || sent <= 0 || received <= 0) return null
  return received / sent >= 1
    ? { base: fromCurrency.value!, quote: toCurrency.value!, rate: received / sent }
    : { base: toCurrency.value!, quote: fromCurrency.value!, rate: sent / received }
})

// Binance P2P USDT/VES reference next to the implied rate, fetched lazily the
// first time the pair is USD↔VES. A down source degrades to null (line hidden).
//
// `getBinanceRate` (server/utils/rates.ts) queries the P2P book with
// asset: 'USDT', so this quote has always been the USDT/VES rate. Now that a
// Binance USDT account IS a USD account, the pair that triggers it is finally
// the pair it describes — before, it showed for real-dollar transfers and hid
// for the stablecoin ones it was actually quoting.
const isUsdVes = computed(() => crossCurrency.value
  && [fromCurrency.value, toCurrency.value].sort().join('/') === 'USD/VES')
const { data: rates, execute: fetchRates } = useFetch('/api/v1/rates/ves', {
  immediate: false,
  default: () => ({ bcv: null, binance: null }),
})
watch(isUsdVes, (v) => {
  if (v && !rates.value?.binance) fetchRates()
})

const onSubmit = () => submit(async () => {
  const input = {
    fromAccountId: state.fromAccountId,
    toAccountId: state.toAccountId,
    amount: Number(state.amount),
    receivedAmount: crossCurrency.value ? Number(state.receivedAmount) : null,
    internalFee: Number(state.internalFee) || null,
    externalFee: Number(state.externalFee) || null,
    date: new Date(state.date),
    description: state.description || null,
  }
  if (editing.value) await updateTransfer(editing.value.transferId, input)
  else await createTransfer(input)
})
</script>

<template>
  <UModal v-model:open="open" :title="isEdit ? $t('transfers.modal.editTitle') : $t('transfers.modal.title')">
    <template #body>
      <UForm :schema="transferSchema" :state="state" class="space-y-4" @submit="onSubmit">
        <div v-if="routeItems.length" class="space-y-2">
          <p class="text-xs font-medium text-muted">
            {{ $t('transfers.modal.repeatRoute') }}
          </p>
          <div class="flex flex-wrap gap-2">
            <UButton
              v-for="route in routeItems"
              :key="`${route.fromAccountId}:${route.toAccountId}`"
              color="neutral"
              variant="subtle"
              size="xs"
              icon="i-lucide-arrow-right"
              :label="`${accountName(route.fromAccountId)} → ${accountName(route.toAccountId)}`"
              @click="applyRoute(route)"
            />
          </div>
        </div>

        <div class="grid grid-cols-2 gap-4">
          <UFormField :label="$t('transfers.modal.from')" name="fromAccountId" required>
            <USelectMenu v-model="state.fromAccountId" :items="fromItems" value-key="value" class="w-full" :placeholder="$t('transfers.modal.source')" />
          </UFormField>
          <UFormField :label="$t('transfers.modal.to')" name="toAccountId" required>
            <USelectMenu v-model="state.toAccountId" :items="toItems" value-key="value" class="w-full" :placeholder="$t('transfers.modal.destination')" />
          </UFormField>
        </div>

        <div class="grid grid-cols-2 gap-4">
          <UFormField :label="$t('common.amount')" name="amount" required>
            <UInput v-model.number="state.amount" type="number" :step="amountStep(fromCurrency)" min="0" placeholder="0.00" class="w-full" />
          </UFormField>
          <UFormField :label="$t('common.date')" name="date">
            <UInput v-model="state.date" type="date" class="w-full" />
          </UFormField>
        </div>

        <template v-if="crossCurrency">
          <UFormField :label="$t('transfers.modal.receivedAmount', { currency: toCurrency })" name="receivedAmount" required>
            <UInput v-model.number="state.receivedAmount" type="number" :step="amountStep(toCurrency)" min="0" placeholder="0.00" class="w-full" />
          </UFormField>
          <p v-if="impliedRate" class="text-xs text-muted">
            {{ $t('transfers.modal.impliedRate', { base: impliedRate.base, rate: formatMoney(impliedRate.rate, impliedRate.quote) }) }}
            <span v-if="isUsdVes && rates?.binance"> · {{ $t('transfers.modal.binanceReference', { rate: formatMoney(rates.binance.rate, 'VES') }) }}</span>
          </p>
        </template>

        <div class="grid grid-cols-2 gap-4">
          <UFormField :label="$t('common.internalFee')" name="internalFee" :hint="$t('common.optional')">
            <FeeInput v-model="state.internalFee" :base-amount="state.amount" :currency="fromCurrency" />
            <UButton
              v-if="internalHint && fromCurrency"
              color="neutral"
              variant="link"
              size="xs"
              class="mt-1 p-0"
              :label="$t('common.lastFee', { amount: formatMoney(internalHint, fromCurrency) })"
              @click="state.internalFee = internalHint"
            />
          </UFormField>
          <UFormField :label="$t('common.externalFee')" name="externalFee" :hint="$t('common.optional')">
            <FeeInput v-model="state.externalFee" :base-amount="destinationAmount" :currency="toCurrency ?? fromCurrency" />
            <UButton
              v-if="externalHint && toCurrency"
              color="neutral"
              variant="link"
              size="xs"
              class="mt-1 p-0"
              :label="$t('common.lastFee', { amount: formatMoney(externalHint, toCurrency) })"
              @click="state.externalFee = externalHint"
            />
          </UFormField>
        </div>

        <UFormField :label="$t('common.description')" name="description">
          <UInput v-model="state.description" :placeholder="$t('common.optionalNote')" class="w-full" />
        </UFormField>

        <p v-if="internalFee > 0 && fromCurrency" class="text-xs text-muted">
          {{ $t('transfers.modal.sourcePaysTotal', {
            total: formatMoney(state.amount + internalFee, fromCurrency),
            fee: formatMoney(internalFee, fromCurrency),
          }) }}
        </p>
        <p v-if="externalFee > 0 && destinationAmount > externalFee && (toCurrency || fromCurrency)" class="text-xs text-muted">
          {{ $t('transfers.modal.netAfterFee', {
            net: formatMoney(destinationAmount - externalFee, toCurrency ?? fromCurrency!),
            fee: formatMoney(externalFee, toCurrency ?? fromCurrency!),
          }) }}
        </p>
        <p v-if="!toItems.length" class="text-xs text-muted">
          {{ $t('transfers.modal.noDestination') }}
        </p>

        <ModalActions
          :submit-label="isEdit ? $t('common.save') : $t('transfers.modal.submit')"
          :saving="saving"
          :disabled="!toItems.length || (crossCurrency && !(Number(state.receivedAmount) > 0))"
          @cancel="open = false"
        />
      </UForm>
    </template>
  </UModal>
</template>
