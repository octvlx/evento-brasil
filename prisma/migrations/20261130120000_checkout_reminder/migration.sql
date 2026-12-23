-- Lembrete de compra não concluída, só com consentimento: duas colunas anuláveis em
-- "CheckoutDraft". Nenhuma linha existente muda (ninguém consentiu ainda).

-- AlterTable
ALTER TABLE "CheckoutDraft" ADD COLUMN     "reminderConsentAt" TIMESTAMPTZ(3),
ADD COLUMN     "reminderSentAt" TIMESTAMPTZ(3);

-- Fila do cron: só carrinhos com consentimento e ainda sem lembrete (índice parcial, pequeno).
CREATE INDEX "CheckoutDraft_reminder_due_idx" ON "CheckoutDraft" ("updatedAt") WHERE "reminderConsentAt" IS NOT NULL AND "reminderSentAt" IS NULL;
