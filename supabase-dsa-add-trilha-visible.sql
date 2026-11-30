-- Visibilidade por trilha (pedido de 2026-11-29): o admin decide quais
-- trilhas ficam disponíveis para os usuários estudarem/responderem. Toda
-- trilha existente continua visível por padrão (true), nada muda até o
-- admin desligar alguma no painel.
ALTER TABLE public.dsa_trilhas
  ADD COLUMN IF NOT EXISTS visible boolean NOT NULL DEFAULT true;
