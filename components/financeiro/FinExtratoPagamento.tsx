"use client";

import { useRef, useState } from "react";

import {
  brl,
  diaCurto,
  ROTULO_NATUREZA,
  textoWhatsApp,
  type ExtratoPagamento
} from "@/lib/financeiro/extrato-pagamento-texto";
import { baixarBlob, nomeDeArquivo } from "@/lib/exportar/grafico-png";
import { varrerPagina } from "@/lib/exportar/alvos";
import { blobDePdf, pdfDaPagina } from "@/lib/exportar/pagina";
import { urlDaOrigem } from "@/lib/url-origem";

/**
 * O extrato do pagamento do mês: quem recebe, quanto, de quê, e o que ficou
 * pendente — para baixar em PDF/Excel ou colar no WhatsApp depois de enviar
 * (pedido de 31/12/2026). Lê as ORDENS, não o cadastro.
 */
export function FinExtratoPagamento({ extrato, meses }: { extrato: ExtratoPagamento; meses: string[] }) {
  const caixa = useRef<HTMLDivElement>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const texto = textoWhatsApp(extrato);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      setAviso("Texto copiado — é só colar no WhatsApp.");
    } catch {
      setAviso("O navegador não deixou copiar. Selecione o texto abaixo e copie.");
    }
  }

  async function pdf() {
    if (!caixa.current) return;
    const bytes = await pdfDaPagina(varrerPagina(caixa.current));
    baixarBlob(blobDePdf(bytes), nomeDeArquivo(`extrato pagamentos ${extrato.mes}`, "pdf"));
  }

  const t = extrato.totais;
  return (
    <section className="card" id="extrato" aria-label="Extrato do pagamento">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <h2 className="card-title" style={{ margin: 0 }}>
          Extrato do pagamento
        </h2>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select
            className="fin-select"
            value={extrato.mes}
            aria-label="Mês"
            onChange={(e) => (window.location.href = `?mes=${e.target.value}#extrato`)}
          >
            {meses.map((m) => (
              <option key={m} value={m}>
                {m.split("-").reverse().join("/")}
              </option>
            ))}
          </select>
          <button type="button" className="fin-btn-primary" onClick={copiar}>
            Copiar para WhatsApp
          </button>
          <button type="button" className="fin-btn-ghost" onClick={pdf}>
            Baixar PDF
          </button>
          <a
            className="fin-btn-ghost"
            href={urlDaOrigem(`/api/financeiro/pagamentos/extrato?mes=${extrato.mes}&formato=xlsx`)}
          >
            Baixar Excel
          </a>
        </div>
      </div>
      {aviso ? <p className="fin-card-hint">{aviso}</p> : null}

      <div ref={caixa}>
        <p className="fin-card-hint">
          {extrato.pessoas.length} pessoas · <strong>{brl(t.total)}</strong> · gerado em {extrato.geradoEm}
          {extrato.porDia.length ? (
            <> · por dia: {extrato.porDia.map((d) => `${diaCurto(d.dia)} ${brl(d.valorCents)} (${d.n})`).join(" · ")}</>
          ) : null}
        </p>
        {extrato.pendentes.n ? (
          <div className="fin-alert" role="status">
            ⚠ {extrato.pendentes.n} PIX ({brl(extrato.pendentes.valorCents)}) ainda não foram ao banco:{" "}
            {extrato.pessoas
              .flatMap((p) => p.pendentes.map((o) => `${p.pessoa} · ${ROTULO_NATUREZA[o.natureza]} ${brl(o.valorCents)}`))
              .join("; ")}
          </div>
        ) : null}
        <table className="fin-table" data-titulo={`Extrato de pagamentos ${extrato.mes}`}>
          <thead>
            <tr>
              <th>Pessoa</th>
              <th className="num">Salário</th>
              <th className="num">Pró-labore</th>
              <th className="num">Comissão</th>
              <th className="num">Reembolso</th>
              <th className="num">Total</th>
              <th>Dia</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {extrato.pessoas.map((p) => {
              const dias = [...new Set(p.ordens.map((o) => diaCurto(o.dia)))].join(", ");
              return (
                <tr key={p.personId}>
                  <td>{p.pessoa}</td>
                  <td className="num fin-table-money">{p.salarioCents ? brl(p.salarioCents) : "—"}</td>
                  <td className="num fin-table-money">{p.prolaboreCents ? brl(p.prolaboreCents) : "—"}</td>
                  <td className="num fin-table-money">{p.comissaoCents ? brl(p.comissaoCents) : "—"}</td>
                  <td className="num fin-table-money">{p.reembolsoCents ? brl(p.reembolsoCents) : "—"}</td>
                  <td className="num fin-table-money">
                    <strong>{brl(p.totalCents)}</strong>
                  </td>
                  <td>{dias}</td>
                  <td>{p.pendentes.length ? `⚠ ${p.pendentes.length} pendente(s)` : "enviado"}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th>Total</th>
              <td className="num fin-table-money">{brl(t.salario)}</td>
              <td className="num fin-table-money">{brl(t.prolabore)}</td>
              <td className="num fin-table-money">{brl(t.comissao)}</td>
              <td className="num fin-table-money">{brl(t.reembolso)}</td>
              <td className="num fin-table-money">
                <strong>{brl(t.total)}</strong>
              </td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>

      <details style={{ marginTop: 12 }}>
        <summary className="fin-card-hint" style={{ cursor: "pointer" }}>
          Ver o texto do WhatsApp
        </summary>
        <pre style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>{texto}</pre>
      </details>
    </section>
  );
}
