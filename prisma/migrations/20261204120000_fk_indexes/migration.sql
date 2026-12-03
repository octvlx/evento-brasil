-- Índices de chave estrangeira que faltavam (B4 da auditoria de desempenho, 12/2026).
-- Só índices novos: nenhuma tabela, coluna ou dado muda.
-- "Event"."venueId": filtros por local/cidade do local na busca e nas sugestões.
-- "OrderItem"."ticketTypeId" e "TicketInventoryReservation"."ticketTypeId": relatórios por
-- tipo de ingresso e o invariante RESERVED_COUNTER_MISMATCH (o @@unique começa por orderId).
-- "FinancialLedgerEntry"."paymentId"/"refundId": lançamentos de um pagamento ou reembolso.
-- CREATE INDEX comum (as migrações rodam em transação, sem CONCURRENTLY): trava escritas
-- nessas tabelas enquanto o índice é criado, o que hoje leva menos de um segundo.

-- CreateIndex
CREATE INDEX "Event_venueId_idx" ON "Event"("venueId");

-- CreateIndex
CREATE INDEX "OrderItem_ticketTypeId_idx" ON "OrderItem"("ticketTypeId");

-- CreateIndex
CREATE INDEX "TicketInventoryReservation_ticketTypeId_idx" ON "TicketInventoryReservation"("ticketTypeId");

-- CreateIndex
CREATE INDEX "FinancialLedgerEntry_paymentId_idx" ON "FinancialLedgerEntry"("paymentId");

-- CreateIndex
CREATE INDEX "FinancialLedgerEntry_refundId_idx" ON "FinancialLedgerEntry"("refundId");
