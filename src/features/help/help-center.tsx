"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  BadgePercent,
  ChevronDown,
  CreditCard,
  ExternalLink,
  LayoutDashboard,
  Megaphone,
  MessageCircleQuestion,
  QrCode,
  Receipt,
  ReceiptText,
  ScanLine,
  Search,
  Send,
  Tags,
  Ticket,
  Undo2,
  UserRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { HelpAudience, HelpQuestion, HelpTopic, HelpTopicId } from "@/content/help";
import { ORGANIZER_DASHBOARD_HREF, PUBLISH_EVENT_INFO_HREF } from "@/lib/help-links";

const TOPIC_ICONS: Record<HelpTopicId, LucideIcon> = {
  comprar: CreditCard,
  ingressos: QrCode,
  transferencia: Send,
  cancelamento: Undo2,
  "meia-entrada": BadgePercent,
  taxas: Receipt,
  conta: UserRound,
  organizadores: Megaphone,
  recebimento: Wallet,
  portaria: ScanLine,
  vendas: Tags,
};

interface Shortcut {
  href: string;
  icon: LucideIcon;
  title: string;
  text: string;
}

/** Grupos da página, um por perfil. As âncoras #para-compradores e #para-organizadores podem ser usadas em links. */
const AUDIENCES: Record<HelpAudience, { anchor: string; title: string; label: string; intro: string; shortcuts: Shortcut[] }> = {
  comprador: {
    anchor: "para-compradores",
    title: "Para quem compra ingressos",
    label: "Compradores",
    intro: "Compra, pagamento, ingresso no celular, transferência, reembolso e meia-entrada.",
    shortcuts: [
      { href: "/meus-ingressos", icon: Ticket, title: "Meus ingressos", text: "QR code, carteira digital e transferência" },
      { href: "/meus-pedidos", icon: ReceiptText, title: "Meus pedidos", text: "Pagamento, reembolso e comprovante" },
      { href: "#cancelamento", icon: Undo2, title: "Cancelar compra", text: "Arrependimento e reembolso" },
      { href: "#contato", icon: MessageCircleQuestion, title: "Falar com a gente", text: "Cancelamento com protocolo e atendimento" },
    ],
  },
  organizador: {
    anchor: "para-organizadores",
    title: "Para organizadores",
    label: "Organizadores",
    intro: "Aprovação, Mercado Pago, repasses, estornos, portaria, lugar marcado, cupons e divulgação.",
    shortcuts: [
      { href: PUBLISH_EVENT_INFO_HREF, icon: Megaphone, title: "Publique seu evento", text: "Como funciona, comissões e simulador" },
      { href: ORGANIZER_DASHBOARD_HREF, icon: LayoutDashboard, title: "Painel do organizador", text: "Eventos, vendas, equipe e configurações" },
      { href: "/organizador/vendas", icon: Wallet, title: "Vendas e repasses", text: "Quando cada venda fica disponível" },
      { href: "/check-in", icon: ScanLine, title: "Check-in", text: "Leitor da portaria, também offline" },
    ],
  },
};

const AUDIENCE_ORDER: HelpAudience[] = ["comprador", "organizador"];

/** Minúsculas e sem acentos, para "reembolso" achar "Reembolso" e "transferencia" achar "transferência". */
const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

function matches(q: HelpQuestion, terms: string[]) {
  const text = normalize([q.question, ...q.answer].join(" "));
  return terms.every((t) => text.includes(t));
}

const currentHash = () => decodeURIComponent(window.location.hash.slice(1));

/** Abre a pergunta indicada no endereço (#id), se for uma. */
function openTarget(scroll: boolean) {
  const id = currentHash();
  const el = id ? document.getElementById(id) : null;
  if (el instanceof HTMLDetailsElement) el.open = true;
  if (el && scroll) el.scrollIntoView();
}

const isExternal = (href: string) => /^https?:\/\//.test(href);

function QuestionLink({ href, label }: { href: string; label: string }) {
  const className = "font-semibold text-secondary hover:underline";
  if (isExternal(href))
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={`${className} inline-flex items-center gap-1`}>
        {label} <ExternalLink aria-hidden className="size-3.5" />
        <span className="sr-only"> (abre em outra aba)</span>
      </a>
    );
  // Âncora desta página: <a> simples, para o navegador rolar e abrir o alvo.
  if (href.startsWith("#"))
    return (
      <a href={href} className={className}>
        {label} →
      </a>
    );
  return (
    <Link href={href} className={className}>
      {label} →
    </Link>
  );
}

function Question({ q, open }: { q: HelpQuestion; open?: boolean }) {
  return (
    <details id={q.id} open={open} className="group scroll-mt-24 border-b border-border last:border-b-0">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-4 py-4 font-semibold marker:hidden [&::-webkit-details-marker]:hidden">
        <span>{q.question}</span>
        <ChevronDown aria-hidden className="mt-0.5 size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 pb-5 text-[15px] leading-relaxed text-muted-foreground">
        {q.answer.map((p) => (
          <p key={p}>{p}</p>
        ))}
        {q.links && (
          <p className="flex flex-wrap gap-x-4 gap-y-1">
            {q.links.map((l) => (
              <QuestionLink key={l.href} {...l} />
            ))}
          </p>
        )}
      </div>
    </details>
  );
}

function Shortcuts({ items, label }: { items: Shortcut[]; label: string }) {
  return (
    <nav aria-label={label} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {items.map(({ href, icon: Icon, title, text }) => {
        const content = (
          <>
            <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-accent" />
            <span>
              <span className="block font-semibold">{title}</span>
              <span className="block text-xs text-white/70">{text}</span>
            </span>
          </>
        );
        const className = "flex items-start gap-3 rounded-2xl bg-night p-4 text-white transition-opacity hover:opacity-90";
        return href.startsWith("#") ? (
          <a key={href} href={href} className={className}>
            {content}
          </a>
        ) : (
          <Link key={href} href={href} className={className}>
            {content}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Busca e temas da Central de ajuda, agrupados por perfil (comprador e organizador).
 * Sem JavaScript, mostra todas as perguntas.
 */
export function HelpCenter({ topics }: { topics: HelpTopic[] }) {
  const [query, setQuery] = useState("");
  const queryRef = useRef(query);
  useEffect(() => {
    queryRef.current = query;
  }, [query]);
  const terms = useMemo(() => normalize(query).split(/\s+/).filter(Boolean), [query]);
  const results = useMemo(
    () => (terms.length ? topics.flatMap((t) => t.questions.filter((q) => matches(q, terms)).map((q) => ({ topic: t, q }))) : []),
    [topics, terms],
  );

  // Link direto para uma pergunta (/ajuda#pix-expirou, ou um "→" de outra resposta): abre a
  // resposta. Vindo de um resultado de busca, a busca é limpa para o alvo aparecer na página.
  const pendingScroll = useRef(false);
  useEffect(() => {
    const onHashChange = () => {
      if (!document.getElementById(currentHash()) && queryRef.current) {
        pendingScroll.current = true;
        setQuery("");
      } else openTarget(false);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  useEffect(() => {
    if (terms.length) return;
    openTarget(pendingScroll.current);
    pendingScroll.current = false;
  }, [terms.length]);

  return (
    <div className="space-y-10">
      <nav aria-label="Perfis" className="grid gap-3 sm:grid-cols-2">
        {AUDIENCE_ORDER.map((a) => {
          const { anchor, title, intro } = AUDIENCES[a];
          const Icon = a === "comprador" ? Ticket : Megaphone;
          return (
            <a key={a} href={`#${anchor}`} className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4 shadow-card transition-colors hover:border-secondary">
              <Icon aria-hidden className="mt-0.5 size-6 shrink-0 text-secondary" />
              <span>
                <span className="block font-display text-lg font-bold leading-tight">{title}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{intro}</span>
              </span>
            </a>
          );
        })}
      </nav>

      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Busque por reembolso, PIX, QR code, repasse…"
          aria-label="Buscar na Central de ajuda"
          className="h-14 w-full rounded-2xl border border-border bg-card pl-12 pr-4 text-base shadow-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>

      {terms.length > 0 ? (
        <section aria-live="polite" aria-label="Resultados da busca">
          <p className="mb-2 text-sm text-muted-foreground">
            {results.length === 0 ? "Nenhuma pergunta encontrada." : `${results.length} ${results.length === 1 ? "pergunta encontrada" : "perguntas encontradas"}.`}
          </p>
          {results.length > 0 ? (
            <div className="rounded-2xl border border-border bg-card px-5 shadow-card">
              {results.map(({ topic, q }) => (
                <div key={q.id}>
                  <p className="pt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {AUDIENCES[topic.audience].label} · {topic.title}
                  </p>
                  <Question q={q} open={results.length <= 3} />
                </div>
              ))}
            </div>
          ) : (
            <p>
              Não achou o que procurava? Tente outra palavra,{" "}
              <button type="button" onClick={() => setQuery("")} className="font-semibold text-secondary hover:underline">
                veja todos os temas
              </button>{" "}
              ou{" "}
              <a href="#contato" className="font-semibold text-secondary hover:underline">
                fale com a gente
              </a>
              .
            </p>
          )}
        </section>
      ) : (
        AUDIENCE_ORDER.map((a) => {
          const group = AUDIENCES[a];
          const groupTopics = topics.filter((t) => t.audience === a);
          return (
            <section key={a} id={group.anchor} aria-labelledby={`${group.anchor}-titulo`} className="scroll-mt-24 space-y-6">
              <div>
                <h2 id={`${group.anchor}-titulo`} className="font-display text-2xl font-extrabold tracking-tight">
                  {group.title}
                </h2>
                <p className="mt-1 text-muted-foreground">{group.intro}</p>
              </div>

              <Shortcuts items={group.shortcuts} label={`Atalhos: ${group.label.toLowerCase()}`} />

              <nav aria-label={`Temas: ${group.label.toLowerCase()}`} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {groupTopics.map((t) => {
                  const Icon = TOPIC_ICONS[t.id];
                  return (
                    <a key={t.id} href={`#${t.id}`} className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4 shadow-card transition-colors hover:border-secondary">
                      <Icon aria-hidden className="size-6 text-secondary" />
                      <span className="font-semibold leading-tight">{t.title}</span>
                      <span className="text-xs leading-snug text-muted-foreground">{t.summary}</span>
                    </a>
                  );
                })}
              </nav>

              {groupTopics.map((t) => {
                const Icon = TOPIC_ICONS[t.id];
                return (
                  <section key={t.id} id={t.id} className="scroll-mt-24">
                    <h3 className="flex items-center gap-2 font-display text-xl font-bold">
                      <Icon aria-hidden className="size-5 text-secondary" />
                      {t.title}
                    </h3>
                    <div className="mt-3 rounded-2xl border border-border bg-card px-5 shadow-card">
                      {t.questions.map((q) => (
                        <Question key={q.id} q={q} />
                      ))}
                    </div>
                  </section>
                );
              })}
            </section>
          );
        })
      )}
    </div>
  );
}
