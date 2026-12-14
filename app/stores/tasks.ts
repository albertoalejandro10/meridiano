import { format } from 'date-fns'
import { refDebounced } from '@vueuse/core'
import type { LongTaskInput, TaskProjectInput, TaskCategoryInput, TaskInput } from '~~/shared/schemas'

// Monthly tasks: month navigation, the active project, the list filters, all
// mutations and modal state. The month lives here (not on the page) because the
// layout-mounted modals need it — TaskModal defaults new tasks into it,
// TaskCarryOverModal targets it. The project is here for the same reason:
// TaskModal files a new task into whichever project the page is showing.
export const useTasksStore = defineStore('tasks', () => {
  const currentMonth = () => format(new Date(), 'yyyy-MM')

  const viewMonth = ref(currentMonth())
  const isCurrentMonth = computed(() => viewMonth.value === currentMonth())

  // --- Active project + list filters (all applied client-side, see app/utils/tasks.ts) ---
  // A cookie, not localStorage: the page is server-rendered, so the tab bar has
  // to know the choice before hydration or it paints the wrong tab and then
  // jumps. Same precedent as the i18n_locale cookie.
  const activeProjectCookie = useCookie<string>('tasks_project', {
    default: () => '',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
  })
  // Guarded accessor: the stored id may name a project that has since been
  // deleted, which would otherwise leave the page stuck on an empty tab. The
  // project list is read straight from the fetch cache rather than pushed in by
  // the page — SSR renders once with no watcher flush, so anything watcher-fed
  // is still empty at render time and the guard would reject every valid cookie.
  // Every task lives in a project, so there is no pseudo-tab to fall back to:
  // the first project is the fallback, and '' means the user has none yet.
  const { data: knownProjects } = useNuxtData<TaskProjectView[]>('task-projects')
  const activeProject = computed({
    get: () => {
      const value = activeProjectCookie.value
      // Before the list resolves, trust the cookie: rejecting it here is what
      // would paint the first tab and then jump.
      if (!knownProjects.value) return value
      return knownProjects.value.some(project => project.id === value)
        ? value
        : (knownProjects.value[0]?.id ?? '')
    },
    set: (value: string) => { activeProjectCookie.value = value },
  })

  const searchInput = ref('')
  // Client-side filtering is cheap, but debouncing still keeps a long month from
  // re-sorting on every keystroke.
  const search = refDebounced(searchInput, 200)
  const activePriorities = ref<string[]>([])
  const hideCompleted = ref(false)

  const filters = computed<TaskFilters>(() => ({
    project: activeProject.value,
    search: search.value.trim().toLowerCase(),
    priorities: activePriorities.value,
    hideCompleted: hideCompleted.value,
  }))

  /** Clicking the active priority clears it — the chips are a toggle, like notes' tags. */
  function togglePriority(priority: string) {
    activePriorities.value = activePriorities.value.includes(priority)
      ? activePriorities.value.filter(p => p !== priority)
      : [...activePriorities.value, priority]
  }

  // The project is deliberately *not* cleared: it's a workspace, not a filter.
  const hasFilters = computed(() =>
    !!searchInput.value || activePriorities.value.length > 0 || hideCompleted.value,
  )

  function clearFilters() {
    searchInput.value = ''
    activePriorities.value = []
    hideCompleted.value = false
  }

  function shiftMonth(delta: number) {
    viewMonth.value = shiftMonthStr(viewMonth.value, delta)
  }
  const prevMonth = () => shiftMonth(-1)
  const nextMonth = () => shiftMonth(1)
  const goToCurrentMonth = () => { viewMonth.value = currentMonth() }

  const toast = useToast()
  const { confirm } = useConfirm()
  const { run } = useMutations()
  // Stores can't use useI18n() (no component instance) — $i18n is the safe
  // accessor. Translate inside action bodies (event time), never at setup,
  // so a locale switch never leaves stale-language toasts.
  const { $i18n } = useNuxtApp()

  const monthKey = () => `tasks:${viewMonth.value}`

  // Tasks are leaf data (nothing financial derives from them), so mutations
  // refresh only the affected keys — never the bare refreshNuxtData(). The
  // 'long-tasks' key rides along because monthly done-states feed the derived
  // progress of linked long tasks (no-op when that list isn't loaded).
  const monthKeys = () => [monthKey(), 'long-tasks']

  // Create/update rethrow so the calling modal can stay open on failure.
  const createTask = (input: TaskInput) => run({
    action: () => $fetch('/api/v1/tasks', { method: 'POST', body: input }),
    refresh: [`tasks:${input.month}`, 'long-tasks'],
    success: 'tasks.toasts.created',
    failure: 'create',
    rethrow: true,
  })

  const updateTask = (id: string, input: Partial<TaskInput>) => run({
    action: () => $fetch(`/api/v1/tasks/${id}`, { method: 'PATCH', body: input }),
    refresh: monthKeys(),
    success: 'tasks.toasts.updated',
    failure: 'update',
    rethrow: true,
  })

  // Checking off happens many times per visit — successes stay silent (a toast
  // per tick is noise), errors still surface.
  const toggleDone = (task: TaskView) => run({
    action: () => $fetch(`/api/v1/tasks/${task.id}`, { method: 'PATCH', body: { done: !task.done } }),
    refresh: monthKeys(),
    failure: 'update',
  })

  async function deleteTask(id: string): Promise<boolean> {
    const result = await run({
      action: () => $fetch(`/api/v1/tasks/${id}`, { method: 'DELETE' }),
      refresh: monthKeys(),
      success: 'tasks.toasts.deleted',
      failure: 'delete',
    })
    return result !== undefined
  }

  async function confirmDelete(task: { id: string, title: string }): Promise<boolean> {
    const confirmed = await confirm({
      title: $i18n.t('tasks.confirmDelete.title'),
      message: $i18n.t('tasks.confirmDelete.message', { title: task.title }),
    })
    return confirmed ? await deleteTask(task.id) : false
  }

  // Reschedule one task to an adjacent month from its row menu (the carry-over
  // modal only does bulk moves from earlier months into the viewed one, and
  // never forward). The old due day may not exist in the target month, so the
  // due date is cleared — same rule as carry-over. Both month keys refresh;
  // the target one is a no-op when that month isn't loaded.
  async function moveToMonth(task: TaskView, delta: number) {
    const toMonth = shiftMonthStr(task.month, delta)
    await run({
      action: () => $fetch(`/api/v1/tasks/${task.id}`, { method: 'PATCH', body: { month: toMonth, dueDate: null } }),
      refresh: [`tasks:${task.month}`, `tasks:${toMonth}`, 'long-tasks'],
      success: delta > 0 ? 'tasks.toasts.movedNext' : 'tasks.toasts.movedPrev',
      failure: 'update',
    })
  }

  // Move selected pending tasks from earlier months into the viewed month.
  // Source-month keys refresh only if cached (no-op otherwise), so a stale
  // prior-month view can't resurrect moved tasks. The count in the toast comes
  // from the response, so this one reports success itself.
  async function carryOver(ids: string[], sourceMonths: string[]) {
    const moved = await run({
      action: () => $fetch('/api/v1/tasks/carry-over', {
        method: 'POST',
        body: { ids, toMonth: viewMonth.value },
      }),
      refresh: [monthKey(), ...sourceMonths.map(m => `tasks:${m}`)],
      failure: 'update',
    })
    if (!moved) return

    toast.add({ title: $i18n.t('tasks.carryOver.toast', { count: moved.length }, moved.length), color: 'success' })
    carryOverOpen.value = false
  }

  // --- Converting between the two kinds ---
  // A conversion moves the row between the `tasks` and `long_tasks` tables, so
  // the id changes and there's no undo. Both lists refresh; confirmation is
  // asked for only when something is actually lost (a link, or several).

  async function convertToLongTask(task: TaskView): Promise<boolean> {
    if (task.longTaskId) {
      const confirmed = await confirm({
        title: $i18n.t('tasks.convert.confirmToLong.title'),
        message: $i18n.t('tasks.convert.confirmToLong.message', { title: task.title }),
      })
      if (!confirmed) return false
    }

    const result = await run({
      action: () => $fetch(`/api/v1/tasks/${task.id}/convert`, { method: 'POST' }),
      refresh: [`tasks:${task.month}`, 'long-tasks'],
      success: 'tasks.convert.toasts.toLong',
      failure: 'update',
    })
    return result !== undefined
  }

  async function convertToTask(longTask: LongTaskView): Promise<boolean> {
    // Its next actions survive as ordinary tasks, but they lose the parent —
    // worth asking about when there are any.
    if (longTask.linkedCount) {
      const confirmed = await confirm({
        title: $i18n.t('tasks.convert.confirmToMonthly.title'),
        message: $i18n.t('tasks.convert.confirmToMonthly.message', { count: longTask.linkedCount }, longTask.linkedCount),
      })
      if (!confirmed) return false
    }

    // Lands in the viewed month — the menu label names it, so the toast doesn't
    // have to (same convention as moveToMonth and carryOver).
    const result = await run({
      action: () => $fetch(`/api/v1/long-tasks/${longTask.id}/convert`, {
        method: 'POST',
        body: { month: viewMonth.value },
      }),
      refresh: monthKeys(),
      success: 'tasks.convert.toasts.toMonthly',
      failure: 'update',
    })
    return result !== undefined
  }

  // --- Long-task mutations (GTD projects that outlive a month) ---
  const createLongTask = (input: LongTaskInput) => run({
    action: () => $fetch('/api/v1/long-tasks', { method: 'POST', body: input }),
    refresh: ['long-tasks'],
    success: 'tasks.long.toasts.created',
    failure: 'create',
    rethrow: true,
  })

  const updateLongTask = (id: string, input: Partial<LongTaskInput>) => run({
    action: () => $fetch(`/api/v1/long-tasks/${id}`, { method: 'PATCH', body: input }),
    refresh: ['long-tasks'],
    success: 'tasks.long.toasts.updated',
    failure: 'update',
    rethrow: true,
  })

  const toggleLongTaskDone = (longTask: LongTaskView) => run({
    action: () => $fetch(`/api/v1/long-tasks/${longTask.id}`, { method: 'PATCH', body: { done: !longTask.done } }),
    refresh: ['long-tasks'],
    failure: 'update',
  })

  async function confirmDeleteLongTask(longTask: { id: string, title: string }): Promise<boolean> {
    const confirmed = await confirm({
      title: $i18n.t('tasks.long.confirmDelete.title'),
      message: $i18n.t('tasks.long.confirmDelete.message', { title: longTask.title }),
    })
    if (!confirmed) return false

    const result = await run({
      action: () => $fetch(`/api/v1/long-tasks/${longTask.id}`, { method: 'DELETE' }),
      // Deleting unlinks its monthly tasks, so the month view refreshes too.
      refresh: ['long-tasks', monthKey()],
      success: 'tasks.long.toasts.deleted',
      failure: 'delete',
    })
    return result !== undefined
  }

  // --- Project mutations (the top-level partition) ---
  // Deleting a project moves its categories, tasks and long tasks into another
  // one; reassigning a category moves its tasks between projects server-side.
  // Either way all four lists can change, so they share one refresh set.
  const projectKeys = () => ['task-projects', 'task-categories', monthKey(), 'long-tasks']

  const createProject = (input: TaskProjectInput) => run({
    action: () => $fetch('/api/v1/task-projects', { method: 'POST', body: input }),
    refresh: projectKeys(),
    success: 'tasks.projects.toasts.created',
    failure: 'create',
    rethrow: true,
  })

  const updateProject = (id: string, input: Partial<TaskProjectInput>) => run({
    action: () => $fetch(`/api/v1/task-projects/${id}`, { method: 'PATCH', body: input }),
    refresh: projectKeys(),
    success: 'tasks.projects.toasts.updated',
    failure: 'update',
    rethrow: true,
  })

  /**
   * Delete a project, first moving whatever it holds into `moveTo` — the server
   * rejects a non-empty project without one. The caller (ProjectModal) collects
   * the destination, which is why this doesn't confirm for itself: an empty
   * project needs no dialog, and a full one needs more than a yes/no.
   */
  async function deleteProject(id: string, moveTo?: string): Promise<boolean> {
    const result = await run({
      action: () => $fetch(`/api/v1/task-projects/${id}`, { method: 'DELETE', query: moveTo ? { moveTo } : undefined }),
      refresh: projectKeys(),
      success: 'tasks.projects.toasts.deleted',
      failure: 'delete',
    })
    // Follow the contents rather than sit on a tab that no longer exists; the
    // guarded accessor would fall back to the first project on its own, but
    // landing where the work went is the less surprising jump.
    if (result !== undefined && activeProject.value === id) activeProject.value = moveTo ?? ''
    return result !== undefined
  }

  // --- Category mutations (same section, same surface) ---
  // A deleted category nulls categoryId on its tasks and long tasks, and moving
  // one to another project moves its tasks with it, so all four lists refresh.
  const categoryKeys = projectKeys

  const createCategory = (input: TaskCategoryInput) => run({
    action: () => $fetch('/api/v1/task-categories', { method: 'POST', body: input }),
    refresh: categoryKeys(),
    success: 'tasks.categories.toasts.created',
    failure: 'create',
    rethrow: true,
  })

  const updateCategory = (id: string, input: Partial<TaskCategoryInput>) => run({
    action: () => $fetch(`/api/v1/task-categories/${id}`, { method: 'PATCH', body: input }),
    refresh: categoryKeys(),
    success: 'tasks.categories.toasts.updated',
    failure: 'update',
    rethrow: true,
  })

  async function confirmDeleteCategory(category: { id: string, name: string }): Promise<boolean> {
    const confirmed = await confirm({
      title: $i18n.t('tasks.categories.confirmDelete.title'),
      message: $i18n.t('tasks.categories.confirmDelete.message', { name: category.name }),
    })
    if (!confirmed) return false

    const result = await run({
      action: () => $fetch(`/api/v1/task-categories/${category.id}`, { method: 'DELETE' }),
      refresh: categoryKeys(),
      success: 'tasks.categories.toasts.deleted',
      failure: 'delete',
    })
    return result !== undefined
  }

  // --- Modal state (modals are mounted once in the dashboard layout) ---
  const { modalOpen, editing, openCreate, openEdit } = useEditorModal<TaskView>()

  const {
    modalOpen: longTaskModalOpen,
    editing: editingLongTask,
    openCreate: openCreateLongTask,
    openEdit: openEditLongTask,
  } = useEditorModal<LongTaskView>()

  const carryOverOpen = ref(false)
  const categoriesOpen = ref(false)
  const projectsOpen = ref(false)

  return {
    viewMonth,
    isCurrentMonth,
    prevMonth,
    nextMonth,
    goToCurrentMonth,
    activeProject,
    searchInput,
    activePriorities,
    hideCompleted,
    filters,
    hasFilters,
    togglePriority,
    clearFilters,
    createProject,
    updateProject,
    deleteProject,
    createTask,
    updateTask,
    toggleDone,
    deleteTask,
    confirmDelete,
    moveToMonth,
    carryOver,
    convertToLongTask,
    convertToTask,
    createLongTask,
    updateLongTask,
    toggleLongTaskDone,
    confirmDeleteLongTask,
    createCategory,
    updateCategory,
    confirmDeleteCategory,
    modalOpen,
    editing,
    openCreate,
    openEdit,
    longTaskModalOpen,
    editingLongTask,
    openCreateLongTask,
    openEditLongTask,
    carryOverOpen,
    categoriesOpen,
    projectsOpen,
  }
})
