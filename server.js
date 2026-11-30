require('dotenv').config();

const express   = require('express');
const cors      = require('cors');
const path      = require('path');
const crypto    = require('crypto');
const bcrypt    = require('bcryptjs');
const jwt       = require('jsonwebtoken');
const { createClient } = require('@supabase/supabase-js');

const app      = express();
const PORT     = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const SECRET   = process.env.JWT_SECRET || 'dsa-fallback-' + crypto.randomBytes(8).toString('hex');
/*
  DSA — Desafio dos Servidores do Altar
  ─────────────────────────────────────
  Rodar localmente:
    npm install && npm start
    → http://localhost:3000

  Suporte (admin) é exclusivo de almaishernandes@gmail.com (pedido de
  2026-11-29) — ver SUPPORT_EMAIL/adminGuard abaixo.

  Dados: Supabase (projeto compartilhado com o hub/ZelusDomus), tabelas
  dsa_users, dsa_trilhas, dsa_temas, dsa_questions, dsa_progress.
*/

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

// Instância separada do cliente Supabase (mesma service_role key, mas sem
// persistir sessão), usada só para verificar senhas via Supabase Auth
// (login com conta do ZelusDomus). Precisa ser uma instância própria: se
// reaproveitássemos o cliente `supabase` acima, chamar signInWithPassword
// nele trocaria a sessão interna dele (de service_role para a sessão do
// usuário logado), contaminando as outras requisições que rodem na mesma
// instância "quente" da função serverless.
const supabaseAuth = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

// ─── CORS ─────────────────────────────────────────────────────
const allowedOrigins = process.env.FRONTEND_URL
  ? process.env.FRONTEND_URL.split(',').map(o => o.trim())
  : true;

app.use(cors({
  origin: allowedOrigins,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: false,
}));
app.options('*', cors());

app.use(express.json({ limit: '1mb' }));

// Serve o frontend estático apenas em desenvolvimento local — em produção
// (Vercel) os arquivos de public/ são servidos direto pelo CDN, sem passar
// por esta function.
const isLocalDev = require.main === module;
if (isLocalDev) {
  app.use(express.static(path.join(__dirname, 'public')));
}

// ─── MIDDLEWARE DE AUTENTICAÇÃO ───────────────────────────────
function authGuard(req, res, next) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const p = jwt.verify(h.slice(7), SECRET);
    req.uid = p.id;
    req.role = p.role;
    next();
  } catch {
    res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
  }
}

// Suporte é exclusivo de almaishernandes@gmail.com (pedido de 2026-11-29):
// mesmo que algum registro em dsa_users acabe com role 'support' por
// engano, só esse e-mail consegue de fato acessar o painel.
const SUPPORT_EMAIL = 'almaishernandes@gmail.com';

async function adminGuard(req, res, next) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const p = jwt.verify(h.slice(7), SECRET);
    if (p.role !== 'support') return res.status(403).json({ error: 'Acesso restrito ao perfil de suporte.' });
    const { data: u } = await supabase.from('dsa_users').select('email').eq('id', p.id).maybeSingle();
    if (u?.email !== SUPPORT_EMAIL) return res.status(403).json({ error: 'Acesso restrito ao perfil de suporte.' });
    req.uid = p.id;
    req.role = p.role;
    next();
  } catch {
    res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
  }
}

// ─── HELPERS ──────────────────────────────────────────────────
function signToken(id, role) {
  return jwt.sign({ id, role }, SECRET, { expiresIn: '7d' });
}

function publicUser(u) {
  return {
    id: u.id, name: u.name, email: u.email,
    role: u.role, roleCustom: u.role_custom,
    city: u.city, parish: u.parish, movement: u.movement
  };
}

function newId() {
  // Mesmo formato curto de id que o NeDB gerava (16 chars alfanuméricos).
  return crypto.randomBytes(12).toString('base64url').slice(0, 16);
}

async function ensureProgress(userId) {
  const { data: trilhas } = await supabase.from('dsa_trilhas').select('*');
  (trilhas || []).sort((a, b) => (a.code || 0) - (b.code || 0));

  const { data: existing } = await supabase
    .from('dsa_progress')
    .select('trilha_id, tema_index')
    .eq('user_id', userId);

  const present = new Set((existing || []).map(p => `${p.trilha_id}-${p.tema_index}`));
  const inserts = [];

  for (const trilha of trilhas || []) {
    const temaIds = trilha.tema_ids || [];
    temaIds.forEach((temaId, idx) => {
      const key = `${trilha.id}-${idx}`;
      if (!present.has(key)) {
        inserts.push({
          id: newId(), user_id: userId, trilha_id: trilha.id, tema_id: temaId, tema_index: idx,
          score: 0, first_attempt_rate: 0, time_seconds: 0,
          completed: false, completed_at: null
        });
      }
    });
  }
  if (inserts.length) await supabase.from('dsa_progress').insert(inserts);
}

function emailHtml(name, link) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:20px;background:#0B0810;font-family:sans-serif">
<div style="max-width:480px;margin:0 auto;background:#160D1E;border:1px solid #2D1840;border-radius:12px;padding:32px">
  <h1 style="color:#C8A84B;font-size:26px;margin:0 0 4px;font-family:Georgia,serif">✝ DSA</h1>
  <p style="color:#8A7C6E;font-size:11px;margin:0 0 28px;letter-spacing:3px;text-transform:uppercase">Desafio dos Servidores do Altar</p>
  <p style="color:#F0EDE6">Olá, <strong>${name}</strong>!</p>
  <p style="color:#A89880;line-height:1.7">Você solicitou a redefinição de senha. Clique abaixo para criar uma nova senha — <strong style="color:#F0EDE6">válido por 1 hora.</strong></p>
  <a href="${link}" style="display:inline-block;margin:24px 0;padding:14px 32px;background:#C8A84B;color:#1A0A00;border-radius:8px;text-decoration:none;font-weight:700;font-size:15px">Redefinir Minha Senha</a>
  <p style="color:#5A4E48;font-size:13px">Se não foi você, ignore com segurança. Que Deus te abençoe! ✝</p>
  <div style="margin-top:24px;padding-top:16px;border-top:1px solid #2D1840">
    <p style="color:#5A4E48;font-size:11px;word-break:break-all">Link: <span style="color:#8A7C6E">${link}</span></p>
  </div>
</div></body></html>`;
}

// ─── E-MAIL ───────────────────────────────────────────────────
const mailer = {
  sendMail: async (opts) => {
    if (!process.env.SMTP_PASS) {
      const link = opts.text?.match(/http\S+/)?.[0] || '';
      console.log('\n╔══════════════════════════════════════════════════════════');
      console.log('║  📧  RECUPERAÇÃO DE SENHA  (sem SMTP_PASS — modo dev)');
      console.log('║  Para  : ' + opts.to);
      console.log('║  Link  : ' + link);
      console.log('╚══════════════════════════════════════════════════════════\n');
      return;
    }
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'accept': 'application/json',
        'api-key': process.env.SMTP_PASS,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        sender: { name: 'Servidores do Altar', email: process.env.SMTP_FROM || 'dsa.servidoresdoaltar@gmail.com' },
        to: [{ email: opts.to }],
        subject: opts.subject,
        htmlContent: opts.html || opts.text
      })
    });
    if (!response.ok) throw new Error(`Erro Brevo API: ${await response.text()}`);
    return response.json();
  }
};

// ─── ROTAS: AUTH ──────────────────────────────────────────────

// Busca o perfil de uma pessoa já cadastrada no Zelus Domus pelo e-mail —
// primeiro em servidor_profiles, depois em coordenador_profiles. Usado no
// cadastro "Servidor do Altar" e na sincronização automática de login
// (pedido de 2026-11-29).
async function findZelusProfile(email) {
  const { data: sp, error: spErr } = await supabase
    .from('servidor_profiles')
    .select('full_name, numero_cadastro, paroquias(nome, cidade)')
    .eq('email', email)
    .maybeSingle();
  if (spErr) throw spErr;
  if (sp) return { full_name: sp.full_name, parish: sp.paroquias?.nome || '', city: sp.paroquias?.cidade || '', numeroCadastro: sp.numero_cadastro || null };

  const { data: cp, error: cpErr } = await supabase
    .from('coordenador_profiles')
    .select('full_name, numero_cadastro, paroquias!coordenador_profiles_paroquia_id_fkey(nome, cidade)')
    .eq('email', email)
    .maybeSingle();
  if (cpErr) throw cpErr;
  if (cp) return { full_name: cp.full_name, parish: cp.paroquias?.nome || '', city: cp.paroquias?.cidade || '', numeroCadastro: cp.numero_cadastro || null };

  return null;
}

// Cadastro "Servidor do Altar" (pedido de 2026-11-29): busca nome/cidade/
// paróquia já cadastrados no Zelus Domus pelo e-mail, em vez da pessoa
// digitar tudo de novo — o DSA roda no MESMO projeto Supabase do hub/
// ZelusDomus (ver comentário no topo deste arquivo), então é uma consulta
// direta a servidor_profiles/coordenador_profiles/paroquias, sem precisar
// de outra credencial.
app.post('/api/auth/lookup-servidor', async (req, res) => {
  try {
    const email = req.body?.email?.toLowerCase().trim();
    if (!email) return res.status(400).json({ error: 'Informe o e-mail cadastrado no Zelus Domus.' });
    const profile = await findZelusProfile(email);
    if (!profile) return res.status(404).json({ error: 'Não encontramos esse e-mail cadastrado no Zelus Domus. Confira o e-mail ou cadastre-se como Visitante.' });
    res.json(profile);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro interno.' }); }
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password, role, roleCustom, city, parish, movement, accountType } = req.body;
    if (!name?.trim() || !email?.trim() || !password || !role || !city?.trim() || !parish?.trim())
      return res.status(400).json({ error: 'Preencha todos os campos obrigatórios.' });
    if (password.length < 6)
      return res.status(400).json({ error: 'A senha precisa ter no mínimo 6 caracteres.' });
    if (role === 'outro' && !roleCustom?.trim())
      return res.status(400).json({ error: 'Descreva sua função na Igreja.' });

    const hash = await bcrypt.hash(password, 10);
    const row = {
      id: newId(), name: name.trim(), email: email.toLowerCase().trim(), password_hash: hash,
      role, role_custom: roleCustom?.trim() || null, city: city.trim(),
      parish: parish.trim(), movement: movement?.trim() || null,
      account_type: accountType === 'servidor_altar' ? 'servidor_altar' : 'visitante',
      reset_token: null, reset_expires: null, created_at: Date.now()
    };
    const { data: u, error } = await supabase.from('dsa_users').insert(row).select().single();
    if (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'Este e-mail já possui um cadastro.' });
      throw error;
    }
    await ensureProgress(u.id);
    res.status(201).json({ token: signToken(u.id, u.role), user: publicUser(u) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro interno.' }); }
});

// Login com senha própria do DSA (bcrypt) ou, para quem já tem conta no
// Zelus Domus, com a mesma senha de lá — verificada ao vivo contra o
// Supabase Auth (GoTrue) do projeto compartilhado, sem copiar/guardar
// nenhuma senha (pedido de 2026-11-29).
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'E-mail e senha são obrigatórios.' });
    const emailNorm = email.toLowerCase().trim();

    let u;
    const { data: existing } = await supabase.from('dsa_users').select('*').eq('email', emailNorm).maybeSingle();

    if (existing && !existing.zelus_synced) {
      if (!await bcrypt.compare(password, existing.password_hash))
        return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
      u = existing;
    } else {
      const { error: authErr } = await supabaseAuth.auth.signInWithPassword({ email: emailNorm, password });
      if (authErr) return res.status(401).json({ error: 'E-mail ou senha incorretos.' });

      if (existing) {
        u = existing;
      } else {
        const profile = await findZelusProfile(emailNorm);
        const placeholderHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
        const row = {
          id: newId(), name: profile?.full_name || emailNorm, email: emailNorm, password_hash: placeholderHash,
          role: 'outro', role_custom: 'Servidor do Altar (Zelus Domus)',
          city: profile?.city || null, parish: profile?.parish || null, movement: null,
          account_type: 'servidor_altar', zelus_synced: true,
          reset_token: null, reset_expires: null, created_at: Date.now()
        };
        const { data: created, error } = await supabase.from('dsa_users').insert(row).select().single();
        if (error) throw error;
        u = created;
      }
    }

    if (u.role !== 'support') await ensureProgress(u.id);
    res.json({ token: signToken(u.id, u.role), user: publicUser(u) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro interno.' }); }
});

app.get('/api/auth/me', authGuard, async (req, res) => {
  const { data: u } = await supabase.from('dsa_users').select('*').eq('id', req.uid).maybeSingle();
  if (!u) return res.status(404).json({ error: 'Usuário não encontrado.' });
  res.json(publicUser(u));
});

app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const { data: u } = await supabase.from('dsa_users').select('*').eq('email', req.body?.email?.toLowerCase().trim()).maybeSingle();
    if (u) {
      const token = crypto.randomBytes(32).toString('hex');
      await supabase.from('dsa_users').update({ reset_token: token, reset_expires: Date.now() + 3_600_000 }).eq('id', u.id);
      const link = `${BASE_URL}/?action=reset&token=${token}`;
      await mailer.sendMail({
        from: process.env.SMTP_FROM || '"DSA" <noreply@dsa.app>', to: u.email,
        subject: '✝ DSA — Redefinição de Senha',
        text: `Olá, ${u.name}!\n\nLink para redefinir senha (válido 1 hora):\n\n${link}\n\nQue Deus te abençoe!`,
        html: emailHtml(u.name, link)
      });
    }
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao enviar e-mail.' }); }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { token, password } = req.body;
    if (!token || !password) return res.status(400).json({ error: 'Dados inválidos.' });
    if (password.length < 6) return res.status(400).json({ error: 'A senha precisa ter no mínimo 6 caracteres.' });
    const { data: u } = await supabase.from('dsa_users').select('*').eq('reset_token', token).maybeSingle();
    if (!u || u.reset_expires < Date.now()) return res.status(400).json({ error: 'Link inválido ou expirado.' });
    const hash = await bcrypt.hash(password, 10);
    await supabase.from('dsa_users').update({ password_hash: hash, reset_token: null, reset_expires: null }).eq('id', u.id);
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao redefinir senha.' }); }
});

// ─── ROTAS: TRILHAS (público) ─────────────────────────────────

app.get('/api/trilhas', async (_, res) => {
  try {
    const { data: trilhas } = await supabase.from('dsa_trilhas').select('*').eq('visible', true);
    (trilhas || []).sort((a, b) => (a.code || 0) - (b.code || 0));
    const result = await Promise.all((trilhas || []).map(async trilha => {
      const temaIds = trilha.tema_ids || [];
      const { data: temas } = temaIds.length
        ? await supabase.from('dsa_temas').select('*').in('id', temaIds)
        : { data: [] };
      const byId = new Map((temas || []).map(t => [t.id, t]));
      const ordered = temaIds.map(id => byId.get(id)).filter(Boolean);
      return { _id: trilha.id, code: trilha.code, name: trilha.name, icon: trilha.icon, desc: trilha.desc, temas: ordered.map(temaOut) };
    }));
    res.json(result);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao listar trilhas.' }); }
});

function temaOut(t) {
  return { _id: t.id, code: t.code, name: t.name, icon: t.icon, desc: t.desc };
}

// ─── ROTAS: PROGRESSO ─────────────────────────────────────────

app.get('/api/progress', authGuard, async (req, res) => {
  try {
    await ensureProgress(req.uid);
    const { data: rows } = await supabase.from('dsa_progress').select('*').eq('user_id', req.uid).not('trilha_id', 'is', null);
    res.json((rows || []).map(p => ({
      trilha_id: p.trilha_id,
      tema_id: p.tema_id,
      tema_index: p.tema_index,
      score: p.score,
      first_attempt_rate: p.first_attempt_rate,
      time_seconds: p.time_seconds,
      completed: p.completed ? 1 : 0
    })));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao carregar progresso.' }); }
});

app.post('/api/progress/:trilhaId/:temaIndex', authGuard, async (req, res) => {
  try {
    const { trilhaId, temaIndex } = req.params;
    const idx = +temaIndex;
    if (!trilhaId || isNaN(idx) || idx < 0 || idx > 99) return res.status(400).json({ error: 'Parâmetros inválidos.' });
    const { score = 0, firstAttemptRate = 0, timeSec = 0, completed = false } = req.body;

    const { data: cur } = await supabase
      .from('dsa_progress').select('*')
      .eq('user_id', req.uid).eq('trilha_id', trilhaId).eq('tema_index', idx)
      .maybeSingle();

    if (!cur?.completed || score > (cur?.score || 0)) {
      const row = {
        id: cur?.id || newId(), user_id: req.uid, trilha_id: trilhaId, tema_id: cur?.tema_id ?? null, tema_index: idx,
        score, first_attempt_rate: firstAttemptRate, time_seconds: timeSec,
        completed: !!completed, completed_at: completed ? Date.now() : null
      };
      await supabase.from('dsa_progress').upsert(row, { onConflict: 'user_id,trilha_id,tema_index' });
    }
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao salvar progresso.' }); }
});

// ─── ROTAS: RANKING ───────────────────────────────────────────

app.get('/api/ranking', authGuard, async (req, res) => {
  try {
    const { data: allUsers } = await supabase.from('dsa_users').select('*').neq('role', 'support');
    const { data: allDone } = await supabase.from('dsa_progress').select('*').eq('completed', true);
    const byUser = {};
    (allDone || []).forEach(p => { if (!byUser[p.user_id]) byUser[p.user_id] = []; byUser[p.user_id].push(p); });
    const result = (allUsers || []).map(u => {
      const ps = byUser[u.id] || [];
      return {
        id: u.id, name: u.name, role: u.role, role_custom: u.role_custom, city: u.city, parish: u.parish, movement: u.movement,
        total_score: ps.reduce((s, p) => s + p.score, 0), total_time: ps.reduce((s, p) => s + p.time_seconds, 0), stages_done: ps.length
      };
    });
    result.sort((a, b) => b.total_score !== a.total_score ? b.total_score - a.total_score : a.total_time - b.total_time);
    res.json(result.slice(0, 100));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao carregar ranking.' }); }
});

// ─── ROTAS: QUIZ ──────────────────────────────────────────────

app.get('/api/quiz/:temaId', async (req, res) => {
  try {
    const { temaId } = req.params;
    const { data: pool } = await supabase.from('dsa_questions').select('*').eq('trail_id', temaId);
    const shuffled = (pool || []).sort(() => Math.random() - 0.5).slice(0, 10);
    res.json(shuffled.map(q => ({
      id: q.id, theme: q.theme, question: q.question,
      options: q.options, answer: q.answer, explanation: q.explanation,
      image: q.image || null
    })));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao buscar questões.' }); }
});

// ─── ROTAS: ADMIN — TRILHAS ───────────────────────────────────

app.get('/api/admin/trilhas', adminGuard, async (req, res) => {
  try {
    const { data: trilhas } = await supabase.from('dsa_trilhas').select('*');
    (trilhas || []).sort((a, b) => (a.code || 0) - (b.code || 0));
    const { data: allQ } = await supabase.from('dsa_questions').select('trail_id');
    const countByTema = {};
    (allQ || []).forEach(q => { countByTema[q.trail_id] = (countByTema[q.trail_id] || 0) + 1; });

    const result = await Promise.all((trilhas || []).map(async trilha => {
      const temaIds = trilha.tema_ids || [];
      const { data: temas } = temaIds.length
        ? await supabase.from('dsa_temas').select('*').in('id', temaIds)
        : { data: [] };
      const byId = new Map((temas || []).map(t => [t.id, t]));
      const ordered = temaIds.map(id => byId.get(id)).filter(Boolean)
        .map(t => ({ ...temaOut(t), questionCount: countByTema[t.id] || 0 }));
      return { _id: trilha.id, code: trilha.code, name: trilha.name, icon: trilha.icon, desc: trilha.desc, visible: trilha.visible, temas: ordered };
    }));
    res.json(result);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao listar trilhas.' }); }
});

app.post('/api/admin/trilhas', adminGuard, async (req, res) => {
  try {
    const { name, icon, desc, temas } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Nome da trilha é obrigatório.' });
    if (!Array.isArray(temas) || temas.length === 0)
      return res.status(400).json({ error: 'A trilha precisa ter ao menos 1 tema.' });

    const { count: trilhaCount } = await supabase.from('dsa_trilhas').select('id', { count: 'exact', head: true });
    const nextCode = (trilhaCount || 0) + 1;
    const temaIds = [];

    for (const t of temas) {
      if (!t.name?.trim()) continue;
      const { count: temaCount } = await supabase.from('dsa_temas').select('id', { count: 'exact', head: true });
      const tCode = (temaCount || 0) + 1;
      const temaId = `tema_${Date.now()}_${tCode}`;
      await supabase.from('dsa_temas').insert({
        id: temaId, code: tCode,
        name: t.name.trim(), icon: t.icon?.trim() || '✝', desc: t.desc?.trim() || '',
        created_at: Date.now()
      });
      temaIds.push(temaId);
    }

    const { data: trilha } = await supabase.from('dsa_trilhas').insert({
      id: newId(), code: nextCode, name: name.trim(),
      icon: icon?.trim() || '🎯', desc: desc?.trim() || '',
      tema_ids: temaIds, created_at: Date.now()
    }).select().single();

    const { data: users } = await supabase.from('dsa_users').select('id').neq('role', 'support');
    for (const u of users || []) {
      await ensureProgress(u.id);
    }

    res.status(201).json(trilha);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao criar trilha.' }); }
});

app.put('/api/admin/trilhas/:id', adminGuard, async (req, res) => {
  try {
    const { name, icon, desc, temaIds } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Nome é obrigatório.' });
    const { data, error } = await supabase.from('dsa_trilhas').update({
      name: name.trim(), icon: icon || '🎯', desc: desc || '', ...(temaIds ? { tema_ids: temaIds } : {})
    }).eq('id', req.params.id).select();
    if (error) throw error;
    if (!data?.length) return res.status(404).json({ error: 'Trilha não encontrada.' });
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao atualizar trilha.' }); }
});

// Liga/desliga a visibilidade de uma trilha para os usuários (pedido de
// 2026-11-29) — o admin decide quais trilhas ficam disponíveis para
// estudo/respostas, independente umas das outras.
app.put('/api/admin/trilhas/:id/visible', adminGuard, async (req, res) => {
  try {
    const { visible } = req.body;
    if (typeof visible !== 'boolean') return res.status(400).json({ error: 'Campo "visible" precisa ser true/false.' });
    const { data, error } = await supabase.from('dsa_trilhas').update({ visible }).eq('id', req.params.id).select();
    if (error) throw error;
    if (!data?.length) return res.status(404).json({ error: 'Trilha não encontrada.' });
    res.json({ ok: true, visible: data[0].visible });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao atualizar visibilidade.' }); }
});

// ─── ROTAS: ADMIN — TEMAS ─────────────────────────────────────

app.get('/api/admin/temas', adminGuard, async (req, res) => {
  try {
    const { data: temas } = await supabase.from('dsa_temas').select('*');
    (temas || []).sort((a, b) => (a.code || 0) - (b.code || 0));
    const { data: allQ } = await supabase.from('dsa_questions').select('trail_id');
    const countByTema = {};
    (allQ || []).forEach(q => { countByTema[q.trail_id] = (countByTema[q.trail_id] || 0) + 1; });
    res.json((temas || []).map(t => ({ ...temaOut(t), questionCount: countByTema[t.id] || 0 })));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao listar temas.' }); }
});

app.put('/api/admin/temas/:id', adminGuard, async (req, res) => {
  try {
    const { name, icon, desc } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Nome é obrigatório.' });
    const { data, error } = await supabase.from('dsa_temas').update({
      name: name.trim(), icon: icon || '✝', desc: desc || ''
    }).eq('id', req.params.id).select();
    if (error) throw error;
    if (!data?.length) return res.status(404).json({ error: 'Tema não encontrado.' });
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao atualizar tema.' }); }
});

// ─── ROTAS: ADMIN — QUESTÕES ──────────────────────────────────

app.get('/api/admin/questions', adminGuard, async (req, res) => {
  try {
    const { temaId, page = 1, limit = 25 } = req.query;
    let query = supabase.from('dsa_questions').select('*', { count: 'exact' });
    if (temaId) query = query.eq('trail_id', temaId);
    const { data: all, count: total } = await query;
    (all || []).sort((a, b) => a.created_at - b.created_at);
    const rows = (all || []).slice((+page - 1) * +limit, +page * +limit).map(questionOut);
    res.json({ total: total || 0, page: +page, limit: +limit, pages: Math.ceil((total || 0) / +limit) || 1, rows });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao listar questões.' }); }
});

function questionOut(q) {
  return {
    _id: q.id, trailId: q.trail_id, level: q.level, stage: q.stage, theme: q.theme,
    question: q.question, options: q.options, answer: q.answer, explanation: q.explanation,
    image: q.image, createdAt: q.created_at, updatedAt: q.updated_at
  };
}

app.get('/api/admin/stats', adminGuard, async (req, res) => {
  try {
    const { data: allQ } = await supabase.from('dsa_questions').select('trail_id');
    const byTema = {};
    (allQ || []).forEach(q => { byTema[q.trail_id] = (byTema[q.trail_id] || 0) + 1; });
    const { data: trilhas } = await supabase.from('dsa_trilhas').select('*');
    const byTrilha = {};
    for (const trilha of trilhas || []) {
      byTrilha[trilha.id] = (trilha.tema_ids || []).reduce((s, id) => s + (byTema[id] || 0), 0);
    }
    res.json({ total: (allQ || []).length, byTema, byTrilha });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao gerar estatísticas.' }); }
});

app.post('/api/admin/questions', adminGuard, async (req, res) => {
  try {
    const { temaId, theme, question, options, answer, explanation, image } = req.body;
    if (!temaId || !question?.trim())
      return res.status(400).json({ error: 'Tema e enunciado são obrigatórios.' });
    if (!Array.isArray(options) || options.length !== 4 || options.some(o => !o?.trim()))
      return res.status(400).json({ error: 'Preencha as 4 alternativas.' });
    if (answer < 0 || answer > 3 || isNaN(answer))
      return res.status(400).json({ error: 'Selecione a alternativa correta (A, B, C ou D).' });

    const { data: dup } = await supabase.from('dsa_questions').select('id').eq('trail_id', temaId).eq('question', question.trim()).maybeSingle();
    if (dup) return res.status(409).json({ error: 'Esta questão já existe neste tema.' });

    const { data: q, error } = await supabase.from('dsa_questions').insert({
      id: newId(), trail_id: temaId, level: 1, stage: 1,
      theme: theme?.trim() || 'Geral', question: question.trim(),
      options: options.map(o => o.trim()), answer: +answer,
      explanation: explanation?.trim() || '',
      image: image?.trim() || null,
      created_at: Date.now()
    }).select().single();
    if (error) throw error;
    res.status(201).json(questionOut(q));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao criar questão.' }); }
});

app.put('/api/admin/questions/:id', adminGuard, async (req, res) => {
  try {
    const { temaId, theme, question, options, answer, explanation, image } = req.body;
    if (!temaId || !question?.trim())
      return res.status(400).json({ error: 'Tema e enunciado são obrigatórios.' });
    if (!Array.isArray(options) || options.length !== 4 || options.some(o => !o?.trim()))
      return res.status(400).json({ error: 'Preencha as 4 alternativas.' });
    if (answer < 0 || answer > 3 || isNaN(answer))
      return res.status(400).json({ error: 'Selecione a alternativa correta.' });

    const { data: dup } = await supabase.from('dsa_questions').select('id')
      .eq('trail_id', temaId).eq('question', question.trim()).neq('id', req.params.id).maybeSingle();
    if (dup) return res.status(409).json({ error: 'Esta questão já existe neste tema.' });

    const { data, error } = await supabase.from('dsa_questions').update({
      trail_id: temaId, theme: theme?.trim() || 'Geral',
      question: question.trim(), options: options.map(o => o.trim()),
      answer: +answer, explanation: explanation?.trim() || '',
      image: image?.trim() || null, updated_at: Date.now()
    }).eq('id', req.params.id).select();
    if (error) throw error;
    if (!data?.length) return res.status(404).json({ error: 'Questão não encontrada.' });
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao atualizar questão.' }); }
});

app.delete('/api/admin/questions/:id', adminGuard, async (req, res) => {
  try {
    const { data, error } = await supabase.from('dsa_questions').delete().eq('id', req.params.id).select();
    if (error) throw error;
    if (!data?.length) return res.status(404).json({ error: 'Questão não encontrada.' });
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao excluir questão.' }); }
});

// ─── SPA CATCH-ALL (apenas em dev local) ──────────────────────
if (isLocalDev) {
  app.get('*', (_, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
}

// ─── START (apenas quando rodado diretamente, não como serverless) ──
if (isLocalDev) {
  app.listen(PORT, () => {
    console.log('\n  ✝  DSA — Desafio dos Servidores do Altar');
    console.log(`     Servidor  : http://localhost:${PORT}`);
    console.log(`     Dados     : Supabase (${process.env.SUPABASE_URL})`);
    console.log(`     E-mail    : ${process.env.SMTP_PASS ? 'Brevo API configurado ✓' : 'modo dev — links no console'}`);
    console.log(`     Suporte   : dsa.servidoresdoaltar@gmail.com`);
    console.log('');
  });
}

module.exports = app;
