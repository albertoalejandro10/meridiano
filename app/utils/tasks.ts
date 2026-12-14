import type { TaskPriority } from '~~/shared/schemas'

// Client-side shape of a task row returned by /api/v1/tasks.
export interface TaskView {
  id: string
  projectId: string
  categoryId: string | null
  longTaskId: string | null
  title: string
  notes: string | null
  priority: string
  month: string
  dueDate: string | null
  done: boolean
  completedAt: string | null
  carriedFromMonth: string | null
  createdAt: string
  updatedAt: string
}

// Client-side shape of a long task from /api/v1/long-tasks (linked counts are
// the derived progress over its monthly next actions).
export interface LongTaskView {
  id: string
  projectId: string
  categoryId: string | null
  title: string
  notes: string | null
  priority: string
  /** Loose 'yyyy-MM' horizon, never a deadline. */
  targetMonth: string | null
  done: boolean
  completedAt: string | null
  linkedCount: number
  linkedDoneCount: number
}

// Client-side shape of a task project from /api/v1/task-projects — the top
// level of the tasks page ("Work", "Life"), one above categories.
export interface TaskProjectView {
  id: string
  name: string
  icon: string | null
  color: string | null
}

// Client-side shape of a task category from /api/v1/task-categories.
export interface TaskCategoryView {
  id: string
  projectId: string
  name: string
  icon: string | null
  color: string | null
}

export interface TaskFilters {
  /** A project id — the tab bar has no "all" or "unassigned" to stand for. */
  project: string
  /** Already trimmed and debounced by the store. */
  search: string
  /** Empty = no priority filter (not "none match"). */
  priorities: string[]
  hideCompleted: boolean
}

// Filtering is client-side by design: /api/v1/tasks already returns the whole
// month, so area switching and typing stay instant and the `tasks:<month>` cache
// key never has to encode the filters. Structurally typed so the long-task list
// runs through the same predicate.
export function matchesTaskFilters(
  task: Pick<TaskView, 'projectId' | 'title' | 'notes' | 'priority' | 'done'>,
  f: TaskFilters,
): boolean {
  if (task.projectId !== f.project) return false
  if (f.hideCompleted && task.done) return false
  if (f.priorities.length && !f.priorities.includes(task.priority)) return false
  if (f.search) {
    const term = f.search.toLowerCase()
    if (!task.title.toLowerCase().includes(term) && !(task.notes ?? '').toLowerCase().includes(term)) return false
  }
  return true
}

interface TaskPriorityMeta {
  /** i18n key — render with t(labelKey) */
  labelKey: string
  /** UBadge color for the priority pill */
  color: 'error' | 'warning' | 'neutral'
  /** Sort rank within a group (lower = first) */
  rank: number
}

export const taskPriorityMeta: Record<TaskPriority, TaskPriorityMeta> = {
  HIGH: { labelKey: 'tasks.priorities.HIGH', color: 'error', rank: 0 },
  MEDIUM: { labelKey: 'tasks.priorities.MEDIUM', color: 'warning', rank: 1 },
  LOW: { labelKey: 'tasks.priorities.LOW', color: 'neutral', rank: 2 },
}

export function taskPriority(priority: string): TaskPriorityMeta {
  return taskPriorityMeta[priority as TaskPriority] ?? taskPriorityMeta.MEDIUM
}

/** Past its due day and still pending ('yyyy-MM-dd' string compare is safe). */
export function isTaskOverdue(task: Pick<TaskView, 'done' | 'dueDate'>): boolean {
  return !task.done && !!task.dueDate && task.dueDate < toISODate(today())
}

/**
 * Long-task variant: its horizon month has already passed and it's still
 * pending. Month-granular on purpose — a long task is never late *within* the
 * month it was aimed at ('yyyy-MM' string compare is safe).
 */
export function isLongTaskOverdue(task: Pick<LongTaskView, 'done' | 'targetMonth'>): boolean {
  return !task.done && !!task.targetMonth && task.targetMonth < toISODate(today()).slice(0, 7)
}
