// Captação de produtores ("quero vender ingressos aqui"), em /publique-seu-evento.
//
// Sem tabela própria: o contato vai por e-mail para ALERT_EMAILS pela fila de e-mails
// (mensagem cifrada no banco até o envio). Só com consentimento explícito; o texto do
// consentimento diz para que o dado serve. Limite por IP contra spam e um campo-isca
// ("website") que pessoas não preenchem.
import "server-only";
import { z } from "zod";
import { BRAND } from "@/lib/brand";
import { describeOrganizerOrigin } from "@/lib/organizer-origin";
import type { Db } from "../db";
import { escapeHtml } from "../email";
import { enqueueEmail } from "../email/outbox";
import { emailLayout } from "../email/templates";
import { env } from "../env";
import { randomCode } from "../crypto";
import { AppError } from "../errors";
import { rateLimit } from "../rate-limit";
import { alertRecipients } from "./ops-health";

/** Envios por IP por hora. */
export const LEADS_PER_HOUR = 5;

export const EVENT_KINDS = {
  SHOW: "Shows e música",
  PARTY: "Festas e baladas",
  THEATER: "Teatro e stand-up",
  SPORTS: "Esporte",
  CONFERENCE: "Palestras, cursos e congressos",
  OTHER: "Outro",
} as const;

export const TICKET_VOLUMES = {
  UP_TO_200: "Até 200 ingressos por mês",
  UP_TO_1000: "De 200 a 1.000",
  UP_TO_5000: "De 1.000 a 5.000",
  OVER_5000: "Mais de 5.000",
} as const;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use no máximo ${max} caracteres`)
    .optional()
    .transform((v) => v || undefined);

export const producerLeadSchema = z.object({
  name: z.string().trim().min(2, "Informe seu nome").max(120, "Nome muito longo"),
  email: z.string().trim().toLowerCase().email("Informe um e-mail válido").max(200),
  phone: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.replace(/\D/g, "") : undefined))
    .refine((v) => !v || (v.length >= 10 && v.length <= 13), "Telefone com DDD, só números"),
  organization: optionalText(120),
  city: optionalText(120),
  eventKind: z.enum(Object.keys(EVENT_KINDS) as [keyof typeof EVENT_KINDS, ...(keyof typeof EVENT_KINDS)[]], { message: "Escolha o tipo de evento" }),
  volume: z.enum(Object.keys(TICKET_VOLUMES) as [keyof typeof TICKET_VOLUMES, ...(keyof typeof TICKET_VOLUMES)[]], { message: "Escolha o volume" }),
  message: optionalText(1000),
  consent: z.literal(true, { message: "Para falarmos com você, marque a autorização de contato." }),
  // Campo-isca: invisível para pessoas; robôs costumam preencher.
  website: z.string().max(0).optional(),
});
export type ProducerLeadInput = z.input<typeof producerLeadSchema>;

/**
 * Registra o interesse e avisa a equipe por e-mail. Devolve só se deu certo: o contato
 * não fica guardado em tabela (sem lista para vazar), e cada envio tem chave própria.
 */
export async function submitProducerLead(db: Db, raw: ProducerLeadInput, ip: string | null, now = new Date(), origin?: unknown) {
  const parsed = producerLeadSchema.safeParse(raw);
  if (!parsed.success) {
    // Isca preenchida: finge sucesso (não ensina o robô) e não envia nada.
    if (parsed.error.issues.some((i) => i.path[0] === "website")) return { sent: false as const };
    throw new AppError("VALIDATION", parsed.error.issues[0]?.message ?? "Confira os dados.");
  }
  const lead = parsed.data;
  const recipients = alertRecipients();
  if (!recipients.length) throw new AppError("INVALID_STATE", "Não conseguimos receber seu contato agora. Escreva para nós pela Central de ajuda.");
  await rateLimit(`producer-lead:${ip ?? "sem-ip"}`, LEADS_PER_HOUR, 3_600_000, db);

  const id = randomCode(10);
  const rows: [string, string][] = [
    ["Nome", lead.name],
    ["E-mail", lead.email],
    ["Telefone", lead.phone ?? "—"],
    ["Produtora", lead.organization ?? "—"],
    ["Cidade", lead.city ?? "—"],
    ["Tipo de evento", EVENT_KINDS[lead.eventKind]],
    ["Volume", TICKET_VOLUMES[lead.volume]],
    ["Mensagem", lead.message ?? "—"],
    ["Origem", describeOrganizerOrigin(origin) ?? "Sem campanha identificada"],
    ["Consentimento", `Autorizou contato em ${now.toISOString()}`],
  ];
  const body =
    "<p>Um produtor pediu contato pela página Publique seu evento.</p>" +
    '<table role="presentation" cellpadding="6" style="border-collapse:collapse;font-size:14px">' +
    rows.map(([k, v]) => `<tr><td style="color:#6b6475;vertical-align:top">${escapeHtml(k)}</td><td><strong>${escapeHtml(v)}</strong></td></tr>`).join("") +
    "</table>" +
    "<p>Responda direto para o e-mail do produtor. Use os dados só para este contato comercial.</p>";
  const subject = `Novo produtor interessado: ${lead.name} | ${BRAND.name}`;
  const text = ["Um produtor pediu contato pela página Publique seu evento.", ...rows.map(([k, v]) => `${k}: ${v}`)].join("\n");
  await db.$transaction(async (tx) => {
    for (const to of recipients) {
      await enqueueEmail(tx, {
        dedupeKey: `producer-lead:${id}:${to}`,
        template: "PRODUCER_LEAD",
        recipient: to,
        message: { subject, html: emailLayout("Novo produtor interessado", body, { label: "Abrir o painel admin", url: `${env().APP_URL}/admin/organizadores` }), text },
      });
    }
  });
  return { sent: true as const };
}
