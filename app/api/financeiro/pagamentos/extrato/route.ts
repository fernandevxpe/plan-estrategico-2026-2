import ExcelJS from "exceljs";

import { getExtratoPagamento } from "@/lib/financeiro/extrato-pagamento";
import { ROTULO_NATUREZA, ROTULO_SITUACAO, textoWhatsApp } from "@/lib/financeiro/extrato-pagamento-texto";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * GET /api/financeiro/pagamentos/extrato?mes=AAAA-MM[&formato=xlsx|texto]
 *
 * Somente leitura. `xlsx` devolve a planilha (aba Resumo por pessoa + aba
 * Ordens), `texto` o resumo de WhatsApp, e sem formato o JSON. Protegida pelo
 * prefixo `/api/financeiro` no middleware.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const extrato = await getExtratoPagamento(url.searchParams.get("mes"));
  const formato = url.searchParams.get("formato");

  if (formato === "texto") {
    return new Response(textoWhatsApp(extrato), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  if (formato !== "xlsx") return Response.json(extrato, { headers: { "Cache-Control": "no-store" } });

  const wb = new ExcelJS.Workbook();
  const moeda = '"R$" #,##0.00';
  const resumo = wb.addWorksheet("Resumo");
  resumo.columns = [
    { header: "Pessoa", key: "pessoa", width: 30 },
    { header: "Salário", key: "salario", width: 14, style: { numFmt: moeda } },
    { header: "Pró-labore", key: "prolabore", width: 14, style: { numFmt: moeda } },
    { header: "Comissão", key: "comissao", width: 14, style: { numFmt: moeda } },
    { header: "Reembolso", key: "reembolso", width: 14, style: { numFmt: moeda } },
    { header: "Total", key: "total", width: 14, style: { numFmt: moeda } },
    { header: "Pendente", key: "pendente", width: 30 }
  ];
  for (const p of extrato.pessoas)
    resumo.addRow({
      pessoa: p.pessoa,
      salario: p.salarioCents / 100,
      prolabore: p.prolaboreCents / 100,
      comissao: p.comissaoCents / 100,
      reembolso: p.reembolsoCents / 100,
      total: p.totalCents / 100,
      pendente: p.pendentes.map((o) => `${ROTULO_NATUREZA[o.natureza]} ${o.code}`).join(", ")
    });
  const t = extrato.totais;
  const linhaTotal = resumo.addRow({
    pessoa: "TOTAL",
    salario: t.salario / 100,
    prolabore: t.prolabore / 100,
    comissao: t.comissao / 100,
    reembolso: t.reembolso / 100,
    total: t.total / 100
  });
  linhaTotal.font = { bold: true };
  resumo.getRow(1).font = { bold: true };

  const ordens = wb.addWorksheet("Ordens");
  ordens.columns = [
    { header: "Pessoa", key: "pessoa", width: 30 },
    { header: "Tipo", key: "tipo", width: 22 },
    { header: "Valor", key: "valor", width: 14, style: { numFmt: moeda } },
    { header: "Dia", key: "dia", width: 12 },
    { header: "Ordem", key: "code", width: 16 },
    { header: "Situação", key: "situacao", width: 22 }
  ];
  ordens.getRow(1).font = { bold: true };
  for (const p of extrato.pessoas)
    for (const o of p.ordens)
      ordens.addRow({
        pessoa: p.pessoa,
        tipo: `${ROTULO_NATUREZA[o.natureza]}${o.pacote ? ` (${o.pacote})` : ""}`,
        valor: o.valorCents / 100,
        dia: o.dia ? o.dia.split("-").reverse().join("/") : "",
        code: o.code,
        situacao: ROTULO_SITUACAO[o.status] ?? o.status
      });

  const buffer = await wb.xlsx.writeBuffer();
  return new Response(buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="extrato-pagamentos-${extrato.mes}.xlsx"`,
      "Cache-Control": "no-store"
    }
  });
}
