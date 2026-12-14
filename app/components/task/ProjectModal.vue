<script setup lang="ts">
import { taskProjectSchema, taskCategoryIcons, goalColors, type TaskProjectInput } from '~~/shared/schemas'

const { t } = useI18n()

const tasksStore = useTasksStore()
const { projectsOpen: open } = storeToRefs(tasksStore)
const { createProject, updateProject, deleteProject } = tasksStore
const { confirm } = useConfirm()

const { data: projects } = useTaskProjects()
const { data: categories } = useTaskCategories()
const { data: longTasks } = useLongTasks()

// What each project holds. Only the viewed month's tasks are loaded, so the
// task count is deliberately left out of the delete step — categories and long
// tasks are enough to say "this isn't empty", and the server counts for real.
const contents = computed(() => {
  const counts = new Map<string, { categories: number, longTasks: number }>()
  const bump = (id: string, key: 'categories' | 'longTasks') => {
    const entry = counts.get(id) ?? { categories: 0, longTasks: 0 }
    entry[key]++
    counts.set(id, entry)
  }
  for (const category of categories.value ?? []) bump(category.projectId, 'categories')
  for (const longTask of longTasks.value ?? []) bump(longTask.projectId, 'longTasks')
  return counts
})

const categoryCount = (id: string) => contents.value.get(id)?.categories ?? 0

const saving = ref(false)

// Two mutually exclusive steps below the list: the create/edit form, and the
// delete step (which is a move first — see below).
const formOpen = ref(false)
const editing = ref<TaskProjectView | undefined>()
const deleting = ref<TaskProjectView | undefined>()

const state = reactive({
  name: '',
  icon: 'i-lucide-folder' as TaskProjectInput['icon'],
  color: 'sky' as TaskProjectInput['color'],
})

function openCreateForm() {
  editing.value = undefined
  state.name = ''
  state.icon = 'i-lucide-folder'
  state.color = 'sky'
  deleting.value = undefined
  formOpen.value = true
}

function openEditForm(project: TaskProjectView) {
  editing.value = project
  state.name = project.name
  state.icon = (project.icon as TaskProjectInput['icon']) ?? 'i-lucide-folder'
  state.color = (project.color as TaskProjectInput['color']) ?? 'sky'
  deleting.value = undefined
  formOpen.value = true
}

// --- Delete, which is a move first ---
// Nothing lives outside a project, so deleting one has to say where its
// contents go. That needs a select, which the yes/no useConfirm dialog can't
// host — hence a step inside this modal rather than a confirm.
const moveTo = ref<string>()

const moveTargets = computed(() =>
  (projects.value ?? [])
    .filter(project => project.id !== deleting.value?.id)
    .map(project => ({ label: project.name, value: project.id, icon: project.icon ?? 'i-lucide-folder' })),
)

function isEmpty(project: TaskProjectView) {
  const held = contents.value.get(project.id)
  return !held || (held.categories === 0 && held.longTasks === 0)
}

async function onDeleteClick(project: TaskProjectView) {
  // An empty project is a plain yes/no — there is nothing to move.
  if (isEmpty(project)) {
    const confirmed = await confirm({
      title: t('tasks.projects.confirmDelete.title'),
      message: t('tasks.projects.confirmDelete.empty', { name: project.name }),
    })
    if (confirmed) await deleteProject(project.id)
    return
  }

  formOpen.value = false
  deleting.value = project
  moveTo.value = moveTargets.value[0]?.value
}

const deletingSummary = computed(() => {
  const held = deleting.value ? contents.value.get(deleting.value.id) : undefined
  const parts: string[] = []
  if (held?.categories) parts.push(t('tasks.projects.confirmDelete.categories', { count: held.categories }, held.categories))
  if (held?.longTasks) parts.push(t('tasks.projects.confirmDelete.longTasks', { count: held.longTasks }, held.longTasks))
  return parts.join(' · ')
})

async function onConfirmDelete() {
  if (!deleting.value || !moveTo.value) return
  saving.value = true
  try {
    const done = await deleteProject(deleting.value.id, moveTo.value)
    if (done) deleting.value = undefined
  }
  finally {
    saving.value = false
  }
}

watch(open, (isOpen) => {
  if (isOpen) return
  formOpen.value = false
  deleting.value = undefined
})

async function onSubmit() {
  saving.value = true
  try {
    if (editing.value) await updateProject(editing.value.id, { ...state })
    else await createProject({ ...state })
    formOpen.value = false
  }
  catch {
    // toast handled in the store; keep the form open for another attempt
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="$t('tasks.projects.title')" :description="$t('tasks.projects.description')" :ui="{ content: 'max-w-md' }">
    <template #body>
      <div class="space-y-4">
        <div v-if="projects?.length" class="space-y-1">
          <div
            v-for="project in projects"
            :key="project.id"
            class="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-elevated/50"
          >
            <span class="flex size-7 items-center justify-center rounded-md" :class="goalAccent(project.color).soft">
              <UIcon :name="project.icon ?? 'i-lucide-folder'" class="size-4" :class="goalAccent(project.color).text" />
            </span>
            <span class="min-w-0 flex-1 truncate text-sm">{{ project.name }}</span>
            <span v-if="categoryCount(project.id)" class="text-xs tabular-nums text-muted">
              {{ $t('tasks.projects.categoryCount', { count: categoryCount(project.id) }, categoryCount(project.id)) }}
            </span>
            <UButton
              icon="i-lucide-pencil"
              color="neutral"
              variant="ghost"
              size="xs"
              :aria-label="$t('common.edit')"
              @click="openEditForm(project)"
            />
            <!-- The last project can't go: everything would have nowhere to live. -->
            <UTooltip :text="projects.length === 1 ? $t('tasks.projects.lastOne') : $t('common.delete')">
              <UButton
                icon="i-lucide-trash-2"
                color="neutral"
                variant="ghost"
                size="xs"
                :disabled="projects.length === 1"
                :aria-label="$t('common.delete')"
                @click="onDeleteClick(project)"
              />
            </UTooltip>
          </div>
        </div>
        <p v-else-if="!formOpen" class="py-2 text-center text-sm text-muted">
          {{ $t('tasks.projects.empty') }}
        </p>

        <!-- delete step: pick where the contents go, then confirm -->
        <div v-if="deleting" class="space-y-4 border-t border-default pt-4">
          <div class="space-y-1">
            <p class="text-sm font-medium">
              {{ $t('tasks.projects.confirmDelete.title') }}
            </p>
            <p class="text-sm text-muted">
              {{ $t('tasks.projects.confirmDelete.message', { name: deleting.name }) }}
            </p>
            <p v-if="deletingSummary" class="text-xs text-muted">
              {{ deletingSummary }}
            </p>
          </div>

          <UFormField :label="$t('tasks.projects.confirmDelete.moveTo')">
            <USelectMenu v-model="moveTo" :items="moveTargets" value-key="value" class="w-full" />
          </UFormField>

          <div class="flex justify-end gap-2">
            <UButton :label="$t('common.cancel')" color="neutral" variant="ghost" @click="deleting = undefined" />
            <UButton
              :label="$t('tasks.projects.confirmDelete.action')"
              color="error"
              :loading="saving"
              :disabled="!moveTo"
              @click="onConfirmDelete()"
            />
          </div>
        </div>

        <UForm v-else-if="formOpen" :schema="taskProjectSchema" :state="state" class="space-y-4 border-t border-default pt-4" @submit="onSubmit">
          <UFormField :label="$t('common.name')" name="name" required>
            <UInput v-model="state.name" :placeholder="$t('tasks.projects.namePlaceholder')" class="w-full" autofocus />
          </UFormField>

          <UFormField :label="$t('tasks.categories.icon')" name="icon">
            <div class="flex flex-wrap gap-2">
              <button
                v-for="icon in taskCategoryIcons"
                :key="icon"
                type="button"
                class="flex size-8 items-center justify-center rounded-md transition hover:scale-110"
                :class="state.icon === icon ? goalAccent(state.color).soft : 'bg-elevated'"
                :aria-label="icon"
                @click="state.icon = icon"
              >
                <UIcon :name="icon" class="size-4" :class="state.icon === icon ? goalAccent(state.color).text : 'text-muted'" />
              </button>
            </div>
          </UFormField>

          <UFormField :label="$t('tasks.categories.color')" name="color">
            <div class="flex flex-wrap gap-2">
              <button
                v-for="c in goalColors"
                :key="c"
                type="button"
                class="flex size-7 items-center justify-center rounded-full transition hover:scale-110"
                :class="goalColorClasses[c].solid"
                :aria-label="c"
                @click="state.color = c"
              >
                <UIcon v-if="state.color === c" name="i-lucide-check" class="size-4 text-white" />
              </button>
            </div>
          </UFormField>

          <div class="flex justify-end gap-2">
            <UButton :label="$t('common.cancel')" color="neutral" variant="ghost" @click="formOpen = false" />
            <UButton type="submit" :label="editing ? $t('common.save') : $t('common.create')" :loading="saving" />
          </div>
        </UForm>

        <UButton
          v-else
          :label="$t('tasks.projects.new')"
          icon="i-lucide-plus"
          variant="soft"
          block
          @click="openCreateForm()"
        />
      </div>
    </template>
  </UModal>
</template>
