<script setup lang="ts">
import { endOfMonth } from 'date-fns'
import { taskSchema, taskPriorities, type TaskInput } from '~~/shared/schemas'

const { t } = useI18n()

const tasksStore = useTasksStore()
// `editing` doubles as the mode switch: set → edit that task, unset → create.
const { modalOpen: open, editing: task, viewMonth, activeProject } = storeToRefs(tasksStore)
const { createTask, updateTask } = tasksStore

const { data: projects } = useTaskProjects()
const { data: categories } = useTaskCategories()
const { data: longTasks } = useLongTasks()

const state = reactive({
  title: '',
  notes: '',
  priority: 'MEDIUM' as TaskInput['priority'],
  projectId: '',
  categoryId: null as string | null,
  longTaskId: null as string | null,
  month: viewMonth.value,
  dueDate: undefined as string | undefined,
  done: false,
})

const priorityItems = computed(() =>
  taskPriorities.map(p => ({ label: t(taskPriorityMeta[p].labelKey), value: p })),
)

const categoryById = computed(() => new Map((categories.value ?? []).map(c => [c.id, c])))

const projectItems = computed(() =>
  (projects.value ?? []).map(p => ({ label: p.name, value: p.id, icon: p.icon ?? undefined })),
)

// Scoped to the chosen project, and complete: every category lives in exactly
// one project, so this list can't come up empty the way it did when a category
// could belong to none. Uncategorized stays on offer — it files the task at the
// root of the project rather than under a topic.
const categoryItems = computed(() => [
  { label: t('tasks.modal.noCategory'), value: null as string | null },
  ...(categories.value ?? [])
    .filter(c => c.projectId === state.projectId)
    .map(c => ({ label: c.name, value: c.id as string | null, icon: c.icon ?? undefined })),
])

// Changing the project drops a category that belongs to another one — the
// server would otherwise file the task straight back under the category's
// project (resolveTaskProject), undoing the move.
watch(() => state.projectId, (projectId) => {
  const category = state.categoryId ? categoryById.value.get(state.categoryId) : undefined
  if (category && category.projectId !== projectId) state.categoryId = null
})

// Link targets: pending long tasks, plus the currently linked one even when
// it's already done (so editing an old task doesn't silently drop the link).
const longTaskItems = computed(() => [
  { label: t('tasks.modal.noLongTask'), value: null },
  ...(longTasks.value ?? [])
    .filter(lt => !lt.done || lt.id === state.longTaskId)
    .map(lt => ({ label: lt.title, value: lt.id })),
])

// The due day must fall inside the task's month.
const dueMin = computed(() => `${state.month}-01`)
const dueMax = computed(() => toISODate(endOfMonth(parseDate(`${state.month}-01`))))

const { saving, submit } = useModalForm(open, () => {
  state.title = task.value?.title ?? ''
  state.notes = task.value?.notes ?? ''
  state.priority = (task.value?.priority as TaskInput['priority']) ?? 'MEDIUM'
  // New tasks land in the project you're looking at — the page hides the New
  // button until there is one, so the fallback is only for a stale tab.
  state.projectId = task.value?.projectId ?? activeProject.value ?? (projects.value?.[0]?.id ?? '')
  state.categoryId = task.value?.categoryId ?? null
  state.longTaskId = task.value?.longTaskId ?? null
  state.month = task.value?.month ?? viewMonth.value
  state.dueDate = task.value?.dueDate ?? undefined
  state.done = task.value?.done ?? false
})

const onSubmit = () => submit(() => {
  const input = {
    title: state.title,
    notes: state.notes.trim() ? state.notes : null,
    priority: state.priority,
    projectId: state.projectId,
    categoryId: state.categoryId,
    longTaskId: state.longTaskId,
    month: state.month,
    dueDate: state.dueDate ? new Date(state.dueDate) : null,
    done: state.done,
  }
  return task.value ? updateTask(task.value.id, input) : createTask(input)
})
</script>

<template>
  <UModal v-model:open="open" :title="task ? $t('tasks.modal.editTitle') : $t('tasks.modal.newTitle')" :ui="{ content: 'max-w-lg' }">
    <template #body>
      <UForm :schema="taskSchema" :state="state" class="space-y-4" @submit="onSubmit">
        <UFormField :label="$t('tasks.modal.taskTitle')" name="title" required>
          <UInput v-model="state.title" :placeholder="$t('tasks.modal.titlePlaceholder')" class="w-full" autofocus />
        </UFormField>

        <UFormField :label="$t('tasks.modal.notes')" name="notes" :hint="$t('common.optional')">
          <UTextarea v-model="state.notes" :rows="3" autoresize :maxrows="6" class="w-full" />
        </UFormField>

        <div class="grid grid-cols-2 gap-4">
          <UFormField :label="$t('tasks.modal.priority')" name="priority">
            <USelect v-model="state.priority" :items="priorityItems" value-key="value" class="w-full" />
          </UFormField>
          <UFormField :label="$t('tasks.modal.dueDate')" name="dueDate" :hint="$t('common.optional')">
            <UInput v-model="state.dueDate" type="date" :min="dueMin" :max="dueMax" class="w-full" />
          </UFormField>
        </div>

        <UFormField :label="$t('tasks.modal.project')" name="projectId" required>
          <USelectMenu v-model="state.projectId" :items="projectItems" value-key="value" class="w-full" />
          <template #help>
            <UButton
              :label="$t('tasks.modal.manageProjects')"
              variant="link"
              size="xs"
              :padded="false"
              @click="tasksStore.projectsOpen = true"
            />
          </template>
        </UFormField>

        <UFormField :label="$t('tasks.modal.category')" name="categoryId">
          <USelectMenu v-model="state.categoryId" :items="categoryItems" value-key="value" class="w-full" :placeholder="$t('tasks.modal.noCategory')" />
          <template #help>
            <UButton
              :label="$t('tasks.modal.manageCategories')"
              variant="link"
              size="xs"
              :padded="false"
              @click="tasksStore.categoriesOpen = true"
            />
          </template>
        </UFormField>

        <UFormField
          v-if="longTaskItems.length > 1"
          :label="$t('tasks.modal.longTask')"
          name="longTaskId"
          :help="$t('tasks.modal.longTaskHelp')"
        >
          <USelectMenu v-model="state.longTaskId" :items="longTaskItems" value-key="value" class="w-full" :placeholder="$t('tasks.modal.noLongTask')" />
        </UFormField>

        <ModalActions :is-edit="!!task" :saving="saving" @cancel="open = false" />
      </UForm>
    </template>
  </UModal>
</template>
