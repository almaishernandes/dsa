// Migração única: lê os bancos NeDB locais (pasta ../data) e insere tudo
// nas tabelas dsa_* do Supabase. Idempotente (upsert por id) — pode rodar
// de novo sem duplicar se algo falhar no meio.
//
// Uso:
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/migrate-to-supabase.mjs

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Datastore from '@seald-io/nedb'
import { createClient } from '@supabase/supabase-js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.join(__dirname, '..', 'data')

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY antes de rodar.')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

function loadAll(filename) {
  return new Promise((resolve, reject) => {
    const db = new Datastore({ filename: path.join(DATA_DIR, filename), autoload: true })
    db.find({}, (err, docs) => (err ? reject(err) : resolve(docs)))
  })
}

async function upsert(table, rows) {
  if (rows.length === 0) {
    console.log(`  ${table}: nada para migrar`)
    return
  }
  const { error } = await supabase.from(table).upsert(rows, { onConflict: 'id' })
  if (error) throw new Error(`Falha ao migrar ${table}: ${error.message}`)
  console.log(`  ${table}: ${rows.length} linha(s) migrada(s)`)
}

async function main() {
  console.log('Lendo bancos NeDB locais...')

  const users = await loadAll('users.db')
  const temas = await loadAll('trails.db')
  const trilhas = await loadAll('trilhas.db')
  const questions = await loadAll('questions.db')
  const progress = await loadAll('progress.db')

  console.log('Migrando para o Supabase...')

  await upsert(
    'dsa_users',
    users.map((u) => ({
      id: u._id,
      name: u.name,
      email: u.email,
      password_hash: u.passwordHash,
      role: u.role,
      role_custom: u.roleCustom ?? null,
      city: u.city ?? null,
      parish: u.parish ?? null,
      movement: u.movement ?? null,
      reset_token: u.resetToken ?? null,
      reset_expires: u.resetExpires ?? null,
      created_at: u.createdAt,
    }))
  )

  await upsert(
    'dsa_temas',
    temas.map((t) => ({
      id: t._id,
      code: t.code ?? null,
      name: t.name,
      icon: t.icon ?? null,
      desc: t.desc ?? null,
      created_at: t.createdAt,
    }))
  )

  await upsert(
    'dsa_trilhas',
    trilhas.map((t) => ({
      id: t._id,
      code: t.code ?? null,
      name: t.name,
      icon: t.icon ?? null,
      desc: t.desc ?? null,
      tema_ids: t.temaIds ?? [],
      created_at: t.createdAt,
    }))
  )

  await upsert(
    'dsa_questions',
    questions.map((q) => ({
      id: q._id,
      trail_id: q.trailId,
      level: q.level ?? null,
      stage: q.stage ?? null,
      theme: q.theme ?? null,
      question: q.question,
      options: q.options ?? [],
      answer: q.answer,
      explanation: q.explanation ?? null,
      image: q.image ?? null,
      created_at: q.createdAt,
      updated_at: q.updatedAt ?? null,
    }))
  )

  await upsert(
    'dsa_progress',
    progress
      .filter((p) => p.trilhaId) // descarta registros antigos pré-migração interna (trailId sem trilhaId)
      .map((p) => ({
        id: p._id,
        user_id: p.userId,
        trilha_id: p.trilhaId ?? null,
        tema_id: p.temaId ?? null,
        tema_index: p.temaIndex ?? null,
        score: p.score ?? 0,
        first_attempt_rate: p.firstAttemptRate ?? 0,
        time_seconds: p.timeSeconds ?? 0,
        completed: !!p.completed,
        completed_at: p.completedAt ?? null,
      }))
  )

  console.log('\nMigração concluída.')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
