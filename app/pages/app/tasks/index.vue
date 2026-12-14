<script setup lang="ts">
import { taskPriorities } from '~~/shared/schemas'

definePageMeta({ layout: 'dashboard' })

const { t } = useI18n()
const { formatMonth } = useLocaleFormat()

useSeoMeta({ title: () => t('tasks.title') })

const tasksStore = useTasksStore()
const { viewMonth, isCurrentMonth, activeProject, filters, hasFilters, searchInput, hideCompleted } = storeToRefs(tasksStore)

const { data } = useTasks(viewMonth)
const { data: projects } = useTaskProjects()
const { data: categories } = useTaskCategories()
const { data: longTasks } = useLongTasks()

// Everything on this page hangs off a project, so with none there is nothing to
// show and nothing worth offering except making the first one.
const hasProjects = computed(() => (projects.value ?? []).length > 0)

// Two stages, because the empty states need to tell them apart: what the active
// project holds, then what survives the search/priority/done filters on top.
const projectTasks = computed(() => data.value.tasks.filter(task => task.projectId === activeProject.value))
const visibleTasks = computed(() => data.value.tasks.filter(task => matchesTaskFilters(task, filters.value)))

// Tab badges count what's still *pending* — a finished project shouldn't keep
// advertising a number.
const pendingInProject = (projectId: string) =>
  data.value.tasks.filter(task => !task.done && task.projectId === projectId).length || undefined

// One tab per project, nothing else: every task belongs to exactly one, so
// there is no "All" or "Unassigned" for anything to hide behind.
const projectItems = computed(() =>
  (projects.value ?? []).map(project => ({
    value: project.id,
    label: project.name,
    icon: project.icon ?? 'i-lucide-folder',
    badge: pendingInProject(project.id),
  })),
)

const doneCount = computed(() => visibleTasks.value.filter(task => task.done).length)
const totalCount = computed(() => visibleTasks.value.length)
const pct = computed(() => percentOf(doneCount.value, totalCount.value))

// Scoped to the active project like everything else on the page: carrying a
// work task into a life month is never what the banner is offering.
const previousPending = computed(() =>
  data.value.previousPending.filter(task => task.projectId === activeProject.value),
)

// Pending tasks sort by priority then due day, with done tasks sunk to the
// bottom. Pure client-side so a checkbox toggle re-sorts instantly.
const sortTasks = (tasks: TaskView[]) =>
  [...tasks].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1
    const rank = taskPriority(a.priority).rank - taskPriority(b.priority).rank
    if (rank !== 0) return rank
    return (a.dueDate ?? '9999') < (b.dueDate ?? '9999') ? -1 : 1
  })

const tasksByCategory = computed(() => {
  const byCategory = new Map<string | null, TaskView[]>()
  for (const task of visibleTasks.value) {
    const key = task.categoryId
    const list = byCategory.get(key) ?? []
    list.push(task)
    byCategory.set(key, list)
  }
  return byCategory
})

// A task with no category isn't a topic — it's just a task. It renders flat at
// the root of the list, above the groups, rather than behind an "Uncategorized"
// collapsible you'd have to open.
const rootTasks = computed(() => sortTasks(tasksByCategory.value.get(null) ?? []))

// Category groups in name order (the categories fetch is already sorted), and
// only this project's — a topic from another one can't hold a task shown here.
const groups = computed(() =>
  (categories.value ?? [])
    .filter(category => category.projectId === activeProject.value && tasksByCategory.value.has(category.id))
    .map(category => ({ category, tasks: sortTasks(tasksByCategory.value.get(category.id)!) })),
)

// Long-term commitments: not month-scoped, so the list ignores month
// navigation — but it does follow the project and the filters, so switching to
// "Work" scopes the whole page. Pending first (priority, then horizon month).
const sortedLongTasks = computed(() =>
  (longTasks.value ?? []).filter(longTask => matchesTaskFilters(longTask, filters.value)).sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1
    const rank = taskPriority(a.priority).rank - taskPriority(b.priority).rank
    if (rank !== 0) return rank
    return (a.targetMonth ?? '9999') < (b.targetMonth ?? '9999') ? -1 : 1
  }),
)

const categoryById = computed(() =>
  new Map((categories.value ?? []).map(category => [category.id, category])),
)

const priorityItems = computed(() =>
  taskPriorities.map(priority => ({ value: priority as string, ...taskPriorityMeta[priority] })),
)

const breadcrumbItems = useBreadcrumbs([
  { labelKey: 'tasks.title', icon: 'i-lucide-list-todo', to: '/app/tasks' },
])
</script>

<template>
  <UDashboardPanel id="tasks">
    <template #body>
      <UBreadcrumb :items="breadcrumbItems" class="mb-4" />

      <div class="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 class="text-xl font-semibold">
            {{ $t('tasks.title') }}
          </h1>
          <p class="text-sm text-muted">
            {{ $t('tasks.subtitle') }}
          </p>
        </div>
        <div class="flex gap-2">
          <UButton
            :label="$t('tasks.projects.manageButton')"
            icon="i-lucide-layout-grid"
            color="neutral"
            variant="ghost"
            @click="tasksStore.projectsOpen = true"
          />
          <UButton
            v-if="hasProjects"
            :label="$t('tasks.categories.manageButton')"
            icon="i-lucide-tags"
            color="neutral"
            variant="ghost"
            @click="tasksStore.categoriesOpen = true"
          />
          <UButton v-if="hasProjects" :label="$t('tasks.new')" icon="i-lucide-plus" @click="tasksStore.openCreate()" />
        </div>
      </div>

      <!-- Nothing exists outside a project, so this is the whole page until the
           first one is made — offering a task form here could only fail. -->
      <div v-if="!hasProjects" class="flex flex-col items-center gap-4 py-16 text-center">
        <UIcon name="i-lucide-layout-grid" class="size-10 text-muted" />
        <div class="space-y-1">
          <p class="font-medium">
            {{ $t('tasks.projects.firstRun.title') }}
          </p>
          <p class="max-w-sm text-sm text-muted">
            {{ $t('tasks.projects.firstRun.description') }}
          </p>
        </div>
        <UButton :label="$t('tasks.projects.new')" icon="i-lucide-plus" @click="tasksStore.projectsOpen = true" />
      </div>

      <template v-else>
        <!-- project tabs: the top-level partition, and the only one there is —
             no "All", no "Unassigned". -->
        <UTabs
          v-model="activeProject"
          :items="projectItems"
          size="sm"
          class="mb-4"
          :ui="{ root: 'gap-0', list: 'overflow-x-auto' }"
        />

        <!-- month navigator -->
        <div class="mb-6 flex items-center gap-2">
          <UButton
            icon="i-lucide-chevron-left"
            color="neutral"
            variant="ghost"
            :aria-label="$t('tasks.prevMonth')"
            @click="tasksStore.prevMonth()"
          />
          <span class="min-w-28 text-center font-medium capitalize">{{ formatMonth(viewMonth) }}</span>
          <UButton
            icon="i-lucide-chevron-right"
            color="neutral"
            variant="ghost"
            :aria-label="$t('tasks.nextMonth')"
            @click="tasksStore.nextMonth()"
          />
          <UButton
            v-if="!isCurrentMonth"
            :label="$t('tasks.currentMonth')"
            color="neutral"
            variant="soft"
            size="sm"
            @click="tasksStore.goToCurrentMonth()"
          />
        </div>

        <!-- filters: pure client-side, so they never refetch. Hidden on an empty
             month, where there'd be nothing to narrow down. -->
        <div v-if="data.tasks.length" class="mb-6 flex flex-wrap items-center gap-2">
          <UInput
            v-model="searchInput"
            icon="i-lucide-search"
            :placeholder="$t('tasks.filters.searchPlaceholder')"
            size="sm"
            class="w-full sm:w-56"
          />
          <div class="flex items-center gap-1.5">
            <UButton
              v-for="item in priorityItems"
              :key="item.value"
              :label="$t(item.labelKey)"
              :color="tasksStore.activePriorities.includes(item.value) ? item.color : 'neutral'"
              :variant="tasksStore.activePriorities.includes(item.value) ? 'solid' : 'subtle'"
              size="xs"
              @click="tasksStore.togglePriority(item.value)"
            />
          </div>
          <USwitch v-model="hideCompleted" :label="$t('tasks.filters.hideCompleted')" size="sm" />
          <UButton
            v-if="hasFilters"
            :label="$t('tasks.filters.clear')"
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="tasksStore.clearFilters()"
          />
        </div>

        <!-- carry-over banner: only ever prompts on the current month.
             shrink-0 because the panel body is a fixed-height flex column and
             UAlert's root is overflow-hidden — that zeroes its automatic
             minimum size, so on a scrolling month it absorbs the whole overflow
             and gets crushed, clipping the action away. -->
        <UAlert
          v-if="isCurrentMonth && previousPending.length"
          icon="i-lucide-history"
          color="primary"
          variant="subtle"
          :title="$t('tasks.carryOver.banner', { count: previousPending.length }, previousPending.length)"
          :actions="[{ label: $t('tasks.carryOver.bannerAction'), onClick: () => { tasksStore.carryOverOpen = true } }]"
          class="mb-6 shrink-0"
        />

        <!-- month progress -->
        <UPageCard v-if="totalCount" variant="subtle" class="mb-6">
          <div class="space-y-2">
            <div class="flex items-baseline justify-between">
              <span class="text-sm text-muted">{{ $t('tasks.progress', { done: doneCount, total: totalCount }) }}</span>
              <span class="text-xs font-medium tabular-nums">{{ pct }}%</span>
            </div>
            <UProgress :model-value="pct" />
          </div>
        </UPageCard>

        <div v-if="totalCount" class="space-y-4">
          <div v-if="rootTasks.length" class="space-y-0.5">
            <TaskItem v-for="task in rootTasks" :key="task.id" :task="task" />
          </div>

          <TaskGroup
            v-for="group in groups"
            :key="group.category.id"
            :category="group.category"
            :tasks="group.tasks"
          />
        </div>

        <!-- filtered everything away: offer the way back, not "create a task" -->
        <div v-else-if="projectTasks.length" class="flex flex-col items-center gap-4 py-16 text-center">
          <UIcon name="i-lucide-search-x" class="size-10 text-muted" />
          <p class="text-muted">
            {{ $t('tasks.filters.noMatches') }}
          </p>
          <UButton :label="$t('tasks.filters.clear')" color="neutral" variant="soft" @click="tasksStore.clearFilters()" />
        </div>

        <div v-else class="flex flex-col items-center gap-4 py-16 text-center">
          <UIcon name="i-lucide-list-todo" class="size-10 text-muted" />
          <p class="text-muted">
            {{ $t('tasks.empty') }}
          </p>
          <UButton :label="$t('tasks.new')" icon="i-lucide-plus" @click="tasksStore.openCreate()" />
        </div>

        <!-- long-term tasks: commitments that outlive a month; unaffected by month navigation -->
        <div class="mt-10 border-t border-default pt-6">
          <div class="mb-4 flex items-start justify-between gap-4">
            <div>
              <h2 class="font-semibold">
                {{ $t('tasks.long.title') }}
              </h2>
              <p class="text-sm text-muted">
                {{ $t('tasks.long.subtitle') }}
              </p>
            </div>
            <UButton
              :label="$t('tasks.long.new')"
              icon="i-lucide-plus"
              color="neutral"
              variant="soft"
              @click="tasksStore.openCreateLongTask()"
            />
          </div>

          <div v-if="sortedLongTasks.length" class="space-y-0.5">
            <TaskLongItem
              v-for="longTask in sortedLongTasks"
              :key="longTask.id"
              :long-task="longTask"
              :category="longTask.categoryId ? categoryById.get(longTask.categoryId) ?? null : null"
            />
          </div>
          <p v-else class="py-6 text-center text-sm text-muted">
            {{ $t('tasks.long.empty') }}
          </p>
        </div>

        <!-- mounted here (not the layout): it needs this page's previousPending data -->
        <TaskCarryOverModal :pending="previousPending" />
      </template>
    </template>
  </UDashboardPanel>
</template>
