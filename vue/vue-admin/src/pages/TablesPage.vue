<script setup>
import { ref, reactive, onMounted } from 'vue'
import { api } from '../../services/api.js'

// состояние
const tables = ref([])                 // ['dbo.Students', ...]
const selectedTable = ref('')          // текущее имя schema.table
const meta = ref(null)                 // { columns, pkColumns }
const rows = ref([])
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
const search = ref('')

// права (чтобы не гадать — пробуем запросить /auth/me)
const me = ref(null)
async function loadMe() {
  try {
    const { data } = await api.get('/auth/me')
    me.value = data || null
  } catch {
    me.value = null
  }
}
function canWriteCurrent() {
  if (!me.value?.tables?.write || !selectedTable.value) return false
  return me.value.tables.write.includes(selectedTable.value)
}

// загрузка списка доступных таблиц
async function loadTables() {
  const { data } = await api.get('/meta/tables') // требует JWT
  tables.value = Array.isArray(data) ? data : []
  if (tables.value.length && !selectedTable.value) {
    selectedTable.value = tables.value[0]
  }
}

// разбор ключа "schema.table" → для API meta/table
function fullName() { return selectedTable.value }

// загрузка меты и данных
async function loadMeta() {
  if (!selectedTable.value) { meta.value = null; return }
  const { data } = await api.get(`/meta/${encodeURIComponent(fullName())}`)
  meta.value = data
}
async function loadRows() {
  if (!selectedTable.value) { rows.value = []; total.value = 0; return }
  const { data } = await api.get(
    `/table/${encodeURIComponent(fullName())}`,
    { params: { page: page.value, page_size: pageSize.value, q: search.value } }
  )
  rows.value = data.items || []
  total.value = data.total || 0
}

// смена таблицы
async function onChangeTable() {
  page.value = 1
  await loadMeta()
  await loadRows()
}

// поиск
async function onSearch() {
  page.value = 1
  await loadRows()
}

// пагинация
function pageCount() {
  return Math.max(1, Math.ceil(total.value / pageSize.value))
}
async function toPrev() {
  if (page.value > 1) { page.value -= 1; await loadRows() }
}
async function toNext() {
  if (page.value < pageCount()) { page.value += 1; await loadRows() }
}

// ===== CRUD через модалку =====
const modal = reactive({
  show: false,
  mode: 'create',     // 'create' | 'edit'
  row: {},            // редактируемые значения (reactive)
  originalPk: null,   // для edit — значения PK
  error: ''
})

function openCreate() {
  if (!meta.value) return
  modal.mode = 'create'
  modal.error = ''
  modal.row = {}
  // можно предзадать null-значения по колонкам (необязательно)
  modal.show = true
}

function openEdit(r) {
  if (!meta.value) return
  modal.mode = 'edit'
  modal.error = ''
  modal.row = { ...r }
  // собрать PK из записи
  const pk = {}
  for (const k of meta.value.pkColumns) pk[k] = r[k]
  modal.originalPk = pk
  modal.show = true
}

function closeModal() {
  modal.show = false
  modal.row = {}
  modal.originalPk = null
  modal.error = ''
}

// собрать payload для create/edit
function buildBody() {
  const body = {}
  for (const c of meta.value.columns) {
    const k = c.name
    if (modal.row[k] !== undefined) body[k] = modal.row[k]
  }
  return body
}

async function saveRow() {
  try {
    modal.error = ''
    const body = buildBody()

    if (modal.mode === 'create') {
      await api.post(`/table/${encodeURIComponent(fullName())}`, body)
    } else {
      // если PK один — используем /:id, иначе — query с частями PK
      if (meta.value.pkColumns.length === 1) {
        const id = modal.originalPk[meta.value.pkColumns[0]]
        await api.put(`/table/${encodeURIComponent(fullName())}/${encodeURIComponent(id)}`, body)
      } else {
        const params = new URLSearchParams(modal.originalPk).toString()
        await api.put(`/table/${encodeURIComponent(fullName())}?${params}`, body)
      }
    }

    closeModal()
    await loadRows()
  } catch (e) {
    modal.error = e?.message || 'Ошибка сохранения'
  }
}

async function deleteRow(r) {
  if (!meta.value) return
  if (!confirm('Удалить запись?')) return
  try {
    if (meta.value.pkColumns.length === 1) {
      const id = r[meta.value.pkColumns[0]]
      await api.delete(`/table/${encodeURIComponent(fullName())}/${encodeURIComponent(id)}`)
    } else {
      const pk = {}
      for (const k of meta.value.pkColumns) pk[k] = r[k]
      const params = new URLSearchParams(pk).toString()
      await api.delete(`/table/${encodeURIComponent(fullName())}?${params}`)
    }
    await loadRows()
  } catch (e) {
    alert(e?.message || 'Ошибка удаления')
  }
}

onMounted(async () => {
  await loadMe()
  await loadTables()
  if (selectedTable.value) {
    await loadMeta()
    await loadRows()
  }
})
</script>

<template>
  <div class="page">
    <div class="card">
      <div class="card__header">
        <div class="title">
          <div class="title__dot" />
          <h1>Таблицы БД</h1>
        </div>
        <div class="muted">
          {{ me?.login ? `Пользователь: ${me.login}${me.admin ? ' (admin)' : ''}` : '—' }}
        </div>
      </div>

      <!-- Toolbar -->
      <div class="toolbar">
        <div class="select">
          <span class="label">Таблица</span>
          <select v-model="selectedTable" @change="onChangeTable">
            <option v-for="t in tables" :key="t" :value="t">{{ t }}</option>
          </select>
        </div>

        <div class="toolbar__spacer"></div>

        <div class="field field--search">
          <span class="label">Поиск</span>
          <input
            v-model="search"
            @keyup.enter="onSearch"
            placeholder="Введите текст и Enter"
            type="search"
          />
        </div>

        <button
          type="button"
          class="btn btn--primary"
          :disabled="!meta || !canWriteCurrent()"
          @click.stop.prevent="openCreate"
          title="Добавить запись"
        >
          + Добавить
        </button>
      </div>

      <!-- Таблица / пусто -->
      <div class="table-wrap" v-if="meta">
        <table class="table">
          <thead>
            <tr>
              <th v-for="c in meta.columns" :key="c.name">{{ c.name }}</th>
              <th class="col-actions">Действия</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in rows" :key="JSON.stringify(r)">
              <td v-for="c in meta.columns" :key="c.name">
                {{ r[c.name] }}
              </td>
              <td class="actions col-actions">
                <button
                  type="button"
                  class="icon-btn"
                  :disabled="!canWriteCurrent()"
                  @click.stop.prevent="openEdit(r)"
                  title="Редактировать"
                >
                  ✏️
                </button>
                <button
                  type="button"
                  class="icon-btn icon-btn--danger"
                  :disabled="!canWriteCurrent()"
                  @click.stop.prevent="deleteRow(r)"
                  title="Удалить"
                >
                  🗑️
                </button>
              </td>
            </tr>
            <tr v-if="rows.length === 0">
              <td :colspan="(meta.columns?.length || 0) + 1" class="empty">
                <div class="empty__icon">📭</div>
                <div class="empty__title">Нет данных</div>
                <div class="muted">Попробуйте выбрать другую таблицу или изменить поиск.</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-else class="empty">
        <div class="empty__icon">ℹ️</div>
        <div class="empty__title">Выберите таблицу</div>
      </div>

      <!-- Пагинация -->
      <div class="pager" v-if="meta">
        <div class="pager__info">
          Показано: {{ rows.length }} / {{ total }}
        </div>
        <div class="pager__controls">
          <button type="button" class="btn" @click.stop.prevent="toPrev" :disabled="page<=1">←</button>
          <span class="pager__page">{{ page }} / {{ pageCount() }}</span>
          <button type="button" class="btn" @click.stop.prevent="toNext" :disabled="page>=pageCount()">→</button>
        </div>
      </div>
    </div>

    <!-- Модалка -->
    <div v-if="modal.show" class="modal" role="dialog" aria-modal="true">
      <div class="modal__backdrop" @click="closeModal"></div>
      <div class="modal__card" @click.stop>
        <div class="modal__header">
          <strong>{{ modal.mode === 'create' ? 'Новая запись' : 'Редактирование' }}</strong>
          <button type="button" class="icon-btn" @click.stop.prevent="closeModal">✖</button>
        </div>
        <div class="modal__body">
          <div v-if="modal.error" class="alert">⚠️ {{ modal.error }}</div>

          <template v-for="c in meta?.columns || []" :key="c.name">
            <div class="field">
              <span class="label">
                {{ c.name }}
                <span class="type badge">{{ c.type }}</span>
                <span v-if="c.isIdentity" class="badge">identity</span>
                <span v-else-if="(meta?.pkColumns||[]).includes(c.name)" class="badge">PK</span>
              </span>

              <textarea
                v-if="/(text|ntext)/i.test(c.type)"
                class="textarea"
                v-model="modal.row[c.name]"
                :readonly="c.isIdentity"
                :placeholder="c.isIdentity ? 'Авто-значение' : ''"
              />
              <input
                v-else
                v-model="modal.row[c.name]"
                :readonly="c.isIdentity"
                :placeholder="c.isIdentity ? 'Авто-значение' : ''"
              />
            </div>
          </template>
        </div>
        <div class="modal__footer">
          <button type="button" class="btn" @click.stop.prevent="closeModal">Отмена</button>
          <button
            type="button"
            class="btn btn--primary"
            @click.stop.prevent="saveRow"
            :disabled="!canWriteCurrent()"
          >
            {{ modal.mode === 'create' ? 'Создать' : 'Сохранить' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ===== Контейнер страницы ===== */
.page {
  background: var(--bg);
  padding: 24px;
  color: var(--text);
  min-height: 100%;
}

/* ===== Карточка ===== */
.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: var(--shadow);
  overflow: hidden;
}
.card__header {
  display:flex; align-items:center; justify-content:space-between;
  padding: 16px 18px; border-bottom: 1px solid var(--border);
  background: #fafafa;
}
.title { display:flex; align-items:center; gap:10px; }
.title__dot { width:10px; height:10px; border-radius:50%; background: var(--brand); box-shadow: 0 0 10px var(--brand); }
h1 { margin:0; font-size:18px; }

/* ===== Toolbar ===== */
.toolbar {
  display:flex; align-items:center; gap:12px;
  padding: 14px 18px; border-bottom: 1px solid var(--border);
}
.toolbar__spacer { flex:1; }
.label { font-size:12px; color: var(--muted); margin-right: 6px; }

.select select, .field input {
  background:#fff; color:var(--text);
  border:1px solid var(--border);
  border-radius:8px; padding:8px 10px;
}
.field { display:grid; gap:6px; }
.field--search { position:relative; min-width:260px; }
.field__icon { position:absolute; left:10px; top:50%; transform:translateY(-50%); opacity:.7; }
.field--search input { padding-left:32px; }

/* ===== Buttons ===== */
.btn {
  border: 1px solid var(--border);
  background: #fff; color: var(--text);
  padding: 8px 12px; border-radius: 8px; cursor: pointer; transition: background .15s ease;
}
.btn:hover { background:#f0f0f0; }
.btn--primary { background: var(--brand); border-color: var(--brand); color: #fff; font-weight:600; }
.btn--primary:hover { background: var(--brand-700); }
.icon-btn {
  background:#fff; border:1px solid var(--border); border-radius:8px; padding:6px 8px; cursor:pointer;
}
.icon-btn:hover { background:#f0f0f0; }
.icon-btn--danger { color: var(--danger); border-color: #f2c7c7; }

/* ===== Таблица ===== */
.table-wrap { overflow:auto; position: relative; z-index: 0; }
.table { width:100%; border-collapse: collapse; font-size:14px; }
.table thead th {
  background:#f0f2f6; color: var(--text);
  text-align:left; padding:10px 12px; border-bottom:2px solid var(--border);
  position: sticky; top: 0;
  z-index: 5;
  white-space: nowrap;
  max-width: 280px;
  text-overflow: ellipsis;
  overflow: hidden;
}
.table tbody td {
  padding:10px 12px; border-bottom:1px solid var(--border);
  max-width: 420px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.table tbody tr:hover { background:#fafafa; }
.col-actions { width:120px; text-align:right; }
.actions { display:flex; gap:6px; justify-content:flex-end; }
.muted { color: var(--muted); }

/* ===== Пустой список ===== */
.empty { text-align:center; padding:40px 12px; color: var(--muted); }
.empty__icon { font-size:28px; margin-bottom:6px; }
.empty__title { font-weight:700; color: var(--text); }

/* ===== Пагинация ===== */
.pager {
  display:flex; align-items:center; justify-content:space-between;
  padding: 12px 18px; border-top:1px solid var(--border); background: #fafafa;
}
.pager__info { color: var(--muted); }
.pager__controls { display:flex; align-items:center; gap:8px; }
.pager__page { color: var(--muted); }

/* ===== Модалка (один раз, без дублей) ===== */
.modal { position: fixed; inset: 0; display: grid; place-items: center; z-index: 1000; }
.modal__backdrop { position: absolute; inset: 0; background: rgba(0,0,0,.45); backdrop-filter: blur(2px); }
.modal__card{
  position:relative;
  width: 720px;
  max-width: calc(100vw - 24px);
  max-height: 90vh;
  display: flex; flex-direction: column;
  background:#fff; border:1px solid var(--border); border-radius:12px; box-shadow: var(--shadow);
  overflow: hidden;
  z-index: 1001;
}
.modal__header, .modal__footer{
  background:#fafafa; padding:12px 16px; flex: 0 0 auto;
  display:flex; align-items:center; justify-content: space-between;
  border-bottom:1px solid var(--border);
}
.modal__footer{ border-top:1px solid var(--border); border-bottom:none; justify-content:flex-end; }
.modal__body{
  padding:14px 16px; display:grid; gap:12px; overflow:auto; flex: 1 1 auto;
}
.modal .label { display:flex; align-items:center; gap:8px; }
.modal .type { color:#888; font-size:12px; }
.badge { background:#eef0f6; color:#4b4f59; border:1px solid #dfe3eb; padding:2px 6px; border-radius:999px; font-size:10px; }
.modal__body input,
.modal__body textarea{
  border:1px solid var(--border); border-radius:8px; padding:8px 10px; width:100%;
}
.textarea{
  min-height: 88px;
  max-height: 50vh;
  resize: vertical;
}

/* адаптив */
@media (max-width: 720px) {
  .toolbar { flex-wrap: wrap; }
  .col-actions { width: 96px; }
}

</style>
