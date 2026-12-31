import { query } from "@/lib/financeiro/db";
import type { ExtratoPagamento, NaturezaExtrato, OrdemExtrato, PessoaExtrato } from "@/lib/financeiro/extrato-pagamento-texto";

/**
 * O extrato do pagamento de UM mês de caixa: tudo que virou ordem para gente
 * (salário, pró-labore, comissão, reembolso), por pessoa.
 *
 * A fonte são as ORDENS (`fin_payment_request`), não o cadastro: o extrato
 * responde "o que foi programado", e é o que o dono manda no WhatsApp depois
 * de enviar (pedido de 31/12/2026). A chave é a de Contas a pagar —
 * `AAAA-MM|fin_person:N:natureza[:pacote|parte]` — então um mês tem no máximo
 * uma ordem por pessoa e natureza (e parte, no salário fracionado).
 *
 * Fica fora o que foi desfeito (cancelada, rejeitada, devolvida). Rascunho
 * fica DENTRO e marcado como pendente: é o que deu erro no envio e ainda
 * precisa sair.
 */
export async function getExtratoPagamento(mesPedido?: string | null): Promise<ExtratoPagamento> {
  const [{ mes_atual: mesAtual, agora }] = await query<{ mes_atual: string; agora: string }>(
    `SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS mes_atual,
            to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS agora`
  );
  const mes = mesPedido && /^\d{4}-\d{2}$/.test(mesPedido) ? mesPedido : mesAtual;

  const rows = await query<{
    id: number;
    code: string;
    status: string;
    net_cents: string;
    dia: string | null;
    person_id: string;
    pessoa: string;
    natureza: string;
    extra: string | null;
  }>(
    `SELECT pr.id, pr.code, pr.status, pr.net_cents,
            to_char(pr.scheduled_for, 'YYYY-MM-DD') AS dia,
            split_part(split_part(pr.source_id, '|', 2), ':', 2) AS person_id,
            pe.name AS pessoa,
            split_part(split_part(pr.source_id, '|', 2), ':', 3) AS natureza,
            NULLIF(split_part(split_part(pr.source_id, '|', 2), ':', 4), '') AS extra
       FROM fin_payment_request pr
       JOIN fin_entity e ON e.id = pr.entity_id AND e.slug = 'xpe'
       JOIN fin_person pe ON pe.id = NULLIF(split_part(split_part(pr.source_id, '|', 2), ':', 2), '')::int
      WHERE pr.source_id LIKE $1
        AND pr.status NOT IN ('cancelada', 'rejeitada', 'devolvida')
      ORDER BY pe.name, pr.id`,
    [`${mes}|fin_person:%`]
  ).catch(() => null);

  const vazio: ExtratoPagamento = {
    disponivel: rows !== null,
    mes,
    pessoas: [],
    totais: { salario: 0, prolabore: 0, comissao: 0, reembolso: 0, total: 0 },
    porDia: [],
    pendentes: { n: 0, valorCents: 0 },
    geradoEm: agora
  };
  if (!rows) return vazio;

  const porPessoa = new Map<number, PessoaExtrato>();
  const porDia = new Map<string, { n: number; valorCents: number }>();
  const NAT = new Set(["salario", "prolabore", "comissao", "reembolso"]);

  for (const r of rows) {
    if (!NAT.has(r.natureza)) continue;
    const natureza = r.natureza as NaturezaExtrato;
    const ordem: OrdemExtrato = {
      id: Number(r.id),
      code: r.code,
      natureza,
      pacote: natureza === "comissao" ? r.extra : null,
      valorCents: Number(r.net_cents),
      dia: r.dia,
      status: r.status
    };
    const pid = Number(r.person_id);
    const p =
      porPessoa.get(pid) ??
      ({
        personId: pid,
        pessoa: r.pessoa,
        salarioCents: 0,
        prolaboreCents: 0,
        comissaoCents: 0,
        reembolsoCents: 0,
        totalCents: 0,
        pendentes: [],
        ordens: []
      } satisfies PessoaExtrato);
    p.ordens.push(ordem);
    if (natureza === "salario") p.salarioCents += ordem.valorCents;
    if (natureza === "prolabore") p.prolaboreCents += ordem.valorCents;
    if (natureza === "comissao") p.comissaoCents += ordem.valorCents;
    if (natureza === "reembolso") p.reembolsoCents += ordem.valorCents;
    p.totalCents += ordem.valorCents;
    if (ordem.status === "rascunho" || ordem.status === "aprovada") p.pendentes.push(ordem);
    porPessoa.set(pid, p);

    vazio.totais[natureza] += ordem.valorCents;
    vazio.totais.total += ordem.valorCents;
    const d = ordem.dia ?? "sem data";
    const acc = porDia.get(d) ?? { n: 0, valorCents: 0 };
    acc.n += 1;
    acc.valorCents += ordem.valorCents;
    porDia.set(d, acc);
  }

  vazio.pessoas = [...porPessoa.values()].sort((a, b) => a.pessoa.localeCompare(b.pessoa, "pt-BR"));
  vazio.porDia = [...porDia.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([dia, v]) => ({ dia, ...v }));
  for (const p of vazio.pessoas)
    for (const o of p.pendentes) {
      vazio.pendentes.n += 1;
      vazio.pendentes.valorCents += o.valorCents;
    }
  return vazio;
}
