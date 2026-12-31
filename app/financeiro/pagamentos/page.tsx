import { AppShell } from "@/components/layout/AppShell";
import { FinPagamentosHistorico } from "@/components/financeiro/FinPagamentosHistorico";
import { FinShell } from "@/components/financeiro/FinShell";
import { FinExtratoPagamento } from "@/components/financeiro/FinExtratoPagamento";
import { getExtratoPagamento } from "@/lib/financeiro/extrato-pagamento";
import { getHistoricoPagamentos } from "@/lib/financeiro/pagamentos-historico";
import { query } from "@/lib/financeiro/db";

export const metadata = {
  title: "Pagamentos enviados — Financeiro XPE"
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Pagamentos enviados — tudo que foi para o banco, por dia de envio.
 *
 * Somente leitura e carregada no servidor (como Aprovações). Os filtros rodam
 * no cliente sobre a lista inteira: são 86 ordens em 30/10/2026, e uma ida ao
 * servidor por tecla seria custo sem ganho. A rota GET existe para o teste e
 * para quando a lista crescer.
 *
 * Sem guard aqui: `middleware.ts` protege `/financeiro` por prefixo.
 */
export default async function PagamentosPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const { mes } = await searchParams;
  // Sem `?mes`, o extrato abre no mês de caixa mais recente que já tem ordem
  // de pessoa — em 31/12 é o de janeiro, que acabou de ser programado.
  const meses = (
    await query<{ m: string }>(
      `SELECT DISTINCT split_part(source_id, '|', 1) AS m FROM fin_payment_request
        WHERE source_id ~ '^\\d{4}-\\d{2}\\|fin_person:' ORDER BY 1 DESC LIMIT 18`
    ).catch(() => [])
  ).map((r) => r.m);
  const [dados, extrato] = await Promise.all([getHistoricoPagamentos(), getExtratoPagamento(mes ?? meses[0] ?? null)]);
  return (
    <AppShell>
      <div className="page-header">
        <h1>Pagamentos enviados</h1>
        <p>Histórico de toda ordem que foi ao Inter, por dia de envio. Nada aqui envia ou aprova.</p>
      </div>
      <FinShell>
        <FinExtratoPagamento extrato={extrato} meses={meses.length ? meses : [extrato.mes]} />
        <FinPagamentosHistorico dados={dados} />
      </FinShell>
    </AppShell>
  );
}
