/**
 * O extrato do pagamento do mês em formatos que saem da plataforma: o texto de
 * WhatsApp e as linhas da planilha. Sem banco aqui — é aritmética sobre o que
 * `getExtratoPagamento` devolveu, e roda no navegador e no servidor.
 */

export type NaturezaExtrato = "salario" | "prolabore" | "comissao" | "reembolso";

export type OrdemExtrato = {
  id: number;
  code: string;
  natureza: NaturezaExtrato;
  /** Pacote da comissão (consultoria, obras…); null nas outras naturezas. */
  pacote: string | null;
  valorCents: number;
  /** 'AAAA-MM-DD' — o dia em que o PIX foi marcado para sair. */
  dia: string | null;
  status: string;
};

export type PessoaExtrato = {
  personId: number;
  pessoa: string;
  salarioCents: number;
  prolaboreCents: number;
  comissaoCents: number;
  reembolsoCents: number;
  totalCents: number;
  /** Ordens que ainda não foram ao banco (rascunho) — o que falta resolver. */
  pendentes: OrdemExtrato[];
  ordens: OrdemExtrato[];
};

export type ExtratoPagamento = {
  disponivel: boolean;
  /** 'AAAA-MM' — o mês de caixa (a ordem de 02/01 é do mês 2027-01). */
  mes: string;
  pessoas: PessoaExtrato[];
  totais: Record<NaturezaExtrato, number> & { total: number };
  /** Soma por dia de saída: o limite diário do Inter é por dia. */
  porDia: { dia: string; n: number; valorCents: number }[];
  pendentes: { n: number; valorCents: number };
  geradoEm: string;
};

export const ROTULO_NATUREZA: Record<NaturezaExtrato, string> = {
  salario: "Salário",
  prolabore: "Pró-labore",
  comissao: "Comissão",
  reembolso: "Reembolso"
};

export const ROTULO_SITUACAO: Record<string, string> = {
  rascunho: "não foi ao banco",
  aprovada: "aprovada, não enviada",
  aguardando_autorizacao: "no Inter, aprovar",
  pago: "pago",
  pago_parcial: "pago em parte"
};

export function brl(c: number): string {
  return (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function diaCurto(iso: string | null): string {
  if (!iso) return "—";
  const [, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}`;
}

function mesPorExtenso(mes: string): string {
  const nomes = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const [a, m] = mes.split("-").map(Number);
  return `${nomes[m - 1]}/${a}`;
}

/**
 * O resumo para colar no WhatsApp. Negrito com *asterisco* e uma pessoa por
 * linha: lido no celular, tabela não existe. Só o que mudou de uma pessoa
 * para a outra aparece — quem não tem reembolso não ganha "Reemb. R$ 0,00".
 */
export function textoWhatsApp(e: ExtratoPagamento): string {
  const l: string[] = [];
  l.push(`*Pagamentos de ${mesPorExtenso(e.mes)}*`);
  l.push("");
  for (const p of e.pessoas) {
    const partes: string[] = [];
    if (p.salarioCents) partes.push(`Salário ${brl(p.salarioCents)}`);
    if (p.prolaboreCents) partes.push(`Pró-labore ${brl(p.prolaboreCents)}`);
    if (p.comissaoCents) partes.push(`Comissão ${brl(p.comissaoCents)}`);
    if (p.reembolsoCents) partes.push(`Reemb. ${brl(p.reembolsoCents)}`);
    const pend = p.pendentes.length ? " ⚠ pendente" : "";
    l.push(`• *${p.pessoa}*: ${brl(p.totalCents)}${pend}`);
    if (partes.length > 1 || p.pendentes.length) l.push(`   ${partes.join(" + ")}`);
  }
  l.push("");
  l.push("*Totais*");
  if (e.totais.salario) l.push(`Salários: ${brl(e.totais.salario)}`);
  if (e.totais.prolabore) l.push(`Pró-labores: ${brl(e.totais.prolabore)}`);
  if (e.totais.comissao) l.push(`Comissões: ${brl(e.totais.comissao)}`);
  if (e.totais.reembolso) l.push(`Reembolsos: ${brl(e.totais.reembolso)}`);
  l.push(`*Total: ${brl(e.totais.total)}* (${e.pessoas.length} pessoas)`);
  if (e.porDia.length > 1) {
    l.push("");
    l.push("*Por dia*");
    for (const d of e.porDia) l.push(`${diaCurto(d.dia)}: ${brl(d.valorCents)} (${d.n} PIX)`);
  }
  if (e.pendentes.n) {
    l.push("");
    l.push(`⚠ Pendente (não foi ao banco): ${e.pendentes.n} PIX, ${brl(e.pendentes.valorCents)}`);
    for (const p of e.pessoas)
      for (const o of p.pendentes) l.push(`   ${p.pessoa} · ${ROTULO_NATUREZA[o.natureza]} ${brl(o.valorCents)}`);
  }
  return l.join("\n");
}
