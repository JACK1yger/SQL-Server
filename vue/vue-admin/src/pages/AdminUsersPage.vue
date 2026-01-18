<!-- src/pages/AdminUsersPage.vue -->
<script setup>
import { ref, onMounted } from 'vue';
import { api } from '../../services/api.js';

const loading = ref(false);
const error = ref('');
const logins = ref([]);
const dbUsers = ref([]);

const form = ref({
  login: '',
  password: '',
  createUser: true,
  roles: ['db_datareader'],
  grants: { read: [], write: [] }
});

async function load() {
  loading.value = true; error.value = '';
  try {
    // Важно: api.baseURL уже = '/api', поэтому здесь используем '/admin/...'
    const [a, b] = await Promise.all([
      api.get('/admin/logins'),
      api.get('/admin/db-users')
    ]);
    logins.value = Array.isArray(a.data) ? a.data : a.data || [];
    dbUsers.value = Array.isArray(b.data) ? b.data : b.data || [];
  } catch (e) {
    // сделаем читаемое сообщение
    error.value = e?.response?.data?.error || e?.message || 'Ошибка загрузки';
  } finally { loading.value = false; }
}

async function createLogin() {
  if (!form.value.login || !form.value.password) { alert('Введите логин и пароль'); return; }
  try {
    await api.post('/admin/logins', form.value);
    form.value = { login: '', password: '', createUser: true, roles: ['db_datareader'], grants: { read: [], write: [] } };
    await load();
  } catch (e) {
    alert(e?.response?.data?.error || e?.message || 'Ошибка создания логина');
  }
}

async function dropLogin(name) {
  if (!confirm(`Удалить логин ${name}?`)) return;
  try {
    await api.delete('/admin/logins/' + encodeURIComponent(name));
    await load();
  } catch (e) {
    alert(e?.response?.data?.error || e?.message || 'Ошибка удаления логина');
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="card">
      <header class="card__header">
        <div class="title"><div class="title__dot"></div><h1>Пользователи БД (админ)</h1></div>
      </header>

      <div v-if="error" class="alert">⚠️ {{ error }}</div>
      <div v-if="loading" class="loader"><div class="spinner"></div><span>Загрузка…</span></div>

      <div class="grid">
        <section class="pane">
          <h2>Логины (server)</h2>
          <table class="table">
            <thead><tr><th>Имя</th><th>Тип</th><th>Отключён</th><th>DB по умолч.</th><th>Создан</th><th></th></tr></thead>
            <tbody>
              <tr v-for="l in logins" :key="l.name">
                <td>{{ l.name }}</td>
                <td>{{ l.type_desc }}</td>
                <td>{{ l.is_disabled ? 'да' : 'нет' }}</td>
                <td>{{ l.default_database_name }}</td>
                <td>{{ l.create_date ? new Date(l.create_date).toLocaleString() : '—' }}</td>
                <td class="actions"><button class="icon-btn icon-btn--danger" @click="dropLogin(l.name)" :disabled="l.name==='sa'">🗑️</button></td>
              </tr>
            </tbody>
          </table>
        </section>

        <section class="pane">
          <h2>Пользователи (database)</h2>
          <table class="table">
            <thead><tr><th>Имя</th><th>Тип</th><th>Auth</th><th>Создан</th></tr></thead>
            <tbody>
              <tr v-for="u in dbUsers" :key="u.name">
                <td>{{ u.name }}</td>
                <td>{{ u.type_desc }}</td>
                <td>{{ u.authentication_type_desc }}</td>
                <td>{{ u.create_date ? new Date(u.create_date).toLocaleString() : '—' }}</td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>

      <section class="card form">
        <h2>Создать логин</h2>
        <div class="row">
          <label>Логин <input v-model="form.login" placeholder="UserName" /></label>
          <label>Пароль <input v-model="form.password" type="password" placeholder="•••••••" /></label>
        </div>
        <div class="row">
          <label><input type="checkbox" v-model="form.createUser" /> Создать пользователя в этой БД</label>
        </div>
        <div class="row">
          <label>Роли в БД
            <select multiple v-model="form.roles">
              <option value="db_datareader">db_datareader</option>
              <option value="db_datawriter">db_datawriter</option>
            </select>
          </label>
        </div>
        <div class="row">
          <details>
            <summary>Точечные права (GRANT)</summary>
            <div class="row">
              <label>Read (schema.table, через запятую)
                <input :value="form.grants.read.join(', ')" @input="form.grants.read = $event.target.value.split(',').map(s=>s.trim()).filter(Boolean)" />
              </label>
            </div>
            <div class="row">
              <label>Write (schema.table, через запятую)
                <input :value="form.grants.write.join(', ')" @input="form.grants.write = $event.target.value.split(',').map(s=>s.trim()).filter(Boolean)" />
              </label>
            </div>
          </details>
        </div>
        <div class="row end">
          <button class="btn btn--primary" @click="createLogin">Создать</button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
/* ... (твои стили оставь без изменений) ... */
.page { background:#f5f6fa; padding:16px; }
.card { background:#fff; border:1px solid #ddd; border-radius:14px; box-shadow:0 6px 16px rgba(0,0,0,.08); overflow:hidden; }
.card__header{display:flex;justify-content:space-between;align-items:center;padding:14px 16px;border-bottom:1px solid #eee;background:#fafafa}
.title{display:flex;gap:10px;align-items:center}
.title__dot{width:10px;height:10px;border-radius:50%;background:#4f7cfe;box-shadow:0 0 10px rgba(79,124,254,.8)}
h1{margin:0;font-size:18px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:12px}
.pane{background:#fff;border:1px solid #eee;border-radius:12px;padding:12px}
.table{width:100%;border-collapse:collapse;font-size:14px}
.table th{background:#f0f2f6;text-align:left;padding:8px;border-bottom:2px solid #e5e7eb}
.table td{padding:8px;border-bottom:1px solid #eee}
.actions{display:flex;gap:6px;justify-content:flex-end}
.icon-btn{border:1px solid #ddd;background:#fff;border-radius:8px;padding:6px 8px;cursor:pointer}
.icon-btn:hover{background:#f0f0f0}
.icon-btn--danger{color:#ef4444;border-color:#f2c7c7}
.alert{margin:12px;border:1px solid #f3b9b9;background:#ffecec;color:#8a2b2b;padding:8px 10px;border-radius:8px}
.loader{display:flex;align-items:center;gap:8px;padding:12px}
.spinner{width:16px;height:16px;border:2px solid #ddd;border-top-color:#4f7cfe;border-radius:50%;animation:sp 1s linear infinite}
@keyframes sp{to{transform:rotate(1turn)}}
.form{margin:12px;padding:12px;border-top:1px solid #eee}
.row{display:grid;gap:10px;margin:8px 0}
.row.end{display:flex;justify-content:flex-end}
input, select{border:1px solid #ddd;border-radius:8px;padding:8px}
@media (max-width: 900px){.grid{grid-template-columns:1fr}}
</style>
