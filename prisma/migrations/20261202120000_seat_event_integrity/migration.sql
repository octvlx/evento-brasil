-- Integridade do mapa de assentos (B7 da auditoria de 12/2026). Só acrescenta garantias;
-- nenhum dado muda. "Seat"."eventId" passa a ser checado pelo banco: a chave composta
-- ("ticketTypeId", "eventId") → "TicketType"("id", "eventId") garante que o assento está
-- no evento do seu tipo de ingresso, e a FK de "TicketType" garante que o evento existe.
-- O código sempre gravou os dois juntos (seats.ts), então as linhas atuais já obedecem;
-- se alguma não obedecesse, o ADD CONSTRAINT falharia e a migração inteira voltaria atrás.

-- CreateIndex
CREATE UNIQUE INDEX "TicketType_id_eventId_key" ON "TicketType"("id", "eventId");

-- AddForeignKey (a nova entra antes de a antiga sair: a exclusão em cascata nunca fica sem chave)
ALTER TABLE "Seat" ADD CONSTRAINT "Seat_ticketTypeId_eventId_fkey" FOREIGN KEY ("ticketTypeId", "eventId") REFERENCES "TicketType"("id", "eventId") ON DELETE CASCADE ON UPDATE CASCADE;

-- DropForeignKey (coberta pela chave composta acima)
ALTER TABLE "Seat" DROP CONSTRAINT "Seat_ticketTypeId_fkey";
