-- Marca contas do DSA criadas automaticamente a partir de um login com
-- e-mail/senha do Zelus Domus (pedido de 2026-11-29). Para essas contas,
-- o login do DSA não usa bcrypt — verifica a senha ao vivo contra o
-- Supabase Auth do projeto compartilhado.
ALTER TABLE public.dsa_users
  ADD COLUMN IF NOT EXISTS zelus_synced boolean NOT NULL DEFAULT false;
