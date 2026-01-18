<script setup>
import { ref, onMounted, watch } from 'vue';
import { api } from '../../services/api.js';

const items = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(10);
const q = ref('');
const loading = ref(false);
const error = ref('');

const showForm = ref(false);
const form = ref({ id: null, email: '', full_name: '' });

/**
 * Загрузка списка — ВАЖНО: путём /admin/users (а не /api/admin/users),
 * потому что api.baseURL уже = '/api'
 */
async function load() {
  loading.value = true;
  error.value = '';
  try {
    const { data } = await api.get('/admin/users', {
      params: { page: page.value, page_size: pageSize.value, q: q.value }
    });
    items.value = Array.isArray(data.items) ? data.items : [];
    total.value = typeof data.total === 'number' ? data.total : items.value.length;
  } catch (e) {
    error.value = e.response?.data?.error || e.message || 'Ошибка загрузки пользователей';
    items.value = [];
    total.value = 0;
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  form.value = { id: null, email: '', full_name: '' };
  showForm.value = true;
}
function openEdit(row) {
  form.value = { ...row };
  showForm.value = true;
}

async function submit() {
  if (loading.value) return;
  try {
    if (!form.value.email || !form.value.full_name) {
      alert('Email и ФИО обязательны');
      return;
    }
    loading.value = true;

    if (form.value.id) {
      // PUT /admin/users/:id
      const { data } = await api.put(`/admin/users/${form.value.id}`, {
        email: form.value.email,
        full_name: form.value.full_name
      });
      const idx = items.value.findIndex(x => x.id === data.id);
      if (idx !== -1) items.value.splice(idx, 1, data);
      else items.value.unshift(data);
    } else {
      // POST /admin/users
      const { data } = await api.post('/admin/users', {
        email: form.value.email,
        full_name: form.value.full_name
      });
      // вставим в начало (или можно в конец)
      items.value.unshift(data);
      total.value = total.value + 1;
    }
    showForm.value = false;
  } catch (e) {
    alert(e.response?.data?.error || e.message || 'Ошибка сохранения пользователя');
  } finally {
    loading.value = false;
  }
}

async function removeUser(id) {
  if (!confirm('Удалить пользователя?')) return;
  try {
    await api.delete(`/admin/users/${id}`);
    items.value = items.value.filter(x => x.id !== id);
    total.value = Math.max(0, total.value - 1);
  } catch (e) {
    alert(e.response?.data?.error || e.message || 'Ошибка удаления');
  }
}

function pagesCount() {
  return Math.max(1, Math.ceil(total.value / pageSize.value));
}
function toPage(p) {
  page.value = Math.min(Math.max(1, p), pagesCount());
}

onMounted(load);
watch([page, pageSize, q], load);
</script>

<template>
  <div class="page">
    <div class="card">
      <header class="card__header">
        <div class="title">
          <div class="title__dot"></div>
          <h1>Управление пользователями</h1>
        </div>
        <button class="btn btn--primary" @click="openCreate">
          <span class="btn__icon">＋</span> Добавить
        </button>
      </header>

      <div class="toolbar">
        <div class="field field--search">
          <span class="field__icon">🔎</span>
          <input v-model="q" placeholder="Поиск по email или ФИО…" />
        </div>

        <div class="toolbar__spacer"></div>

        <label class="select">
          <span>На странице</span>
          <select v-model.number="pageSize">
            <option :value="5">5</option>
            <option :value="10">10</option>
            <option :value="20">20</option>
            <option :value="50">50</option>
          </select>
        </label>
      </div>

      <div v-if="error" class="alert alert--error">
        ⚠️ {{ error }}
      </div>

      <div v-if="loading" class="loader">
        <div class="spinner"></div>
        <span>Загрузка…</span>
      </div>

      <div v-else class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Email</th>
              <th>ФИО</th>
              <th>Создан</th>
              <th class="col-actions">Действия</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in items" :key="row.id ?? JSON.stringify(row)">
              <td class="mono">#{{ row.id }}</td>
              <td>{{ row.email }}</td>
              <td>{{ row.full_name }}</td>
              <td class="muted">
                {{ row.created_at ? new Date(row.created_at).toLocaleString() : '—' }}
              </td>
              <td class="actions">
                <button class="icon-btn" title="Изменить" @click="openEdit(row)">✏️</button>
                <button class="icon-btn icon-btn--danger" title="Удалить" @click="removeUser(row.id)">🗑️</button>
              </td>
            </tr>

            <tr v-if="!items.length">
              <td colspan="5" class="empty">
                <div class="empty__icon">📭</div>
                <div class="empty__title">Пока нет пользователей</div>
                <div class="empty__text">Нажмите «Добавить», чтобы создать первого.</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="pager" v-if="!loading && total">
        <div class="pager__info">
          Всего: <b>{{ total }}</b>
        </div>
        <div class="pager__controls">
          <button class="btn" :disabled="page===1" @click="toPage(1)">«</button>
          <button class="btn" :disabled="page===1" @click="toPage(page-1)">‹</button>
          <span class="pager__page">Стр. <b>{{ page }}</b> / {{ pagesCount() }}</span>
          <button class="btn" :disabled="page===pagesCount()" @click="toPage(page+1)">›</button>
          <button class="btn" :disabled="page===pagesCount()" @click="toPage(pagesCount())">»</button>
        </div>
      </footer>
    </div>

    <!-- Модалка -->
    <div v-if="showForm" class="modal">
      <div class="modal__backdrop" @click="showForm=false"></div>
      <div class="modal__card" role="dialog" aria-modal="true">
        <header class="modal__header">
          <h3>{{ form.id ? 'Редактировать пользователя' : 'Добавить пользователя' }}</h3>
          <button class="icon-btn" @click="showForm=false" title="Закрыть">✖</button>
        </header>
        <div class="modal__body">
          <label class="field">
            <span>Email</span>
            <input v-model="form.email" placeholder="name@example.com" />
          </label>
          <label class="field">
            <span>ФИО</span>
            <input v-model="form.full_name" placeholder="Иванов Иван Иванович" />
          </label>
        </div>
        <footer class="modal__footer">
          <button class="btn" @click="showForm=false">Отмена</button>
          <button class="btn btn--primary" @click="submit" :disabled="loading">Сохранить</button>
        </footer>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ===== Светлая тема для таблицы и общие цвета ===== */
:host, :root {
  --bg: #f5f6fa;
  --card: #ffffff;
  --text: #222;
  --muted: #555;
  --border: #ddd;
  --brand: #4f7cfe;
  --brand-700: #335ed8;
  --danger: #ef4444;
  --shadow: 0 4px 12px rgba(0,0,0,.1);
}

.page {
  background: var(--bg);
  padding: 24px;
  color: var(--text);
}

.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow);
  overflow: hidden;
}

/* Заголовок карточки */
.card__header {
  display:flex;justify-content:space-between;align-items:center;
  padding:16px 18px;
  border-bottom:1px solid var(--border);
  background:#fafafa;
}

/* Toolbar */
.toolbar {
  display:flex;gap:12px;align-items:center;
  padding:14px 18px;border-bottom:1px solid var(--border);
}

.field input, .select select {
  border:1px solid var(--border);
  background:#fff;
  color:var(--text);
  padding:8px 10px;
  border-radius:8px;
}

/* Кнопки */
.btn {
  background:#fff;
  border:1px solid var(--border);
  color:var(--text);
  padding:8px 12px;
  border-radius:8px;
  cursor:pointer;
  transition:background .15s;
}
.btn:hover { background:#f0f0f0; }
.btn--primary {
  background:var(--brand);
  border-color:var(--brand);
  color:#fff;
}
.btn--primary:hover { background:var(--brand-700); }

/* Таблица */
.table-wrap { overflow:auto; }
.table {
  width:100%;
  border-collapse:collapse;
  font-size:14px;
}
.table thead th {
  background:#f0f2f6;
  color:var(--text);
  text-align:left;
  padding:10px 12px;
  border-bottom:2px solid var(--border);
  position:sticky;
  top:0;
  z-index:1;
}
.table tbody td {
  padding:10px 12px;
  border-bottom:1px solid var(--border);
  color:var(--text);
}
.table tbody tr:hover { background:#fafafa; }
.actions { display:flex;gap:6px;justify-content:flex-end; }
.icon-btn {
  background:#f9f9f9;
  border:1px solid var(--border);
  padding:6px 8px;
  border-radius:6px;
  cursor:pointer;
}
.icon-btn:hover { background:#eee; }
.icon-btn--danger { color:var(--danger); border-color:#f0c2c2; }

/* Пустое состояние */
.empty {
  text-align:center;
  padding:40px 12px;
  color:var(--muted);
}
.empty__title { font-weight:600;color:var(--text); }

/* Пагинация */
.pager {
  display:flex;
  justify-content:space-between;
  align-items:center;
  padding:12px 18px;
  border-top:1px solid var(--border);
  background:#fafafa;
}

/* Модалка */
.modal__card {
  background:#fff;
  border:1px solid var(--border);
  border-radius:12px;
  box-shadow:var(--shadow);
  color:var(--text);
}
.modal__body input {
  border:1px solid var(--border);
  padding:8px 10px;
  border-radius:6px;
  width:100%;
}
.modal__header, .modal__footer {
  background:#fafafa;
  border-bottom:1px solid var(--border);
  padding:12px 16px;
}
.modal__footer { border-top:1px solid var(--border);border-bottom:none; }
</style>
