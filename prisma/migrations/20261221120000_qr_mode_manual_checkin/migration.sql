-- Modo do QR por evento e entrada sem QR na portaria (só aditivo: eventos existentes
-- continuam no QR dinâmico e todas as leituras antigas ficam como QR).
CREATE TYPE "TicketQrMode" AS ENUM ('DYNAMIC', 'STATIC');
CREATE TYPE "CheckinMethod" AS ENUM ('QR', 'MANUAL');
CREATE TYPE "ManualCheckinReason" AS ENUM ('NO_PHONE', 'NO_BATTERY', 'APP_PROBLEM', 'OTHER');

ALTER TABLE "Event" ADD COLUMN "qrMode" "TicketQrMode" NOT NULL DEFAULT 'DYNAMIC',
ADD COLUMN "manualCheckinByStaff" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "TicketCheckin" ADD COLUMN "method" "CheckinMethod" NOT NULL DEFAULT 'QR',
ADD COLUMN "manualReason" "ManualCheckinReason";

-- Entrada manual sempre tem motivo; leitura de QR nunca tem.
ALTER TABLE "TicketCheckin" ADD CONSTRAINT "TicketCheckin_manual_reason_chk"
  CHECK (("method" = 'MANUAL') = ("manualReason" IS NOT NULL));
