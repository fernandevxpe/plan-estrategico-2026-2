import { AppShell } from "@/components/layout/AppShell";
import { FinPagarPorPessoa } from "@/components/financeiro/FinPagarPorPessoa";
import { FinShell } from "@/components/financeiro/FinShell";
import { getContasAPagar } from "@/lib/financeiro/contas-a-pagar";
import { monthKeyLabel } from "@/lib/financeiro/format";
import { linhasPagarPorPessoa } from "@/lib/financeiro/pagar-por-pessoa";

export const metadata = {
  title: "Salários — Financeiro XPE"
};

export const dynamic = "force-dynamic";

/**
 * Salário e pró-labore do mês numa tabela só, com seleção e envio ao Inter.
 *
 * Em Contas a pagar eles ficam no bloco da Folha junto da "projeção agregada
 * antiga" (o fixo da planilha, ~5x o pago — ver AGENTS.md item 000), e marcar
 * a linha errada ali manda R$ 36 mil para uma pessoa. Aqui só entram as linhas
 * do cadastro (`fin_person:N:salario|prolabore`), as mesmas `chaveDedupe`.
 * A equipe de obras não aparece: é paga pelo Nubank, na plataforma de obras.
 */
export default async function SalariosPage({ searchParams }: { searchParams: Promise<{ pagar?: string }> }) {
  // `?pagar=AAAA-MM` prepara outro mês (ex.: em 31/12 o de janeiro).
  const contas = await getContasAPagar((await searchParams).pagar ?? null);
  const mesPagamento = `${contas.competencia.slice(0, 7)}-01`;
  // Área "obras" no cadastro (fin_person.area) = paga pelo Nubank na plataforma
  // de obras. Misturar aqui pagaria duas vezes (dono, 01/12/2026).
  const todas = linhasPagarPorPessoa(contas, ["salario", "prolabore"]);
  const deObras = new Set(contas.linhas.filter((l) => l.time === "obras").map((l) => l.chaveDedupe));
  const linhas = todas.filter((l) => !deObras.has(l.chaveDedupe));
  const foraObras = [...new Set(todas.filter((l) => deObras.has(l.chaveDedupe)).map((l) => l.pessoa))];

  return (
    <AppShell>
      <div className="page-header">
        <h1>Salários</h1>
        <p>Salário e pró-labore do mês, por pessoa, para conferir e enviar ao Inter.</p>
      </div>
      <FinShell>
        <section className="fin-card">
          <h2 className="fin-sub-titulo">Pagar salários de {monthKeyLabel(mesPagamento)}</h2>
          <FinPagarPorPessoa
            linhas={linhas}
            mesPagamento={mesPagamento}
            hoje={contas.hoje}
            vazio={`Nenhum salário a pagar em ${monthKeyLabel(mesPagamento)}.`}
            cabecalho={
              <>
                Valores do cadastro (salário-base e pró-labore esperado). Fora daqui, pagos pelo Nubank na plataforma
                de obras: {foraObras.length ? foraObras.join(", ") : "ninguém"}.
              </>
            }
          />
        </section>
      </FinShell>
    </AppShell>
  );
}
